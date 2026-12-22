import type { PeerDevice } from '@/types/signaling';

export const TRUSTED_STORAGE_KEY = 'localdrop_trusted_device_ids';
/** Matched by name, OS and kind, which anyone can copy. Deleted and never read. */
const LEGACY_STORAGE_KEY = 'localdrop_trusted_devices';

export function isTrustedPeer(
  peer: Pick<PeerDevice, 'deviceId'>,
  trustedIds: readonly string[],
): boolean {
  return peer.deviceId !== undefined && trustedIds.includes(peer.deviceId);
}

export function loadTrustedDeviceIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    const raw = window.localStorage.getItem(TRUSTED_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function saveTrustedDeviceIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TRUSTED_STORAGE_KEY, JSON.stringify(ids));
}
