import { createServer, IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import next from 'next';
import { WebSocket, WebSocketServer } from 'ws';
import { parseClientMessage } from './src/lib/client-message';
import { normalizeCode } from './src/lib/link-code';
import { createLinkRegistry, type LinkSession } from './src/lib/link-registry';
import { resolveIceServers } from './src/lib/turn-adapter';
import { createUsageStatsCollector } from './src/lib/usage-stats';
import { DEVICE_SECRET_PATTERN } from './src/types/signaling';
import type {
  DeviceKind,
  LinkEndReason,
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
/** Higher than for one connection: an office or a phone network shares one address. */
const MAX_KEY_FAILS_PER_NETWORK = 15;
/** Six digits are guessable from many addresses at once, so all of them together are limited too. */
const MAX_KEY_FAILS_TOTAL = 300;
const ALL_NETWORKS = '*';
const REPLACED_CLOSE_CODE = 4001;
const REPLACED_TERMINATE_MS = 5_000;
const LINK_TTL_MS = 5 * 60 * 1000;
/** Rooms whose members all dropped are kept for a reconnect, up to this many. */
const MAX_EMPTY_ROOMS = 1_000;
/** Signaling is small: an SDP for video with every candidate is tens of KB. `ws` allows 100 MiB. */
const MAX_MESSAGE_BYTES = 256 * 1024;

const clients = new Map<string, ConnectedClient>();
const keyRooms = new Map<string, KeyRoom>();
/** Wrong link codes per network group: a new connection must not reset the limit. */
const failedLinkAttempts = new Map<string, number[]>();
/** The same for pairing keys, plus one entry for everyone together (`ALL_NETWORKS`). */
const failedKeyJoins = new Map<string, number[]>();
const usageStats = createUsageStatsCollector();

function countLiveDevices(): number {
  const unique = new Set<string>();
  for (const client of clients.values()) {
    if (client.activeSeq === 0) continue;
    unique.add(client.deviceId ?? client.clientKey ?? client.id);
  }
  return unique.size;
}
const links = createLinkRegistry({
  ttlMs: LINK_TTL_MS,
  generateCode: generateUniqueCode,
  onExpire: (session) => notifyLinkEnded(session, 'expired'),
});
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

function deriveDeviceId(secret: string | undefined): string | null {
  if (!secret || !DEVICE_SECRET_PATTERN.test(secret)) {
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

function generateUniqueCode(isTaken: (code: string) => boolean): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const num = randomInt(100000, 1000000).toString();
    const formatted = `${num.slice(0, 3)}-${num.slice(3)}`;
    if (!isTaken(formatted)) {
      return formatted;
    }
  }
  return `${randomInt(100, 1000)}-${randomInt(100, 1000)}`;
}

function capEmptyRooms(): void {
  const empty = Array.from(keyRooms.values()).filter(
    (room) => room.memberIds.size === 0,
  );
  for (const room of empty.slice(0, -MAX_EMPTY_ROOMS)) {
    keyRooms.delete(room.code);
  }
}

/**
 * A dropped connection (`disconnected`) keeps an empty room until its TTL, so a shared link
 * survives a network blip. Leaving on purpose as the last member ends the room.
 */
function leaveCurrentKeyRoom(
  client: ConnectedClient,
  disconnected = false,
): void {
  if (!client.keyRoom) return;
  const previousCode = client.keyRoom;
  const room = keyRooms.get(previousCode);
  client.keyRoom = null;

  if (!room) return;
  room.memberIds.delete(client.id);
  if (room.memberIds.size === 0) {
    if (disconnected) capEmptyRooms();
    else keyRooms.delete(previousCode);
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

function isKeyJoinLimited(client: ConnectedClient): boolean {
  const fails = (group: string): number =>
    recentAttempts(failedKeyJoins.get(group) ?? []).length;
  return (
    isKeyRateLimited(client) ||
    fails(client.lanGroup) >= MAX_KEY_FAILS_PER_NETWORK ||
    fails(ALL_NETWORKS) >= MAX_KEY_FAILS_TOTAL
  );
}

function recordFailedKeyJoin(client: ConnectedClient): void {
  recordFailedKeyAttempt(client);
  for (const group of [client.lanGroup, ALL_NETWORKS]) {
    failedKeyJoins.set(group, [
      ...recentAttempts(failedKeyJoins.get(group) ?? []),
      Date.now(),
    ]);
  }
}

function recordFailedKeyAttempt(client: ConnectedClient): void {
  client.failedKeyAttempts.push(Date.now());
}

function recentAttempts(timestamps: number[]): number[] {
  const cutoff = Date.now() - KEY_RATE_WINDOW_MS;
  return timestamps.filter((ts) => ts > cutoff);
}

function sendLinkError(client: ConnectedClient, message: string): void {
  sendJson(client.socket, { type: 'link-error', message });
}

/** `exceptId` is the side that caused it and already knows. */
function notifyLinkEnded(
  session: LinkSession,
  reason: LinkEndReason,
  exceptId?: string,
): void {
  for (const id of [session.hostId, session.request?.joinerId]) {
    const member = id && id !== exceptId ? clients.get(id) : undefined;
    if (member) sendJson(member.socket, { type: 'link-ended', reason });
  }
}

/** Ends the link this connection hosts or is waiting to join. */
function dropLink(client: ConnectedClient, reason: LinkEndReason): void {
  const session = links.findByMember(client.id);
  if (!session) return;
  links.remove(session);
  notifyLinkEnded(session, reason, client.id);
}

function joinLink(client: ConnectedClient, rawCode: unknown): void {
  const groupFails = recentAttempts(
    failedLinkAttempts.get(client.lanGroup) ?? [],
  );
  if (isKeyRateLimited(client) || groupFails.length >= MAX_KEY_FAILS_PER_MIN) {
    sendLinkError(client, 'Too many invalid attempts. Please wait a minute.');
    return;
  }
  const fail = (message: string): void => {
    recordFailedKeyAttempt(client);
    failedLinkAttempts.set(client.lanGroup, [...groupFails, Date.now()]);
    sendLinkError(client, message);
  };

  const code = normalizeCode(rawCode);
  if (!code) return fail('Enter a valid 6-digit link code.');
  const session = links.get(code);
  const host = session ? clients.get(session.hostId) : undefined;
  if (!session || !host) return fail('Link code not found or expired.');
  if (!client.deviceId) {
    return sendLinkError(client, 'Linking is not available in this browser.');
  }
  if (isSameDevice(host, client)) {
    return sendLinkError(client, 'These browsers are already one device.');
  }
  // Browsers on one machine share its network. This keeps a link sent from elsewhere from working.
  if (host.lanGroup !== client.lanGroup) {
    return fail(
      'Both browsers must use the same network. Turn off any VPN or iCloud Private Relay and try again.',
    );
  }
  // Linked browsers are hidden from each other, so two different devices must never be linked.
  if (host.deviceKind !== client.deviceKind || host.os !== client.os) {
    return sendLinkError(
      client,
      'Linking is only for browsers on the same device. To send files between devices, just open LocalDrop on both.',
    );
  }
  if (session.request) {
    if (session.request.joinerId === client.id) return;
    return sendLinkError(client, 'That code is already being used.');
  }

  dropLink(client, 'cancelled');
  const requestId = randomUUID();
  const check = randomInt(10, 100);
  session.request = { id: requestId, joinerId: client.id };
  sendJson(host.socket, {
    type: 'link-request',
    requestId,
    name: client.name,
    os: client.os,
    browser: client.browser,
    check,
  });
  sendJson(client.socket, {
    type: 'link-pending',
    check,
    name: host.name,
    browser: host.browser,
  });
}

/** The hosted session with this pending request, or null after telling the client. */
function findOwnRequest(
  client: ConnectedClient,
  requestId: string,
): LinkSession | null {
  const session = links.findByMember(client.id);
  if (session?.hostId === client.id && session.request?.id === requestId) {
    return session;
  }
  sendLinkError(client, 'That link request is no longer active.');
  return null;
}

/** The secret is passed straight from this message to the joiner: never stored or logged. */
function approveLink(
  client: ConnectedClient,
  requestId: string,
  deviceSecret: string,
): void {
  const session = findOwnRequest(client, requestId);
  if (!session?.request) return;
  const joiner = clients.get(session.request.joinerId);
  const deviceId = deriveDeviceId(deviceSecret);
  if (!joiner || deviceId === null || deviceId !== client.deviceId) {
    sendLinkError(client, 'Could not link. Start again.');
    return;
  }
  links.remove(session);
  sendJson(joiner.socket, {
    type: 'link-approved',
    deviceSecret,
    name: client.name,
  });
  sendJson(client.socket, {
    type: 'link-done',
    name: joiner.name,
    browser: joiner.browser,
  });
}

/** Other registered connections of the same device, most recently used first. */
function siblingsOf(client: ConnectedClient): ConnectedClient[] {
  return Array.from(clients.values())
    .filter(
      (other) =>
        other.id !== client.id &&
        other.activeSeq !== 0 &&
        isSameDevice(other, client),
    )
    .sort((a, b) => b.activeSeq - a.activeSeq);
}

/** The code tells a still-live page (a duplicated tab) to take a new client id. */
function closeReplacedSocket(socket: WebSocket): void {
  socket.close(REPLACED_CLOSE_CODE, 'Replaced by a newer connection');
  const timer = setTimeout(() => socket.terminate(), REPLACED_TERMINATE_MS);
  socket.once('close', () => clearTimeout(timer));
}

function handleClientMessage(client: ConnectedClient, raw: string): void {
  const msg = parseClientMessage(raw);
  if (!msg) return;

  switch (msg.type) {
    case 'register': {
      const incomingKey = msg.clientId?.trim().slice(0, 64) || null;

      if (incomingKey) {
        client.clientKey = incomingKey;
        for (const existing of Array.from(clients.values())) {
          if (existing.id !== client.id && existing.clientKey === incomingKey) {
            const oldGroup = existing.lanGroup;
            leaveCurrentKeyRoom(existing, true);
            dropLink(existing, 'left');
            clients.delete(existing.id);
            notifyPeerLeftLan(existing.id, oldGroup);
            closeReplacedSocket(existing.socket);
          }
        }
      }

      const deviceId = deriveDeviceId(msg.deviceSecret);
      if (client.deviceId !== deviceId) dropLink(client, 'left');
      client.deviceId = deviceId;
      client.activeSeq =
        msg.background === true ? --backgroundSeqCounter : ++activeSeqCounter;
      client.name = msg.name.slice(0, 40) || 'Unnamed Device';
      client.deviceKind = msg.deviceKind;
      client.os = msg.os.slice(0, 24);
      client.browser = msg.browser.slice(0, 24);
      client.model = msg.model?.trim().slice(0, 32) ?? '';
      // A linked browser may have missed a rename while it was closed.
      const sibling = msg.linked === true ? siblingsOf(client)[0] : undefined;
      if (sibling && sibling.name !== client.name) {
        client.name = sibling.name;
        sendJson(client.socket, { type: 'device-renamed', name: client.name });
      }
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
      notifyPeerUpdated(client);
      usageStats.recordDeviceSeen(
        client.deviceId ?? client.clientKey ?? client.id,
        client.os,
        countLiveDevices(),
      );
      break;
    }

    case 'rename': {
      const name = msg.name?.slice(0, 40) ?? '';
      if (name) client.name = name;
      const model = msg.model?.trim().slice(0, 32);
      if (model) client.model = model;
      notifyPeerUpdated(client);
      if (!name) break;
      // One card per device, so every connection of it carries the same name.
      for (const other of siblingsOf(client)) {
        other.name = name;
        sendJson(other.socket, { type: 'device-renamed', name });
        notifyPeerUpdated(other);
      }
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
      usageStats.recordDeviceSeen(
        client.deviceId ?? client.clientKey ?? client.id,
        client.os,
        countLiveDevices(),
      );
      break;
    }

    case 'create-key': {
      leaveCurrentKeyRoom(client);
      const code = generateUniqueCode((candidate) => keyRooms.has(candidate));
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
      usageStats.recordKeyCreated();
      break;
    }

    case 'join-key': {
      if (isKeyJoinLimited(client)) {
        sendJson(client.socket, {
          type: 'key-error',
          message: 'Too many invalid attempts. Please wait a minute.',
        });
        return;
      }

      const normalized = normalizeCode(msg.key);
      if (!normalized) {
        recordFailedKeyJoin(client);
        sendJson(client.socket, {
          type: 'key-error',
          message: 'Enter a valid 6-digit pairing key.',
        });
        return;
      }

      const room = keyRooms.get(normalized);
      if (!room || room.expiresAt < Date.now()) {
        if (room) keyRooms.delete(normalized);
        recordFailedKeyJoin(client);
        sendJson(client.socket, {
          type: 'key-error',
          message: 'Pairing key not found or expired.',
        });
        return;
      }

      // Leaving the room being joined would delete it when this client is alone in it.
      if (client.keyRoom !== normalized) leaveCurrentKeyRoom(client);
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

    case 'create-link': {
      if (!client.deviceId) {
        sendLinkError(client, 'Linking is not available in this browser.');
        return;
      }
      dropLink(client, 'cancelled');
      const { code, expiresAt } = links.create(client.id);
      sendJson(client.socket, { type: 'link-created', code, expiresAt });
      break;
    }

    case 'join-link': {
      joinLink(client, msg.code);
      break;
    }

    case 'approve-link': {
      approveLink(client, msg.requestId, msg.deviceSecret);
      break;
    }

    case 'decline-link': {
      const session = findOwnRequest(client, msg.requestId);
      if (!session) return;
      links.remove(session);
      notifyLinkEnded(session, 'declined', client.id);
      break;
    }

    case 'cancel-link': {
      dropLink(client, 'cancelled');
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
      if (msg.action === 'call-ring' || msg.action === 'call-join') {
        usageStats.recordCallStarted();
      }
      sendJson(target.socket, {
        type: 'call-control',
        fromId: client.id,
        action: msg.action,
        mode: msg.mode,
        reason: msg.reason,
      });
      break;
    }

    case 'metric': {
      if (msg.event === 'transfer-completed') {
        usageStats.recordTransferCompleted();
      }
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
      res.end(
        JSON.stringify({
          status: 'ok',
          clients: clients.size,
          devices: countLiveDevices(),
        }),
      );
      return;
    }
    void handle(req, res);
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
  });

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

    // A bad or oversized frame: `ws` is already closing this socket, and without a listener the
    // error would be an uncaughtException. Not logged, so a peer cannot write to the server log.
    socket.on('error', () => undefined);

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
      leaveCurrentKeyRoom(client, true);
      dropLink(client, 'left');
      clients.delete(id);
      notifyPeerLeftLan(id, group);
      usageStats.recordLiveCount(countLiveDevices());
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
    for (const failed of [failedLinkAttempts, failedKeyJoins]) {
      for (const [group, attempts] of failed.entries()) {
        if (recentAttempts(attempts).length === 0) failed.delete(group);
      }
    }
    for (const [code, room] of keyRooms.entries()) {
      if (room.expiresAt < now) {
        for (const memberId of room.memberIds) {
          const member = clients.get(memberId);
          if (member && member.keyRoom === code) {
            member.keyRoom = null;
            sendJson(member.socket, {
              type: 'key-error',
              message: 'Pairing key expired.',
              ended: true,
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
    links.clear();
    void usageStats.stop();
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
