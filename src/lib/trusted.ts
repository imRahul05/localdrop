import type { PeerDevice } from '@/types/signaling';

const TRUSTED_STORAGE_KEY = 'localdrop_trusted_devices';

export function buildTrustedKey(
  peer: Pick<PeerDevice, 'name' | 'os' | 'deviceKind'>,
): string {
  return `${peer.name.trim().toLowerCase()}|${peer.os.trim().toLowerCase()}|${peer.deviceKind}`;
}

export function loadTrustedKeys(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TRUSTED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed)
      ? parsed.filter((item) => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function saveTrustedKeys(keys: string[]): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TRUSTED_STORAGE_KEY, JSON.stringify(keys));
}
