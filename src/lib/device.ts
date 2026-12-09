import type { DeviceKind } from '@/types/signaling';

export interface LocalDeviceProfile {
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
}

const STORAGE_KEY = 'localdrop_device_name';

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
  const defaultName = buildDefaultName(os, deviceKind);

  return {
    name: savedName && savedName.trim().length > 0 ? savedName.trim() : defaultName,
    deviceKind,
    os,
    browser,
  };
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
  if (/iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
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
  if (/iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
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

function buildDefaultName(os: string, kind: DeviceKind): string {
  if (os === 'iOS') return 'iPhone';
  if (os === 'iPadOS') return 'iPad';
  if (os === 'Android') return kind === 'tablet' ? 'Android Tablet' : 'Android Phone';
  if (os === 'macOS') return 'MacBook';
  if (os === 'Windows') return 'Windows PC';
  if (os === 'Linux') return 'Linux PC';
  return 'My Device';
}
