import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import type {
  ClientMessage,
  DeviceKind,
  PeerDevice,
  ServerMessage,
} from '../src/types/signaling';

let server: ChildProcess;
let url = '';
let serverErrors = '';
const sockets: WebSocket[] = [];

async function freePort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

before(async () => {
  const port = await freePort();
  url = `ws://127.0.0.1:${port}/ws`;
  server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr?.on('data', (chunk: Buffer) => {
    serverErrors += chunk.toString();
    process.stderr.write(chunk);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('exit', (code) => reject(new Error(`server exited: ${code}`)));
    server.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('LocalDrop running')) resolve();
    });
  });
}, { timeout: 90_000 });

after(async () => {
  for (const socket of sockets) socket.terminate();
  if (server.exitCode !== null) return;
  server.kill('SIGTERM');
  await once(server, 'exit');
});

interface TestClient {
  socket: WebSocket;
  messages: ServerMessage[];
  raw: string[];
  send: (message: ClientMessage) => void;
  /** The peer list this client would hold after every message so far. */
  peers: () => PeerDevice[];
}

async function open(ip?: string): Promise<TestClient> {
  const socket = new WebSocket(url, {
    headers: ip ? { 'x-forwarded-for': ip } : {},
  });
  sockets.push(socket);
  const messages: ServerMessage[] = [];
  const raw: string[] = [];
  socket.on('message', (data) => {
    raw.push(data.toString());
    messages.push(JSON.parse(data.toString()) as ServerMessage);
  });
  await once(socket, 'open');
  return {
    socket,
    messages,
    raw,
    send: (message) => socket.send(JSON.stringify(message)),
    peers: () => {
      let list: PeerDevice[] = [];
      for (const msg of messages) {
        if (msg.type === 'peers' || msg.type === 'key-joined') list = msg.peers;
        if (msg.type === 'peer-joined') {
          list = [...list.filter((p) => p.id !== msg.peer.id), msg.peer];
        }
        if (msg.type === 'peer-left') {
          list = list.filter((p) => p.id !== msg.peerId);
        }
      }
      return list;
    },
  };
}

/** Lets the server deliver everything already in flight. */
const settle = () => sleep(250);

async function register(
  name: string,
  options: {
    secret?: string;
    clientId?: string;
    ip?: string;
    background?: boolean;
    linked?: boolean;
    deviceKind?: DeviceKind;
    os?: string;
    browser?: string;
  } = {},
): Promise<TestClient> {
  const client = await open(options.ip);
  client.send({
    type: 'register',
    clientId: options.clientId,
    deviceSecret: options.secret,
    background: options.background,
    linked: options.linked,
    name,
    deviceKind: options.deviceKind ?? 'desktop',
    os: options.os ?? 'macOS',
    browser: options.browser ?? 'Chrome',
  });
  await settle();
  return client;
}

async function reset(): Promise<void> {
  for (const socket of sockets.splice(0)) socket.close();
  await settle();
}

const newSecret = (): string => randomBytes(32).toString('base64url');
const names = (client: TestClient): string[] =>
  client.peers().map((p) => p.name).sort();

test('tabs of one device are hidden from each other and grouped for others', async () => {
  await reset();
  const secret = newSecret();
  const tab1 = await register('tab1', { secret });
  const tab2 = await register('tab2', { secret });
  const viewer = await register('viewer', { secret: newSecret() });

  assert.deepEqual(names(tab1), ['viewer']);
  assert.deepEqual(names(tab2), ['viewer']);
  assert.deepEqual(names(viewer), ['tab1', 'tab2']);

  const [first, second] = viewer.peers();
  assert.match(first.deviceId ?? '', /^[A-Za-z0-9_-]{22}$/);
  assert.equal(first.deviceId, second.deviceId);
  assert.notEqual(tab1.peers()[0].deviceId, first.deviceId);
  for (const client of [tab1, tab2, viewer]) {
    assert.ok(!client.raw.join('').includes(secret));
  }
});

test('a missing or malformed secret gives no device id and no grouping', async () => {
  await reset();
  await register('none');
  await register('none-too');
  await register('short', { secret: 'abc' });
  const viewer = await register('viewer');

  assert.deepEqual(names(viewer), ['none', 'none-too', 'short']);
  assert.ok(viewer.peers().every((p) => p.deviceId === undefined));
});

test('a socket that has not registered is not listed', async () => {
  await reset();
  await open();
  const viewer = await register('viewer');
  assert.deepEqual(viewer.peers(), []);
});

test('active reaches LAN and key-room viewers, only when something changes', async () => {
  await reset();
  const secret = newSecret();
  const tab1 = await register('tab1', { secret });
  const tab2 = await register('tab2', { secret });
  const lanViewer = await register('lan', { secret: newSecret() });
  const remote = await register('remote', { ip: '203.0.113.7' });

  tab1.send({ type: 'create-key' });
  await settle();
  const created = tab1.messages.find((m) => m.type === 'key-created');
  assert.ok(created?.type === 'key-created');
  remote.send({ type: 'join-key', key: created.key });
  await settle();

  const seen = (client: TestClient, name: string): PeerDevice => {
    const found = client.peers().find((p) => p.name === name);
    assert.ok(found, `${name} is not visible`);
    return found;
  };
  const before = seen(lanViewer, 'tab1').activeSeq ?? 0;
  assert.ok((seen(lanViewer, 'tab2').activeSeq ?? 0) > before);

  const lanCount = lanViewer.messages.length;
  tab2.send({ type: 'active' }); // already the latest
  await settle();
  assert.equal(lanViewer.messages.length, lanCount);

  const remoteCount = remote.messages.length;
  tab1.send({ type: 'active' });
  await settle();
  assert.ok(
    (seen(lanViewer, 'tab1').activeSeq ?? 0) >
      (seen(lanViewer, 'tab2').activeSeq ?? 0),
  );
  assert.equal(seen(lanViewer, 'tab1').scope, 'lan');
  assert.equal(remote.messages.length, remoteCount + 1);
  assert.equal(seen(remote, 'tab1').scope, 'key');
  assert.ok((seen(remote, 'tab1').activeSeq ?? 0) > before);
});

const seq = (viewer: TestClient, name: string): number => {
  const found = viewer.peers().find((p) => p.name === name);
  assert.ok(found, `${name} is not visible`);
  return found.activeSeq ?? 0;
};

test('a background registration does not outrank the tab in use', async () => {
  await reset();
  const viewer = await register('viewer');
  const secret = newSecret();
  await register('front', { secret });
  await register('hidden', { secret, background: true });
  await register('hidden-later', { secret, background: true });
  await register('elsewhere', { secret: newSecret() });

  assert.ok(seq(viewer, 'hidden') < 0);
  assert.ok(seq(viewer, 'front') > seq(viewer, 'hidden'));
  assert.ok(seq(viewer, 'hidden') > seq(viewer, 'hidden-later'));

  await register('front-later', { secret });
  assert.ok(seq(viewer, 'front-later') > seq(viewer, 'front'));
});

test('a background connection is promoted by active', async () => {
  await reset();
  const viewer = await register('viewer');
  const secret = newSecret();
  await register('front', { secret });
  const hidden = await register('hidden', { secret, background: true });

  const count = viewer.messages.length;
  hidden.send({ type: 'active' });
  await settle();
  assert.equal(viewer.messages.length, count + 1);
  assert.ok(seq(viewer, 'hidden') > seq(viewer, 'front'));
});

test('a lone background connection is listed and outranks later hidden tabs', async () => {
  await reset();
  const viewer = await register('viewer');
  const secret = newSecret();
  const lone = await register('lone', { secret, background: true });
  assert.deepEqual(names(viewer), ['lone']);

  const count = viewer.messages.length;
  lone.send({ type: 'active' }); // nothing to overtake
  await settle();
  assert.equal(viewer.messages.length, count);

  await register('hidden-later', { secret, background: true });
  assert.ok(seq(viewer, 'lone') > seq(viewer, 'hidden-later'));
});

test('a reused client id closes the older socket with 4001', async () => {
  await reset();
  const secret = newSecret();
  const viewer = await register('viewer');
  const older = await register('older', { secret, clientId: 'same-tab' });
  const closed = once(older.socket, 'close');
  await register('newer', { secret, clientId: 'same-tab' });

  const [code] = await closed;
  assert.equal(code, 4001);
  assert.deepEqual(names(viewer), ['newer']);
});

const of = <T extends ServerMessage['type']>(client: TestClient, type: T) =>
  client.messages.filter(
    (m): m is Extract<ServerMessage, { type: T }> => m.type === type,
  );
const last = <T extends ServerMessage['type']>(client: TestClient, type: T) => {
  const found = of(client, type).at(-1);
  assert.ok(found, `no ${type} message`);
  return found;
};

async function createCode(host: TestClient): Promise<string> {
  host.send({ type: 'create-link' });
  await settle();
  return last(host, 'link-created').code;
}

async function join(joiner: TestClient, code: string): Promise<void> {
  joiner.send({ type: 'join-link', code });
  await settle();
}

async function approve(host: TestClient, deviceSecret: string): Promise<void> {
  const { requestId } = last(host, 'link-request');
  host.send({ type: 'approve-link', requestId, deviceSecret });
  await settle();
}

const wrongCode = (code: string): string =>
  code === '000-000' ? '000-001' : '000-000';

test('linking gives the joiner the host secret, only after approval', async () => {
  await reset();
  const hostSecret = newSecret();
  const joinerSecret = newSecret();
  const host = await register('host', { secret: hostSecret, clientId: 'h' });
  const joiner = await register('joiner', {
    secret: joinerSecret,
    clientId: 'j',
    browser: 'Safari',
  });
  const third = await register('third', { secret: newSecret() });

  const before = Date.now();
  const code = await createCode(host);
  assert.match(code, /^\d{3}-\d{3}$/);
  const ttl = last(host, 'link-created').expiresAt - before;
  assert.ok(ttl > 4 * 60_000 && ttl <= 5 * 60_000 + 1000);

  await join(joiner, code);
  const request = last(host, 'link-request');
  const pending = last(joiner, 'link-pending');
  assert.equal(request.check, pending.check);
  assert.ok(request.check >= 10 && request.check <= 99);
  assert.equal(request.browser, 'Safari');
  assert.equal(pending.name, 'host');
  assert.ok(!joiner.raw.join('').includes(hostSecret));

  await approve(host, hostSecret);
  assert.equal(last(joiner, 'link-approved').deviceSecret, hostSecret);
  assert.equal(last(joiner, 'link-approved').name, 'host');
  assert.equal(last(host, 'link-done').browser, 'Safari');
  assert.ok(!third.raw.join('').includes(hostSecret));
  assert.ok(!third.raw.join('').includes(joinerSecret));
  assert.ok(!host.raw.join('').includes(hostSecret));
  assert.ok(!host.raw.join('').includes(joinerSecret));

  const linked = await register('host', {
    secret: hostSecret,
    clientId: 'j',
    linked: true,
  });
  assert.deepEqual(names(linked), ['third']);
  assert.deepEqual(names(host), ['third']);
  const cards = third.peers();
  assert.equal(cards.length, 2);
  assert.equal(cards[0].deviceId, cards[1].deviceId);

  // The code worked once.
  const late = await register('late', { secret: newSecret() });
  await join(late, code);
  assert.match(last(late, 'link-error').message, /not found/);
});

test('only the owner can approve, and only with its own secret', async () => {
  await reset();
  const hostSecret = newSecret();
  const host = await register('host', { secret: hostSecret });
  const joiner = await register('joiner', { secret: newSecret() });
  const intruder = await register('intruder', { secret: newSecret() });
  await join(joiner, await createCode(host));
  const { requestId } = last(host, 'link-request');

  intruder.send({
    type: 'approve-link',
    requestId,
    deviceSecret: hostSecret,
  });
  intruder.send({ type: 'decline-link', requestId });
  joiner.send({ type: 'approve-link', requestId, deviceSecret: hostSecret });
  await settle();
  assert.equal(of(intruder, 'link-error').length, 2);
  assert.equal(of(joiner, 'link-approved').length, 0);

  await approve(host, newSecret());
  assert.equal(of(joiner, 'link-approved').length, 0);
  assert.equal(of(host, 'link-done').length, 0);
  await approve(host, hostSecret);
  assert.equal(of(joiner, 'link-approved').length, 1);
});

test('decline, a second joiner, and either side ending', async () => {
  await reset();
  const secret = newSecret();
  const host = await register('host', { secret });
  const joiner = await register('joiner', { secret: newSecret() });
  const second = await register('second', { secret: newSecret() });

  let code = await createCode(host);
  await join(joiner, code);
  await join(second, code);
  assert.match(last(second, 'link-error').message, /already being used/);
  host.send({
    type: 'decline-link',
    requestId: last(host, 'link-request').requestId,
  });
  await settle();
  assert.equal(last(joiner, 'link-ended').reason, 'declined');
  await join(second, code);
  assert.match(last(second, 'link-error').message, /not found/);

  code = await createCode(host);
  await join(joiner, code);
  joiner.send({ type: 'cancel-link' });
  await settle();
  assert.equal(last(host, 'link-ended').reason, 'cancelled');
  await approve(host, secret);
  assert.equal(of(joiner, 'link-approved').length, 0);

  await join(joiner, await createCode(host));
  host.send({ type: 'cancel-link' });
  await settle();
  assert.equal(last(joiner, 'link-ended').reason, 'cancelled');

  await join(joiner, await createCode(host));
  joiner.socket.close();
  await settle();
  assert.equal(last(host, 'link-ended').reason, 'left');

  await join(second, await createCode(host));
  host.socket.close();
  await settle();
  assert.equal(last(second, 'link-ended').reason, 'left');
});

test('a new code replaces the old one', async () => {
  await reset();
  const host = await register('host', { secret: newSecret() });
  const joiner = await register('joiner', { secret: newSecret() });
  const other = await register('other', { secret: newSecret() });
  const first = await createCode(host);
  await join(joiner, first);
  const next = await createCode(host);
  assert.equal(last(joiner, 'link-ended').reason, 'cancelled');
  await join(other, first);
  assert.match(last(other, 'link-error').message, /not found/);
  await join(other, next);
  assert.equal(of(other, 'link-pending').length, 1);
});

test('different devices, the same device, and no device id are refused', async () => {
  await reset();
  const secret = newSecret();
  const host = await register('host', { secret });
  const code = await createCode(host);

  const cases = [
    { secret: newSecret(), os: 'Windows' },
    { secret: newSecret(), deviceKind: 'mobile' as const },
  ];
  for (const options of cases) {
    const joiner = await register('joiner', options);
    await join(joiner, code);
    assert.match(last(joiner, 'link-error').message, /same device/);
  }
  const sibling = await register('sibling', { secret });
  await join(sibling, code);
  assert.match(last(sibling, 'link-error').message, /already one device/);

  const anonymous = await register('anonymous');
  await join(anonymous, code);
  assert.equal(of(anonymous, 'link-error').length, 1);
  anonymous.send({ type: 'create-link' });
  await settle();
  assert.equal(of(anonymous, 'link-created').length, 0);

  const elsewhere = await register('elsewhere', {
    secret: newSecret(),
    ip: '203.0.113.20',
  });
  await join(elsewhere, code);
  assert.match(last(elsewhere, 'link-error').message, /same network/);
  assert.equal(of(host, 'link-request').length, 0);
});

test('wrong codes are limited per connection and per network group', async () => {
  await reset();
  const ip = '203.0.113.30';
  const host = await register('host', { secret: newSecret(), ip });
  const code = await createCode(host);
  const guesser = await register('guesser', { secret: newSecret(), ip });
  for (let i = 0; i < 5; i += 1) await join(guesser, wrongCode(code));
  await join(guesser, code);
  assert.match(last(guesser, 'link-error').message, /Too many/);

  const reconnected = await register('again', { secret: newSecret(), ip });
  await join(reconnected, code);
  assert.match(last(reconnected, 'link-error').message, /Too many/);
  assert.equal(of(host, 'link-request').length, 0);
});

test('a new connection does not reset the limit on wrong pairing keys', async () => {
  await reset();
  const ip = '203.0.113.40';
  const host = await register('host', { secret: newSecret(), ip: '203.0.113.41' });
  host.send({ type: 'create-key' });
  await settle();
  const { key } = last(host, 'key-created');
  for (let round = 0; round < 3; round += 1) {
    const guesser = await register(`guesser ${round}`, { ip });
    for (let i = 0; i < 5; i += 1) guesser.send({ type: 'join-key', key: wrongCode(key) });
    await settle();
  }
  const fresh = await register('fresh', { ip });
  fresh.send({ type: 'join-key', key });
  await settle();
  assert.match(last(fresh, 'key-error').message, /Too many/);

  const elsewhere = await register('elsewhere', { ip: '203.0.113.42' });
  elsewhere.send({ type: 'join-key', key });
  await settle();
  assert.equal(last(elsewhere, 'key-joined').key, key);
});

test('a rename reaches every connection of the device and nobody else', async () => {
  await reset();
  const secret = newSecret();
  const chrome = await register('Old', { secret });
  const safari = await register('Old', { secret, browser: 'Safari' });
  const viewer = await register('viewer', { secret: newSecret() });

  chrome.send({ type: 'rename', name: 'New' });
  await settle();
  assert.equal(last(safari, 'device-renamed').name, 'New');
  assert.equal(of(chrome, 'device-renamed').length, 0);
  assert.equal(of(viewer, 'device-renamed').length, 0);
  assert.deepEqual(names(viewer), ['New', 'New']);

  // Reporting only the model must not spread this connection's name again.
  safari.send({ type: 'rename', model: 'Mac' });
  await settle();
  assert.equal(of(chrome, 'device-renamed').length, 0);

  const returning = await register('Old', { secret, linked: true });
  assert.equal(last(returning, 'device-renamed').name, 'New');
  assert.deepEqual(names(viewer), ['New', 'New', 'New']);
});

test('active promotes across linked browsers', async () => {
  await reset();
  const secret = newSecret();
  const viewer = await register('viewer', { secret: newSecret() });
  const vela = await register('vela', { secret, browser: 'Vela' });
  await register('chrome', { secret, linked: false });
  assert.ok(seq(viewer, 'chrome') > seq(viewer, 'vela'));
  vela.send({ type: 'active' });
  await settle();
  assert.ok(seq(viewer, 'vela') > seq(viewer, 'chrome'));
});

const malformed = {
  type: 'register',
  name: ['x'],
  deviceKind: { a: 1 },
  os: ['o'],
  browser: ['b'],
};

test('a malformed register is ignored whole, and the connection stays usable', async () => {
  await reset();
  const viewer = await register('viewer', { secret: newSecret() });
  const broken = await open();
  broken.socket.send(JSON.stringify(malformed));
  broken.socket.send(JSON.stringify({ type: 'register' }));
  await settle();
  assert.deepEqual(of(viewer, 'peer-joined'), []);
  assert.deepEqual(broken.messages, []);
  const late = await register('late', { secret: newSecret() });
  assert.deepEqual(names(late), ['viewer']);

  broken.send({
    type: 'register',
    name: 'fixed',
    deviceKind: 'desktop',
    os: 'macOS',
    browser: 'Chrome',
  });
  await settle();
  assert.deepEqual(names(viewer), ['fixed', 'late']);
  assert.equal(of(broken, 'registered').length, 1);
});

const closeCode = async (client: TestClient): Promise<unknown> => {
  const [code] = await once(client.socket, 'close', {
    signal: AbortSignal.timeout(5_000),
  });
  return code;
};

test('a bad or oversized frame closes only its sender', async () => {
  await reset();
  const viewer = await register('viewer', { secret: newSecret() });
  const invalid = await register('invalid', { secret: newSecret() });
  const huge = await register('huge', { secret: newSecret() });
  const other = await register('other', { secret: newSecret() });

  const invalidClosed = closeCode(invalid);
  invalid.socket.send(Buffer.from([0xff]), { binary: false });
  assert.equal(await invalidClosed, 1007);

  const hugeClosed = closeCode(huge);
  huge.socket.send('x'.repeat(256 * 1024 + 1));
  assert.equal(await hugeClosed, 1009);

  await settle();
  assert.deepEqual(names(viewer), ['other']);
  other.send({ type: 'rename', name: 'still here' });
  await settle();
  assert.deepEqual(names(viewer), ['still here']);
  assert.doesNotMatch(serverErrors, /uncaughtException|Invalid|Max payload/i);
});

async function newKey(client: TestClient): Promise<string> {
  client.send({ type: 'create-key' });
  await settle();
  const created = client.messages.filter((m) => m.type === 'key-created').at(-1);
  assert.ok(created?.type === 'key-created');
  return created.key;
}

async function joinKey(client: TestClient, key: string): Promise<ServerMessage> {
  const count = client.messages.length;
  client.send({ type: 'join-key', key });
  await settle();
  const reply = client.messages
    .slice(count)
    .find((m) => m.type === 'key-joined' || m.type === 'key-error');
  assert.ok(reply);
  return reply;
}

test('a key outlives its members dropping, but not the last one leaving', async () => {
  await reset();
  const host = await register('host', { clientId: 'host-tab' });
  const key = await newKey(host);

  host.socket.terminate();
  await settle();
  const guest = await register('guest', { ip: '203.0.113.7' });
  assert.equal((await joinKey(guest, key)).type, 'key-joined');

  guest.send({ type: 'leave-key' });
  await settle();
  assert.equal((await joinKey(guest, key)).type, 'key-error');
});

test('a replaced socket keeps the key, and rejoining it alone does not end it', async () => {
  await reset();
  const first = await register('host', { clientId: 'same-tab' });
  const key = await newKey(first);
  const second = await register('host', { clientId: 'same-tab' });
  assert.equal((await joinKey(second, key)).type, 'key-joined');
  assert.equal((await joinKey(second, key)).type, 'key-joined');
  const guest = await register('guest', { ip: '203.0.113.7' });
  assert.equal((await joinKey(guest, key)).type, 'key-joined');
  assert.deepEqual(names(guest), ['host']);
});

test('key members see each other as key peers, also after registering again', async () => {
  await reset();
  const host = await register('host', { clientId: 'h' });
  const guest = await register('guest');
  const lan = await register('lan');
  await joinKey(guest, await newKey(host));
  const scope = (viewer: TestClient, name: string) =>
    viewer.peers().find((p) => p.name === name)?.scope;

  host.send({
    type: 'register',
    clientId: 'h',
    name: 'host',
    deviceKind: 'desktop',
    os: 'macOS',
    browser: 'Chrome',
  });
  await settle();
  assert.equal(scope(guest, 'host'), 'key');
  assert.equal(scope(host, 'guest'), 'key');
  assert.equal(scope(lan, 'host'), 'lan');
  assert.equal(scope(host, 'lan'), 'lan');
});

test('offers, answers, candidates and call control are relayed unchanged', async () => {
  await reset();
  const caller = await register('caller', { secret: newSecret() });
  const callee = await register('callee', { secret: newSecret() });
  const targetId = caller.peers()[0].id;
  const fromId = callee.peers()[0].id;
  // Larger than any real SDP, to show the frame limit leaves room.
  const sdp = `v=0\r\n${'a=candidate:1 1 udp 1 192.168.1.2 5 typ host\r\n'.repeat(2000)}`;
  const candidate = {
    candidate: '',
    sdpMid: null,
    sdpMLineIndex: null,
    usernameFragment: null,
  };
  const sent: Extract<ClientMessage, { type: 'signal' | 'call-control' }>[] = [
    { type: 'signal', targetId, signalKind: 'offer', sdp },
    { type: 'signal', targetId, signalKind: 'answer', channel: 'call', sdp },
    { type: 'signal', targetId, signalKind: 'ice', candidate },
    { type: 'call-control', targetId, action: 'call-ring', mode: 'video' },
    {
      type: 'call-control',
      targetId,
      action: 'call-decline',
      reason: 'declined',
    },
  ];
  const count = callee.messages.length;
  for (const message of sent) {
    caller.socket.send(JSON.stringify({ ...message, extra: 'dropped' }));
  }
  await settle();
  assert.deepEqual(
    callee.messages.slice(count),
    sent.map((message) => {
      const relayed: Record<string, unknown> = { ...message, fromId };
      delete relayed.targetId;
      return relayed;
    }),
  );
});
