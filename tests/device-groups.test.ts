import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EMPTY_ROSTER,
  groupPeers,
  isDeviceConnection,
  isKeyConnection,
  resolveSelection,
  updateRoster,
  type Roster,
} from '../src/lib/device-groups';
import type { PeerDevice } from '../src/types/signaling';

function peer(id: string, extra: Partial<PeerDevice> = {}): PeerDevice {
  return {
    id,
    name: id,
    deviceKind: 'desktop',
    os: 'macOS',
    browser: 'Chrome',
    scope: 'lan',
    ...extra,
  };
}

const a1 = peer('a1', { deviceId: 'A', activeSeq: 1 });
const a2 = peer('a2', { deviceId: 'A', activeSeq: 3 });
const b = peer('b', { deviceId: 'B', activeSeq: 2 });

function roster(...connections: PeerDevice[]): Roster {
  return updateRoster(EMPTY_ROSTER, connections);
}

function ids(value: Roster): string[] {
  return groupPeers(value).map((item) => item.id);
}

test('only a connection in the key room counts as a key peer', () => {
  const tabs: PeerDevice[] = [
    peer('a', { deviceId: 'd' }),
    peer('b', { deviceId: 'd', scope: 'key' }),
  ];
  assert.equal(isKeyConnection(tabs, 'b'), true);
  assert.equal(isKeyConnection(tabs, 'a'), false);
  assert.equal(isKeyConnection(tabs, 'gone'), false);
});

test('connections of one device make one entry', () => {
  assert.deepEqual(ids(roster(a1, b, a2)), ['a2', 'b']);
});

test('peers without a device id are never merged', () => {
  assert.deepEqual(ids(roster(peer('x'), peer('y'))), ['x', 'y']);
});

test('the key-scope connection wins over a more active LAN one', () => {
  const keyed = peer('a0', { deviceId: 'A', activeSeq: 0, scope: 'key' });
  assert.deepEqual(ids(roster(a2, keyed)), ['a0']);
  assert.deepEqual(ids(roster(keyed, a2)), ['a0']);
});

test('the highest activeSeq wins', () => {
  assert.deepEqual(ids(roster(a2, a1)), ['a2']);
  assert.deepEqual(ids(roster({ ...a1, activeSeq: 9 }, a2)), ['a1']);
});

test('a background (negative) connection ranks below the others', () => {
  const hidden = peer('h1', { deviceId: 'A', activeSeq: -1 });
  const later = peer('h2', { deviceId: 'A', activeSeq: -2 });
  assert.deepEqual(ids(roster(hidden, a1)), ['a1']);
  assert.deepEqual(ids(roster(later, hidden)), ['h1']);
  assert.deepEqual(ids(roster(later)), ['h2']);
  assert.deepEqual(resolveSelection(groupPeers(roster(later)), [], false), [
    'h2',
  ]);
});

test('a card keeps its place when its first tab leaves or the order changes', () => {
  let current = roster(a1, b, a2);
  current = updateRoster(current, [b, a2]);
  assert.deepEqual(ids(current), ['a2', 'b']);
  current = updateRoster(current, [a2, peer('c'), b]);
  assert.deepEqual(ids(current), ['a2', 'b', 'c']);
});

test('a device stays until its last tab leaves', () => {
  let current = roster(a1, a2, b);
  current = updateRoster(current, [a1, b]);
  assert.deepEqual(ids(current), ['a1', 'b']);
  current = updateRoster(current, [b]);
  assert.deepEqual(ids(current), ['b']);
});

test('any tab of a device counts as that device', () => {
  const connections = [a1, a2, b];
  assert.equal(isDeviceConnection(connections, a2, 'a1'), true);
  assert.equal(isDeviceConnection(connections, a2, 'b'), false);
});

test('the first device is the default only while nothing is chosen', () => {
  const devices = groupPeers(roster(a1, b));
  assert.deepEqual(resolveSelection(devices, [], false), ['a1']);
  assert.deepEqual(resolveSelection(devices, [], true), []);
  assert.deepEqual(resolveSelection([], [], false), []);
});

test('a selection follows the device to its current tab', () => {
  assert.deepEqual(
    resolveSelection(groupPeers(roster(b, a1, a2)), ['A'], false),
    ['a2'],
  );
  assert.deepEqual(resolveSelection(groupPeers(roster(b, a1)), ['A'], false), [
    'a1',
  ]);
});

test('a chosen device that left is never replaced by another', () => {
  const devices = groupPeers(roster(b));
  assert.deepEqual(resolveSelection(devices, ['A'], false), []);
  assert.deepEqual(resolveSelection(devices, ['A'], true), []);
  assert.deepEqual(resolveSelection(devices, ['A', 'B'], true), ['b']);
});
