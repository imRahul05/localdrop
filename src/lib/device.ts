import { DEVICE_SECRET_PATTERN, type DeviceKind } from '@/types/signaling';

export interface LocalDeviceProfile {
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
  model?: string;
}

export interface DeviceAccentPalette {
  ring: string;
  text: string;
  dot: string;
  softBg: string;
}

interface NavigatorUADataHighEntropy {
  model?: string;
}

interface NavigatorUAData {
  getHighEntropyValues?: (
    hints: string[],
  ) => Promise<NavigatorUADataHighEntropy>;
}

interface NavigatorWithUAData extends Navigator {
  userAgentData?: NavigatorUAData;
}

export const DEVICE_NAME_STORAGE_KEY = 'localdrop_device_name';
export const DEVICE_SECRET_KEY = 'localdrop_device_secret';
export const DEVICE_LINKED_KEY = 'localdrop_device_linked';
/** The name saved before linking, '' if there was none. Restored on unlink. */
const NAME_BEFORE_LINK_KEY = 'localdrop_device_name_before_link';
const STORAGE_PROBE_KEY = 'localdrop_storage_probe';
const CODENAME_KEY = 'localdrop_device_codename';

const ADJECTIVES = [
  'Amber',
  'Azure',
  'Cobalt',
  'Coral',
  'Crimson',
  'Emerald',
  'Golden',
  'Indigo',
  'Jade',
  'Mint',
  'Nova',
  'Silver',
  'Solar',
  'Teal',
] as const;

const ANIMALS = [
  'Badger',
  'Crane',
  'Dolphin',
  'Falcon',
  'Finch',
  'Fox',
  'Hawk',
  'Koala',
  'Lynx',
  'Otter',
  'Owl',
  'Panda',
  'Tiger',
  'Wren',
] as const;

const ACCENT_PALETTES: readonly DeviceAccentPalette[] = [
  {
    ring: 'border-sky-500/60',
    text: 'text-sky-400',
    dot: 'bg-sky-400',
    softBg: 'bg-sky-500/12',
  },
  {
    ring: 'border-emerald-500/60',
    text: 'text-emerald-400',
    dot: 'bg-emerald-400',
    softBg: 'bg-emerald-500/12',
  },
  {
    ring: 'border-violet-500/60',
    text: 'text-violet-400',
    dot: 'bg-violet-400',
    softBg: 'bg-violet-500/12',
  },
  {
    ring: 'border-amber-500/60',
    text: 'text-amber-400',
    dot: 'bg-amber-400',
    softBg: 'bg-amber-500/12',
  },
  {
    ring: 'border-rose-500/60',
    text: 'text-rose-400',
    dot: 'bg-rose-400',
    softBg: 'bg-rose-500/12',
  },
  {
    ring: 'border-cyan-500/60',
    text: 'text-cyan-400',
    dot: 'bg-cyan-400',
    softBg: 'bg-cyan-500/12',
  },
  {
    ring: 'border-indigo-500/60',
    text: 'text-indigo-400',
    dot: 'bg-indigo-400',
    softBg: 'bg-indigo-500/12',
  },
  {
    ring: 'border-teal-500/60',
    text: 'text-teal-400',
    dot: 'bg-teal-400',
    softBg: 'bg-teal-500/12',
  },
] as const;

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function getDeviceAccent(seed: string): DeviceAccentPalette {
  const index = hashString(seed || 'localdrop') % ACCENT_PALETTES.length;
  return ACCENT_PALETTES[index];
}

function getOrCreateCodename(): string {
  try {
    const existing = window.localStorage.getItem(CODENAME_KEY);
    if (existing && existing.trim().length > 0) {
      return existing.trim();
    }
    const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
    const animal = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
    const generated = `${adj} ${animal}`;
    window.localStorage.setItem(CODENAME_KEY, generated);
    return generated;
  } catch {
    return 'Swift Fox';
  }
}

let memorySecret: string | null = null;

/** Not randomUUID or subtle: both are missing on plain http LAN addresses. */
function generateDeviceSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** The secret shared by every tab of this browser. Never log it, show it or put it in a URL. */
export function getOrCreateDeviceSecret(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_SECRET_KEY);
    if (existing && DEVICE_SECRET_PATTERN.test(existing)) return existing;
    window.localStorage.setItem(DEVICE_SECRET_KEY, generateDeviceSecret());
    // Read back: another tab may have written at the same moment.
    const stored = window.localStorage.getItem(DEVICE_SECRET_KEY);
    if (stored && DEVICE_SECRET_PATTERN.test(stored)) return stored;
  } catch {
    // Storage is blocked: keep one secret for as long as this page lives.
  }
  memorySecret ??= generateDeviceSecret();
  return memorySecret;
}

/** Writes and reads back, so blocked or full storage is never mistaken for success. */
function store(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return window.localStorage.getItem(key) === value;
  } catch {
    return false;
  }
}

export function canStoreIdentity(): boolean {
  const ok = store(STORAGE_PROBE_KEY, '1');
  if (ok) window.localStorage.removeItem(STORAGE_PROBE_KEY);
  return ok;
}

export function isDeviceLinked(): boolean {
  try {
    return window.localStorage.getItem(DEVICE_LINKED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markDeviceLinked(): boolean {
  return store(DEVICE_LINKED_KEY, '1');
}

/**
 * Takes on another browser's identity. The name is written first, so tabs reacting to the new
 * secret already see it. False if the secret is malformed or could not be saved.
 */
export function adoptDeviceIdentity(secret: string, name: string): boolean {
  if (!DEVICE_SECRET_PATTERN.test(secret)) return false;
  rememberOwnName();
  saveNameIfPossible(name);
  return store(DEVICE_SECRET_KEY, secret) && markDeviceLinked();
}

/** Only the first link counts: a later one would remember the previous host's name. */
function rememberOwnName(): void {
  try {
    if (window.localStorage.getItem(NAME_BEFORE_LINK_KEY) !== null) return;
    const saved = window.localStorage.getItem(DEVICE_NAME_STORAGE_KEY);
    store(NAME_BEFORE_LINK_KEY, saved ?? '');
  } catch {
    // Saving the secret reports blocked storage.
  }
}

/** Nothing was remembered by a browser that only ever hosted, so it keeps its name. */
function restoreOwnName(): void {
  const previous = window.localStorage.getItem(NAME_BEFORE_LINK_KEY);
  if (previous === null) return;
  if (previous) saveNameIfPossible(previous);
  else window.localStorage.removeItem(DEVICE_NAME_STORAGE_KEY);
  window.localStorage.removeItem(NAME_BEFORE_LINK_KEY);
}

/**
 * Unlink: a fresh secret makes this browser its own device again. The name is restored first,
 * so tabs reacting to the new secret already see it.
 */
export function resetDeviceIdentity(): boolean {
  if (!canStoreIdentity()) return false;
  restoreOwnName();
  if (!store(DEVICE_SECRET_KEY, generateDeviceSecret())) return false;
  window.localStorage.removeItem(DEVICE_LINKED_KEY);
  return true;
}

function saveNameIfPossible(name: string): void {
  try {
    saveDeviceName(name);
  } catch {
    // The name is cosmetic; saving the secret reports blocked storage.
  }
}

export function detectDeviceProfile(): LocalDeviceProfile {
  if (typeof window === 'undefined') {
    return {
      name: 'My Device',
      deviceKind: 'desktop',
      os: 'Unknown',
      browser: 'Browser',
    };
  }

  const ua = navigator.userAgent;
  const os = detectOs(ua);
  const browser = detectBrowser(ua);
  const deviceKind = detectDeviceKind(ua);
  const savedName = window.localStorage.getItem(DEVICE_NAME_STORAGE_KEY);
  const codename = getOrCreateCodename();

  return {
    name: savedName && savedName.trim().length > 0 ? savedName.trim() : codename,
    deviceKind,
    os,
    browser,
  };
}

export async function detectDeviceModelHint(): Promise<string> {
  if (typeof navigator === 'undefined') return '';
  const nav = navigator as NavigatorWithUAData;
  if (typeof nav.userAgentData?.getHighEntropyValues === 'function') {
    try {
      const info = await nav.userAgentData.getHighEntropyValues(['model']);
      const model = info.model?.trim() ?? '';
      if (model.length > 0) {
        return model.slice(0, 32);
      }
    } catch {
      // Browser denied high-entropy hints; fall through cleanly.
    }
  }
  return '';
}

export function saveDeviceName(name: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = name.trim().slice(0, 40);
  if (trimmed) {
    window.localStorage.setItem(DEVICE_NAME_STORAGE_KEY, trimmed);
  }
}

function detectOs(ua: string): string {
  if (/iPhone|iPod/i.test(ua)) return 'iOS';
  if (
    /iPad/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  ) {
    return 'iPadOS';
  }
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac OS X/i.test(ua)) return 'macOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Unknown';
}

function detectBrowser(ua: string): string {
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Safari';
  return 'Browser';
}

function detectDeviceKind(ua: string): DeviceKind {
  if (
    /iPad/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  ) {
    return 'tablet';
  }
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) {
    return 'tablet';
  }
  if (/iPhone|iPod|Android.*Mobile|Mobile/i.test(ua)) {
    return 'mobile';
  }
  return 'desktop';
}
