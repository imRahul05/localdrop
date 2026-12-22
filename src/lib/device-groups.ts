/**
 * One card per device. A device can hold several connections (one per tab); the connection id
 * stays the address for signaling, transfers and calls, and `deviceId` only groups them.
 */

import type { PeerDevice } from '@/types/signaling';

export interface Roster {
  /** Every visible connection, as the server reports them. */
  connections: PeerDevice[];
  /** Group keys in the order their device was first seen. */
  order: string[];
}

export const EMPTY_ROSTER: Roster = { connections: [], order: [] };

export function getGroupKey(peer: Pick<PeerDevice, 'id' | 'deviceId'>): string {
  return peer.deviceId ?? peer.id;
}

export function updateRoster(
  previous: Roster,
  connections: PeerDevice[],
): Roster {
  const present = new Set(connections.map(getGroupKey));
  const kept = previous.order.filter((key) => present.has(key));
  return { connections, order: Array.from(new Set([...kept, ...present])) };
}

/** The tab holding the pairing key wins (it can decrypt), then the most recently used one. */
function isBetter(candidate: PeerDevice, current: PeerDevice): boolean {
  if (candidate.scope !== current.scope) return candidate.scope === 'key';
  return (candidate.activeSeq ?? 0) > (current.activeSeq ?? 0);
}

/** One representative connection per device, in roster order. */
export function groupPeers({ connections, order }: Roster): PeerDevice[] {
  const best = new Map<string, PeerDevice>();
  for (const peer of connections) {
    const key = getGroupKey(peer);
    const current = best.get(key);
    if (!current || isBetter(peer, current)) best.set(key, peer);
  }
  return order.flatMap((key) => best.get(key) ?? []);
}

/** True when this connection is in our pairing key room, whatever its device's other tabs are. */
export function isKeyConnection(
  connections: PeerDevice[],
  connectionId: string,
): boolean {
  return connections.some(
    (peer) => peer.id === connectionId && peer.scope === 'key',
  );
}

/** True when the connection `connectionId` belongs to the same device as `device`. */
export function isDeviceConnection(
  connections: PeerDevice[],
  device: PeerDevice,
  connectionId: string,
): boolean {
  const key = getGroupKey(device);
  return (
    device.id === connectionId ||
    connections.some(
      (peer) => peer.id === connectionId && getGroupKey(peer) === key,
    )
  );
}

/**
 * Connection ids to send to, from a selection stored as group keys. The first device is the
 * default only while nothing was chosen: a chosen device that left is never replaced.
 */
export function resolveSelection(
  devices: PeerDevice[],
  selectedKeys: string[],
  isMultiSelect: boolean,
): string[] {
  if (selectedKeys.length === 0) {
    return !isMultiSelect && devices.length > 0 ? [devices[0].id] : [];
  }
  return selectedKeys.flatMap(
    (key) => devices.find((peer) => getGroupKey(peer) === key)?.id ?? [],
  );
}
