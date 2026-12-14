import type { DeviceKind } from '@/types/signaling';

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

const STORAGE_KEY = 'localdrop_device_name';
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
  const savedName = window.localStorage.getItem(STORAGE_KEY);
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
    window.localStorage.setItem(STORAGE_KEY, trimmed);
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
