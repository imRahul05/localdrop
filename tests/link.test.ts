import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { beforeEach, test } from 'node:test';
import {
  adoptDeviceIdentity,
  DEVICE_LINKED_KEY,
  DEVICE_NAME_STORAGE_KEY,
  DEVICE_SECRET_KEY,
  getOrCreateDeviceSecret,
  markDeviceLinked,
  resetDeviceIdentity,
} from '../src/lib/device';
import { buildLinkUrl, normalizeCode, parseLinkHash } from '../src/lib/link-code';
import {
  createLinkController,
  type LinkHostEvent,
  type LinkSnapshot,
} from '../src/lib/link-controller';
import { createLinkRegistry, type LinkSession } from '../src/lib/link-registry';
import type { ClientMessage } from '../src/types/signaling';

const values = new Map<string, string>();
let isStorageBlocked = false;
const localStorage = {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (isStorageBlocked) throw new Error('blocked');
    values.set(key, value);
  },
  removeItem: (key: string) => void values.delete(key),
};
Object.defineProperty(globalThis, 'window', { value: { localStorage } });

beforeEach(() => {
  values.clear();
  isStorageBlocked = false;
});

test('codes are normalised and anything else is rejected', () => {
  assert.equal(normalizeCode('123456'), '123-456');
  assert.equal(normalizeCode(' 123-456 '), '123-456');
  assert.equal(normalizeCode('12345'), '');
  assert.equal(normalizeCode('1234567'), '');
  assert.equal(normalizeCode(123456), '');
});

test('the invite keeps the code in the fragment', () => {
  const url = new URL(buildLinkUrl('https://drop.example', '123-456'));
  assert.equal(url.search, '');
  assert.equal(parseLinkHash(url.hash), '123-456');
  assert.equal(parseLinkHash('#link=nope'), '');
  assert.equal(parseLinkHash('#other'), null);
  assert.equal(parseLinkHash(''), null);
});

test('a code expires on its timer, and is unusable even if the timer is late', () => {
  let time = 1000;
  let fire: () => void = () => undefined;
  const expired: LinkSession[] = [];
  const registry = createLinkRegistry({
    ttlMs: 500,
    generateCode: () => '111-222',
    onExpire: (session) => expired.push(session),
    now: () => time,
    schedule: (run) => {
      fire = run;
      return () => undefined;
    },
  });

  const first = registry.create('host');
  time += 499;
  assert.equal(registry.get('111-222'), first);
  time += 1;
  assert.equal(registry.get('111-222'), null);
  assert.deepEqual(expired, [first]);
  fire(); // the late timer must not report it twice
  assert.equal(expired.length, 1);

  const second = registry.create('host');
  fire();
  assert.deepEqual(expired, [first, second]);
  assert.equal(registry.findByMember('host'), null);
});

function controller() {
  const sent: ClientMessage[] = [];
  const events: LinkHostEvent[] = [];
  const state: { snapshot?: LinkSnapshot; identityChanges: number } = {
    identityChanges: 0,
  };
  const link = createLinkController({
    send: (message) => {
      sent.push(message);
      return true;
    },
    emit: (event) => events.push(event),
    onChange: (snapshot) => (state.snapshot = snapshot),
    onIdentityChange: () => (state.identityChanges += 1),
  });
  return { link, sent, events, state };
}

const otherSecret = () => randomBytes(32).toString('base64url');

test('an invite only asks; a secret is taken on only after the user confirms', () => {
  const own = getOrCreateDeviceSecret();
  const { link, sent, state } = controller();
  const approved = {
    type: 'link-approved' as const,
    deviceSecret: otherSecret(),
    name: 'Host Name',
  };

  link.askToJoin('123456');
  assert.equal(state.snapshot?.view.step, 'confirm');
  assert.deepEqual(sent, []);
  link.handleMessage(approved);
  assert.equal(values.get(DEVICE_SECRET_KEY), own);

  link.confirmJoin();
  assert.deepEqual(sent, [{ type: 'join-link', code: '123-456' }]);
  link.handleMessage(approved);
  assert.equal(values.get(DEVICE_SECRET_KEY), approved.deviceSecret);
  assert.equal(values.get(DEVICE_LINKED_KEY), '1');
  assert.equal(state.snapshot?.linked, true);
  assert.equal(state.identityChanges, 1);
});

test('nothing is taken on after a cancel, or when the secret is malformed', () => {
  const own = getOrCreateDeviceSecret();
  const { link, state } = controller();
  const approved = {
    type: 'link-approved' as const,
    deviceSecret: otherSecret(),
    name: 'Host Name',
  };
  link.askToJoin('123456');
  link.confirmJoin();
  link.cancel();
  link.handleMessage(approved);
  assert.equal(values.get(DEVICE_SECRET_KEY), own);

  link.askToJoin('123456');
  link.confirmJoin();
  link.handleMessage({ ...approved, deviceSecret: 'short' });
  assert.equal(values.get(DEVICE_SECRET_KEY), own);
  assert.equal(values.get(DEVICE_LINKED_KEY), undefined);
  assert.ok(state.snapshot?.error);
});

test('blocked storage is reported and nothing is sent', () => {
  isStorageBlocked = true;
  const { link, sent, state } = controller();
  link.createLink();
  link.askToJoin('123456');
  link.confirmJoin();
  assert.deepEqual(sent, []);
  assert.match(state.snapshot?.error ?? '', /storage/);
});

const savedName = () => values.get(DEVICE_NAME_STORAGE_KEY);

test('unlink gives a joiner its own name back and forgets it', () => {
  values.set(DEVICE_NAME_STORAGE_KEY, 'Mine');
  adoptDeviceIdentity(otherSecret(), 'Host');
  assert.equal(savedName(), 'Host');
  resetDeviceIdentity();
  assert.equal(savedName(), 'Mine');

  // Nothing stale is left to restore over a later rename.
  values.set(DEVICE_NAME_STORAGE_KEY, 'Renamed');
  markDeviceLinked();
  resetDeviceIdentity();
  assert.equal(savedName(), 'Renamed');
});

test('a joiner that had no saved name goes back to having none', () => {
  adoptDeviceIdentity(otherSecret(), 'Host');
  resetDeviceIdentity();
  assert.equal(savedName(), undefined);
});

test('linking twice still restores the name from before the first link', () => {
  for (const own of ['Mine', undefined]) {
    values.clear();
    if (own) values.set(DEVICE_NAME_STORAGE_KEY, own);
    adoptDeviceIdentity(otherSecret(), 'First Host');
    adoptDeviceIdentity(otherSecret(), 'Second Host');
    resetDeviceIdentity();
    assert.equal(savedName(), own);
  }
});

test('a browser that only hosted keeps its name', () => {
  values.set(DEVICE_NAME_STORAGE_KEY, 'Host');
  markDeviceLinked();
  resetDeviceIdentity();
  assert.equal(savedName(), 'Host');
});

test('unlink makes a new secret, and host events never carry one', () => {
  const own = getOrCreateDeviceSecret();
  const { link, sent, events, state } = controller();
  link.createLink();
  link.handleMessage({ type: 'link-created', code: '123-456', expiresAt: 1 });
  link.handleMessage({
    type: 'link-request',
    requestId: 'r1',
    name: 'Other',
    os: 'macOS',
    browser: 'Safari',
    check: 47,
  });
  link.approve('r1');
  link.approve('r1');
  assert.equal(sent.filter((m) => m.type === 'approve-link').length, 1);
  link.handleMessage({ type: 'link-done', name: 'Other', browser: 'Safari' });
  assert.equal(values.get(DEVICE_LINKED_KEY), '1');

  assert.equal(link.unlink(), true);
  assert.notEqual(values.get(DEVICE_SECRET_KEY), own);
  assert.equal(values.get(DEVICE_LINKED_KEY), undefined);
  assert.equal(state.identityChanges, 1);
  assert.ok(!JSON.stringify(events).includes(own));
});
