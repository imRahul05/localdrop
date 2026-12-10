import { createServer, IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';
import { randomInt, randomUUID } from 'node:crypto';
import next from 'next';
import { WebSocket, WebSocketServer } from 'ws';
import { resolveIceServers } from './src/lib/turn-adapter';
import type {
  ClientMessage,
  DeviceKind,
  PeerDevice,
  ServerMessage,
} from './src/types/signaling';

interface ConnectedClient {
  id: string;
  socket: WebSocket;
  lanGroup: string;
  keyRoom: string | null;
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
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

const clients = new Map<string, ConnectedClient>();
const keyRooms = new Map<string, KeyRoom>();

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
    scope,
  };
}

function getVisiblePeersFor(viewer: ConnectedClient): PeerDevice[] {
  const visible = new Map<string, PeerDevice>();

  for (const other of clients.values()) {
    if (other.id === viewer.id) continue;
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
        if (member) {
          visible.set(member.id, toPeerDevice(member, 'key'));
        }
      }
    }
  }

  return Array.from(visible.values());
}

function broadcastPeersToGroup(lanGroup: string): void {
  for (const client of clients.values()) {
    if (client.lanGroup === lanGroup) {
      sendJson(client.socket, {
        type: 'peers',
        peers: getVisiblePeersFor(client),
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
      client.name = msg.name.slice(0, 40) || 'Unnamed Device';
      client.deviceKind = msg.deviceKind;
      client.os = msg.os.slice(0, 24);
      client.browser = msg.browser.slice(0, 24);
      void resolveIceServers().then((iceServers) => {
        sendJson(client.socket, {
          type: 'registered',
          peerId: client.id,
          lanUrls: getLanUrls(port),
          iceServers,
        });
      });
      broadcastPeersToGroup(client.lanGroup);
      break;
    }

    case 'rename': {
      client.name = msg.name.slice(0, 40) || client.name;
      broadcastPeersToGroup(client.lanGroup);
      if (client.keyRoom) {
        broadcastPeersToRoom(client.keyRoom);
      }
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
      const normalized = normalizeKeyCode(msg.key);
      if (!normalized) {
        sendJson(client.socket, {
          type: 'key-error',
          message: 'Enter a valid 6-digit pairing key.',
        });
        return;
      }

      const room = keyRooms.get(normalized);
      if (!room || room.expiresAt < Date.now()) {
        if (room) keyRooms.delete(normalized);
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
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    }
  }
}

setInterval(() => {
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

async function bootstrap(): Promise<void> {
  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();
  await app.prepare();
  const upgradeHandler = app.getUpgradeHandler();

  const server = createServer((req, res) => {
    void handle(req, res);
  });

  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    const id = randomUUID();
    const lanGroup = resolveLanGroup(req);

    const client: ConnectedClient = {
      id,
      socket,
      lanGroup,
      keyRoom: null,
      name: 'Connecting Device',
      deviceKind: 'desktop',
      os: 'Unknown',
      browser: 'Browser',
    };

    clients.set(id, client);

    socket.on('message', (data) => {
      handleClientMessage(client, data.toString());
    });

    socket.on('close', () => {
      const group = client.lanGroup;
      leaveCurrentKeyRoom(client);
      clients.delete(id);
      broadcastPeersToGroup(group);
    });
  });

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

  server.listen(port, hostname, () => {
    const lanUrls = getLanUrls(port);
    console.log(`\nLocalDrop running on http://localhost:${port}`);
    if (lanUrls.length > 0) {
      console.log(`Same Wi-Fi URL(s): ${lanUrls.join(', ')}`);
    }
  });
}

void bootstrap();
