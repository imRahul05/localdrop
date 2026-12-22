import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getOrCreateDeviceSecret } from '../src/lib/device';
import { DEVICE_SECRET_PATTERN } from '../src/types/signaling';

const store = new Map<string, string>();
let isBlocked = false;

function guard(): void {
  if (isBlocked) throw new Error('storage blocked');
}

Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => (guard(), store.get(key) ?? null),
      setItem: (key: string, value: string) => (guard(), store.set(key, value)),
    },
  },
});

test('the secret is generated once and reused', () => {
  const secret = getOrCreateDeviceSecret();
  assert.match(secret, DEVICE_SECRET_PATTERN);
  assert.equal(getOrCreateDeviceSecret(), secret);
  assert.equal(store.get('localdrop_device_secret'), secret);
});

test('a malformed stored value is replaced', () => {
  store.set('localdrop_device_secret', 'not-a-secret');
  const secret = getOrCreateDeviceSecret();
  assert.match(secret, DEVICE_SECRET_PATTERN);
  assert.equal(store.get('localdrop_device_secret'), secret);
});

test('blocked storage keeps one secret for the page', () => {
  isBlocked = true;
  const secret = getOrCreateDeviceSecret();
  assert.match(secret, DEVICE_SECRET_PATTERN);
  assert.equal(getOrCreateDeviceSecret(), secret);
});
