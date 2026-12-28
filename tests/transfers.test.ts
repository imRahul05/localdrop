import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { PeerTransferManager, type FileTransferItem } from '../src/lib/webrtc';

/** Just enough of a data channel: opens after a moment, keeps what was sent, can hold a full buffer. */
class FakeChannel extends EventTarget {
  readyState = 'connecting';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  binaryType = '';
  isSlow = false;
  sent: unknown[] = [];
  onmessage: ((event: { data: unknown }) => unknown) | null = null;
  onclose: (() => void) | null = null;

  constructor() {
    super();
    setTimeout(() => {
      if (neverOpens) return;
      this.readyState = 'open';
      this.dispatchEvent(new Event('open'));
    }, 1);
  }

  send(data: unknown): void {
    if (this.readyState !== 'open') throw new Error('InvalidStateError');
    this.sent.push(data);
    if (this.isSlow && data instanceof ArrayBuffer) this.bufferedAmount += data.byteLength;
  }

  close(): void {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    setTimeout(() => {
      this.dispatchEvent(new Event('close'));
      this.onclose?.();
    }, 0);
  }

  drain(): void {
    this.bufferedAmount = 0;
    this.dispatchEvent(new Event('bufferedamountlow'));
  }

  controls(): { kind: string; transferId: string }[] {
    return this.sent
      .filter((data): data is string => typeof data === 'string')
      .map((data) => JSON.parse(data) as { kind: string; transferId: string });
  }
}

let channels: FakeChannel[] = [];
let connections: FakeConnection[] = [];
let neverOpens = false;

class FakeConnection {
  connectionState = 'connected';
  signalingState = 'stable';
  sctp = null;
  offers: unknown[] = [];
  onconnectionstatechange: (() => void) | null = null;

  constructor() {
    connections.push(this);
  }
  createDataChannel(): FakeChannel {
    const channel = new FakeChannel();
    channels.push(channel);
    return channel;
  }
  async createOffer(options?: unknown): Promise<{ sdp: string }> {
    this.offers.push(options);
    return { sdp: 'offer' };
  }
  async setLocalDescription(): Promise<void> {}
  async getStats(): Promise<Map<string, unknown>> {
    return new Map();
  }
  close(): void {
    this.connectionState = 'closed';
  }
  become(state: string): void {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}
Object.assign(globalThis, { window: globalThis, RTCPeerConnection: FakeConnection });

beforeEach(() => {
  channels = [];
  connections = [];
  neverOpens = false;
});

function setup() {
  const items: FileTransferItem[] = [];
  const signals: { signalKind?: string }[] = [];
  const manager = new PeerTransferManager({
    sendSignal: (payload) => signals.push(payload as { signalKind?: string }),
    getPeerName: () => 'Phone',
    getPairingPassphrase: () => null,
    isKeyPeer: () => false,
    onTransferUpdate: (item) => items.push(item),
  });
  const statusOf = (id: string) => items.filter((item) => item.transferId === id).at(-1)?.status;
  return { items, signals, manager, statusOf };
}

const file = (size: number, name = 'a.bin') => new File([new Uint8Array(size)], name);

async function offer(channel: FakeChannel, fields: Record<string, unknown> = {}): Promise<void> {
  await channel.onmessage!({
    data: JSON.stringify({
      kind: 'file-offer', transferId: 'x'.repeat(36), name: 'big.mov', size: 100_000, mimeType: '',
      chunkSize: 65_536, totalChunks: 2, saltBase64: '', isAesEncrypted: false, ...fields,
    }),
  });
}

function frame(index: number, length: number): ArrayBuffer {
  const bytes = new Uint8Array(40 + length);
  bytes.fill('x'.charCodeAt(0), 0, 36);
  new DataView(bytes.buffer).setUint32(36, index, false);
  return bytes.buffer;
}

/** Sends one file that the other side accepts, on a channel that keeps `isSlow` data in its buffer. */
async function acceptedSend(size: number) {
  const context = setup();
  await context.manager.sendFilesToPeer('p', [file(size)]);
  const channel = channels.at(-1)!;
  channel.isSlow = true;
  const { transferId } = channel.controls()[0];
  void channel.onmessage!({ data: JSON.stringify({ kind: 'file-accept', transferId }) });
  await sleep(30);
  return { ...context, channel, transferId };
}

test('a send that waits for Accept ends when the connection closes', async () => {
  const { manager, items } = setup();
  await manager.sendFilesToPeer('p', [file(5)]);
  connections[0].become('failed');
  assert.equal(items.at(-1)?.status, 'error');
  assert.match(items.at(-1)?.errorMessage ?? '', /disconnected/);
});

test('a channel closed by the other side ends its transfers', async () => {
  const { manager, items } = setup();
  await manager.sendFilesToPeer('p', [file(5)]);
  channels[0].close();
  await sleep(10);
  assert.equal(items.at(-1)?.status, 'error');
});

test('a file being received ends when the sender is gone, and a late Accept is answered', async () => {
  const { manager, statusOf, items } = setup();
  await manager.sendFilesToPeer('p', [file(1)]);
  await offer(channels[0]);
  await offer(channels[0], { transferId: 'waiting' });
  manager.acceptIncomingTransfer('x'.repeat(36));
  await sleep(10);
  channels[0].readyState = 'closed';
  manager.acceptIncomingTransfer('waiting');
  assert.equal(statusOf('waiting'), 'error');
  manager.closePeer('p');
  assert.equal(statusOf('x'.repeat(36)), 'error');
  const count = items.length;
  manager.closePeer('p');
  assert.equal(items.length, count, 'reported once');
});

test('a file that has arrived in full is kept when the sender leaves right after', async () => {
  const { manager, statusOf } = setup();
  await manager.sendFilesToPeer('p', [file(1)]);
  await offer(channels[0]);
  manager.acceptIncomingTransfer('x'.repeat(36));
  await sleep(10);
  const handled = [
    channels[0].onmessage!({ data: frame(0, 65_536) }),
    channels[0].onmessage!({ data: frame(1, 34_464) }),
  ];
  manager.closePeer('p');
  await Promise.all(handled);
  assert.equal(statusOf('x'.repeat(36)), 'completed');
});

test('"completed" waits until the data has left, and a full buffer never hangs a send', async () => {
  const slow = await acceptedSend(100_000);
  assert.equal(slow.statusOf(slow.transferId), 'transferring');
  slow.channel.drain();
  await sleep(20);
  assert.equal(slow.statusOf(slow.transferId), 'completed');

  const stuck = await acceptedSend(6 * 1024 * 1024);
  assert.equal(stuck.statusOf(stuck.transferId), 'transferring');
  channels.at(-1)!.close();
  await sleep(20);
  assert.equal(stuck.statusOf(stuck.transferId), 'error');
});

test('a phone that only drops its signaling socket finishes its transfer', async () => {
  const { manager, statusOf, channel, transferId } = await acceptedSend(100_000);
  manager.peerLeft('p');
  assert.equal(channel.readyState, 'open');
  channel.drain();
  await sleep(20);
  assert.equal(statusOf(transferId), 'completed');
  manager.peerLeft('p');
  assert.equal(channel.readyState, 'closed');
});

test('two sends at once share one connection', async () => {
  const { manager } = setup();
  await Promise.all([
    manager.sendFilesToPeer('p', [file(5, 'a')]),
    manager.sendFilesToPeer('p', [file(5, 'b')]),
  ]);
  assert.equal(channels.length, 1);
  assert.equal(channels[0].controls().length, 2);
});

test('a changed network is renegotiated by the side that called', async () => {
  const { manager, signals } = setup();
  await manager.sendFilesToPeer('p', [file(5)]);
  const before = signals.length;
  connections[0].become('disconnected');
  await sleep(10);
  assert.deepEqual(connections[0].offers.at(-1), { iceRestart: true });
  assert.equal(signals.length, before + 1);
});

test('impossible offers and stray chunks are ignored', async () => {
  const { manager, items, statusOf } = setup();
  await manager.sendFilesToPeer('p', [file(1)]);
  const before = items.length;
  await offer(channels[0], { size: 6e18, totalChunks: 1 });
  await offer(channels[0], { totalChunks: 4e9 });
  await offer(channels[0], { size: -1 });
  await offer(channels[0], { chunkSize: 0 });
  assert.equal(items.length, before);
  await offer(channels[0]);
  manager.acceptIncomingTransfer('x'.repeat(36));
  await sleep(10);
  await channels[0].onmessage!({ data: frame(4_000_000_000, 10) });
  await channels[0].onmessage!({ data: frame(0, 65_536) });
  assert.equal(statusOf('x'.repeat(36)), 'transferring');
});
