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
  PeerDevice,
  ServerMessage,
} from '../src/types/signaling';

let server: ChildProcess;
let url = '';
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
    stdio: ['ignore', 'pipe', 'inherit'],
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
  options: { secret?: string; clientId?: string; ip?: string } = {},
): Promise<TestClient> {
  const client = await open(options.ip);
  client.send({
    type: 'register',
    clientId: options.clientId,
    deviceSecret: options.secret,
    name,
    deviceKind: 'desktop',
    os: 'macOS',
    browser: 'Chrome',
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
