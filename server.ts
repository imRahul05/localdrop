import { createServer, IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import next from 'next';
import { WebSocket, WebSocketServer } from 'ws';
import { resolveIceServers } from './src/lib/turn-adapter';
import { DEVICE_SECRET_PATTERN } from './src/types/signaling';
import type {
  ClientMessage,
  DeviceKind,
  PeerDevice,
  ServerMessage,
} from './src/types/signaling';

interface ConnectedClient {
  id: string;
  clientKey: string | null;
  deviceId: string | null;
  /** 0 until the client has registered; negative if it registered in the background. */
  activeSeq: number;
  socket: WebSocket;
  lanGroup: string;
  keyRoom: string | null;
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
  model: string;
  isAlive: boolean;
  failedKeyAttempts: number[];
}

interface KeyRoom {
  code: string;
  expiresAt: number;
  memberIds: Set<string>;
}

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOST ?? '0.0.0.0';
const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const KEY_TTL_MS = 30 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const KEY_RATE_WINDOW_MS = 60_000;
const MAX_KEY_FAILS_PER_MIN = 5;
const REPLACED_CLOSE_CODE = 4001;
const REPLACED_TERMINATE_MS = 5_000;

const clients = new Map<string, ConnectedClient>();
const keyRooms = new Map<string, KeyRoom>();
let activeSeqCounter = 0;
/** Counts down, so each background registration ranks below everything before it. */
let backgroundSeqCounter = 0;

const IGNORED_IFACE_PREFIXES = [
  'utun',
  'awdl',
  'llw',
  'bridge',
  'docker',
  'veth',
  'vmnet',
  'vboxnet',
  'tailscale',
  'tun',
  'tap',
  'lo',
];

const PREFERRED_IFACES = ['en0', 'en1', 'wlan0', 'eth0', 'wi-fi'];

function getLanUrls(serverPort: number): string[] {
  if (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PUBLIC_DOMAIN) {
    return [];
  }

  const interfaces = networkInterfaces();
  const preferred: string[] = [];
  const others: string[] = [];

  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    const lowerName = ifaceName.toLowerCase();
    if (IGNORED_IFACE_PREFIXES.some((prefix) => lowerName.startsWith(prefix))) {
      continue;
    }

    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.endsWith('.0')) continue;
      const url = `http://${entry.address}:${serverPort}`;
      if (PREFERRED_IFACES.some((name) => lowerName.includes(name))) {
        preferred.push(url);
      } else {
        others.push(url);
      }
    }
  }

  return [...preferred, ...others];
}

function normalizeIp(rawIp: string | undefined): string {
  if (!rawIp) return '127.0.0.1';
  const trimmed = rawIp.trim();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (ip.startsWith('172.')) {
    const secondOctet = Number.parseInt(ip.split('.')[1] ?? '', 10);
    if (secondOctet >= 16 && secondOctet <= 31) return true;
  }
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) {
    return true;
  }
  return false;
}

function resolveLanGroup(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  const headerIp = Array.isArray(forwarded)
    ? forwarded[0]
    : forwarded?.split(',')[0];
  const ip = normalizeIp(headerIp ?? req.socket.remoteAddress);
  return isPrivateOrLocalIp(ip) ? 'local-lan' : `net:${ip}`;
}

function sendJson(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function deriveDeviceId(secret: unknown): string | null {
  if (typeof secret !== 'string' || !DEVICE_SECRET_PATTERN.test(secret)) {
    return null;
  }
  return createHash('sha256')
    .update(`localdrop-device-v1:${secret}`)
    .digest('base64url')
    .slice(0, 22);
}

/** Connections without a device id are each their own device. */
function isSameDevice(a: ConnectedClient, b: ConnectedClient): boolean {
  return a.deviceId !== null && a.deviceId === b.deviceId;
}

function toPeerDevice(
  client: ConnectedClient,
  scope: 'lan' | 'key',
): PeerDevice {
  return {
    id: client.id,
    name: client.name,
    deviceKind: client.deviceKind,
    os: client.os,
    browser: client.browser,
    model: client.model || undefined,
    scope,
    deviceId: client.deviceId ?? undefined,
    activeSeq: client.activeSeq,
  };
}

function getVisiblePeersFor(viewer: ConnectedClient): PeerDevice[] {
  const visible = new Map<string, PeerDevice>();

  for (const other of clients.values()) {
    if (other.id === viewer.id || isSameDevice(other, viewer)) continue;
    // An unregistered socket may turn out to be this device; it is announced when it registers.
    if (other.activeSeq === 0) continue;
    if (other.lanGroup === viewer.lanGroup) {
      visible.set(other.id, toPeerDevice(other, 'lan'));
    }
  }

  if (viewer.keyRoom) {
    const room = keyRooms.get(viewer.keyRoom);
    if (room) {
      for (const memberId of room.memberIds) {
        if (memberId === viewer.id) continue;
        const member = clients.get(memberId);
        if (member && !isSameDevice(member, viewer)) {
          visible.set(member.id, toPeerDevice(member, 'key'));
        }
      }
    }
  }

  return Array.from(visible.values());
}

function notifyPeerJoinedLan(joined: ConnectedClient): void {
  const peer = toPeerDevice(joined, 'lan');
  for (const other of clients.values()) {
    if (other.id === joined.id || isSameDevice(other, joined)) continue;
    if (other.lanGroup === joined.lanGroup) {
      sendJson(other.socket, { type: 'peer-joined', peer });
    }
  }
}

function notifyPeerLeftLan(departedId: string, lanGroup: string): void {
  for (const other of clients.values()) {
    if (other.id === departedId) continue;
    if (other.lanGroup === lanGroup) {
      sendJson(other.socket, { type: 'peer-left', peerId: departedId });
    }
  }
}

function notifyPeerUpdated(updated: ConnectedClient): void {
  for (const other of clients.values()) {
    if (other.id === updated.id || isSameDevice(other, updated)) continue;
    if (updated.keyRoom && other.keyRoom === updated.keyRoom) {
      sendJson(other.socket, {
        type: 'peer-joined',
        peer: toPeerDevice(updated, 'key'),
      });
    } else if (other.lanGroup === updated.lanGroup) {
      sendJson(other.socket, {
        type: 'peer-joined',
        peer: toPeerDevice(updated, 'lan'),
      });
    }
  }
}

function broadcastPeersToRoom(roomCode: string): void {
  const room = keyRooms.get(roomCode);
  if (!room) return;
  for (const memberId of room.memberIds) {
    const member = clients.get(memberId);
    if (member) {
      sendJson(member.socket, {
        type: 'peers',
        peers: getVisiblePeersFor(member),
      });
    }
  }
}

function normalizeKeyCode(rawKey: string): string {
  const digits = rawKey.replace(/\D/g, '');
  if (digits.length !== 6) return '';
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}

function generateUniqueKeyCode(): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const num = randomInt(100000, 1000000).toString();
    const formatted = `${num.slice(0, 3)}-${num.slice(3)}`;
    if (!keyRooms.has(formatted)) {
      return formatted;
    }
  }
  return `${randomInt(100, 1000)}-${randomInt(100, 1000)}`;
}

function leaveCurrentKeyRoom(client: ConnectedClient): void {
  if (!client.keyRoom) return;
  const previousCode = client.keyRoom;
  const room = keyRooms.get(previousCode);
  client.keyRoom = null;

  if (!room) return;
  room.memberIds.delete(client.id);
  if (room.memberIds.size === 0) {
    keyRooms.delete(previousCode);
  } else {
    broadcastPeersToRoom(previousCode);
  }
}

function canSignalPeer(sender: ConnectedClient, target: ConnectedClient): boolean {
  if (sender.lanGroup === target.lanGroup) return true;
  if (sender.keyRoom && sender.keyRoom === target.keyRoom) return true;
  return false;
}

function isKeyRateLimited(client: ConnectedClient): boolean {
  const cutoff = Date.now() - KEY_RATE_WINDOW_MS;
  client.failedKeyAttempts = client.failedKeyAttempts.filter(
    (ts) => ts > cutoff,
  );
  return client.failedKeyAttempts.length >= MAX_KEY_FAILS_PER_MIN;
}

function recordFailedKeyAttempt(client: ConnectedClient): void {
  client.failedKeyAttempts.push(Date.now());
}

/** The code tells a still-live page (a duplicated tab) to take a new client id. */
function closeReplacedSocket(socket: WebSocket): void {
  socket.close(REPLACED_CLOSE_CODE, 'Replaced by a newer connection');
  const timer = setTimeout(() => socket.terminate(), REPLACED_TERMINATE_MS);
  socket.once('close', () => clearTimeout(timer));
}

function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const parsed = JSON.parse(raw) as ClientMessage;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function handleClientMessage(client: ConnectedClient, raw: string): void {
  const msg = parseClientMessage(raw);
  if (!msg) return;

  switch (msg.type) {
    case 'register': {
      const incomingKey =
        typeof msg.clientId === 'string' && msg.clientId.trim().length > 0
          ? msg.clientId.trim().slice(0, 64)
          : null;

      if (incomingKey) {
        client.clientKey = incomingKey;
        for (const existing of Array.from(clients.values())) {
          if (existing.id !== client.id && existing.clientKey === incomingKey) {
            const oldGroup = existing.lanGroup;
            leaveCurrentKeyRoom(existing);
            clients.delete(existing.id);
            notifyPeerLeftLan(existing.id, oldGroup);
            closeReplacedSocket(existing.socket);
          }
        }
      }

      client.deviceId = deriveDeviceId(msg.deviceSecret);
      client.activeSeq =
        msg.background === true ? --backgroundSeqCounter : ++activeSeqCounter;
      client.name = msg.name.slice(0, 40) || 'Unnamed Device';
      client.deviceKind = msg.deviceKind;
      client.os = msg.os.slice(0, 24);
      client.browser = msg.browser.slice(0, 24);
      client.model =
        typeof msg.model === 'string' ? msg.model.trim().slice(0, 32) : '';
      void resolveIceServers().then((iceServers) => {
        sendJson(client.socket, {
          type: 'registered',
          peerId: client.id,
          lanUrls: getLanUrls(port),
          iceServers,
        });
      });
      sendJson(client.socket, {
        type: 'peers',
        peers: getVisiblePeersFor(client),
      });
      notifyPeerJoinedLan(client);
      break;
    }

    case 'rename': {
      client.name = msg.name.slice(0, 40) || client.name;
      if (typeof msg.model === 'string' && msg.model.trim().length > 0) {
        client.model = msg.model.trim().slice(0, 32);
      }
      notifyPeerUpdated(client);
      break;
    }

    case 'active': {
      if (!client.deviceId) return;
      const isLatest = Array.from(clients.values()).every(
        (other) =>
          other.id === client.id ||
          !isSameDevice(other, client) ||
          other.activeSeq < client.activeSeq,
      );
      // Nothing changes for viewers, so say nothing.
      if (isLatest) return;
      client.activeSeq = ++activeSeqCounter;
      notifyPeerUpdated(client);
      break;
    }

    case 'create-key': {
      leaveCurrentKeyRoom(client);
      const code = generateUniqueKeyCode();
      const expiresAt = Date.now() + KEY_TTL_MS;
      const room: KeyRoom = {
        code,
        expiresAt,
        memberIds: new Set([client.id]),
      };
      keyRooms.set(code, room);
      client.keyRoom = code;
      sendJson(client.socket, {
        type: 'key-created',
        key: code,
        expiresAt,
      });
      sendJson(client.socket, {
        type: 'peers',
        peers: getVisiblePeersFor(client),
      });
      break;
    }

    case 'join-key': {
      if (isKeyRateLimited(client)) {
        sendJson(client.socket, {
          type: 'key-error',
          message: 'Too many invalid attempts. Please wait a minute.',
        });
        return;
      }

      const normalized = normalizeKeyCode(msg.key);
      if (!normalized) {
        recordFailedKeyAttempt(client);
        sendJson(client.socket, {
          type: 'key-error',
          message: 'Enter a valid 6-digit pairing key.',
        });
        return;
      }

      const room = keyRooms.get(normalized);
      if (!room || room.expiresAt < Date.now()) {
        if (room) keyRooms.delete(normalized);
        recordFailedKeyAttempt(client);
        sendJson(client.socket, {
          type: 'key-error',
          message: 'Pairing key not found or expired.',
        });
        return;
      }

      leaveCurrentKeyRoom(client);
      room.memberIds.add(client.id);
      client.keyRoom = normalized;

      sendJson(client.socket, {
        type: 'key-joined',
        key: normalized,
        peers: getVisiblePeersFor(client),
      });
      broadcastPeersToRoom(normalized);
      break;
    }

    case 'leave-key': {
      leaveCurrentKeyRoom(client);
      sendJson(client.socket, {
        type: 'peers',
        peers: getVisiblePeersFor(client),
      });
      break;
    }

    case 'signal': {
      const target = clients.get(msg.targetId);
      if (!target || !canSignalPeer(client, target)) return;
      sendJson(target.socket, {
        type: 'signal',
        fromId: client.id,
        signalKind: msg.signalKind,
        channel: msg.channel,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    }

    case 'call-control': {
      const target = clients.get(msg.targetId);
      if (!target || !canSignalPeer(client, target)) return;
      sendJson(target.socket, {
        type: 'call-control',
        fromId: client.id,
        action: msg.action,
        mode: msg.mode,
        reason: msg.reason,
      });
      break;
    }
  }
}

async function bootstrap(): Promise<void> {
  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();
  await app.prepare();
  const upgradeHandler = app.getUpgradeHandler();

  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', clients: clients.size }));
      return;
    }
    void handle(req, res);
  });

  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    const id = randomUUID();
    const lanGroup = resolveLanGroup(req);

    const client: ConnectedClient = {
      id,
      clientKey: null,
      deviceId: null,
      activeSeq: 0,
      socket,
      lanGroup,
      keyRoom: null,
      name: 'Connecting Device',
      deviceKind: 'desktop',
      os: 'Unknown',
      browser: 'Browser',
      model: '',
      isAlive: true,
      failedKeyAttempts: [],
    };

    clients.set(id, client);

    socket.on('pong', () => {
      client.isAlive = true;
    });

    socket.on('message', (data) => {
      if (!clients.has(id)) return; // replaced, waiting to close
      client.isAlive = true;
      handleClientMessage(client, data.toString());
    });

    socket.on('close', () => {
      if (!clients.has(id)) return;
      const group = client.lanGroup;
      leaveCurrentKeyRoom(client);
      clients.delete(id);
      notifyPeerLeftLan(id, group);
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const client of clients.values()) {
      if (!client.isAlive) {
        client.socket.terminate();
        continue;
      }
      client.isAlive = false;
      client.socket.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  const expiryTimer = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of keyRooms.entries()) {
      if (room.expiresAt < now) {
        for (const memberId of room.memberIds) {
          const member = clients.get(memberId);
          if (member && member.keyRoom === code) {
            member.keyRoom = null;
            sendJson(member.socket, {
              type: 'key-error',
              message: 'Pairing key expired.',
            });
            sendJson(member.socket, {
              type: 'peers',
              peers: getVisiblePeersFor(member),
            });
          }
        }
        keyRooms.delete(code);
      }
    }
  }, 60_000);

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
      return;
    }
    void upgradeHandler(req, socket, head);
  });

  function shutdown(): void {
    clearInterval(heartbeatTimer);
    clearInterval(expiryTimer);
    for (const client of clients.values()) {
      client.socket.close(1001, 'Server restarting');
    }
    wss.close(() => {
      server.close(() => {
        process.exit(0);
      });
    });
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  server.listen(port, hostname, () => {
    const lanUrls = getLanUrls(port);
    console.log(`\nLocalDrop running on http://localhost:${port}`);
    if (lanUrls.length > 0) {
      console.log(`Same Wi-Fi URL(s): ${lanUrls.join(', ')}`);
    }
  });
}

void bootstrap();
