import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseClientMessage } from '../src/lib/client-message';
import type { ClientMessage } from '../src/types/signaling';

/** Through JSON again, as the server relays it, so absent optional fields compare equal. */
function parse(input: unknown): unknown {
  const message = parseClientMessage(JSON.stringify(input));
  return message && JSON.parse(JSON.stringify(message));
}

const candidate = {
  candidate: 'candidate:1 1 udp 2113937151 192.168.1.2 50000 typ host',
  sdpMid: '0',
  sdpMLineIndex: 0,
  usernameFragment: 'abcd',
};

/** `[smallest valid, every field set]` for each message type; a new type must be added here. */
const SAMPLES: {
  [K in ClientMessage['type']]: [
    Extract<ClientMessage, { type: K }>,
    Extract<ClientMessage, { type: K }>,
  ];
} = {
  register: [
    { type: 'register', name: '', deviceKind: 'desktop', os: '', browser: '' },
    {
      type: 'register',
      clientId: 'tab',
      deviceSecret: 's'.repeat(43),
      background: false,
      linked: true,
      name: 'Amber Fox',
      deviceKind: 'tablet',
      os: 'iPadOS',
      browser: 'Safari',
      model: 'iPad',
    },
  ],
  rename: [{ type: 'rename' }, { type: 'rename', name: 'New', model: 'Mac' }],
  active: [{ type: 'active' }, { type: 'active' }],
  'create-link': [{ type: 'create-link' }, { type: 'create-link' }],
  'join-link': [
    { type: 'join-link', code: '' },
    { type: 'join-link', code: '123-456' },
  ],
  'approve-link': [
    { type: 'approve-link', requestId: '', deviceSecret: '' },
    { type: 'approve-link', requestId: 'r', deviceSecret: 's'.repeat(43) },
  ],
  'decline-link': [
    { type: 'decline-link', requestId: '' },
    { type: 'decline-link', requestId: 'r' },
  ],
  'cancel-link': [{ type: 'cancel-link' }, { type: 'cancel-link' }],
  'create-key': [{ type: 'create-key' }, { type: 'create-key' }],
  'join-key': [
    { type: 'join-key', key: '' },
    { type: 'join-key', key: '123-456' },
  ],
  'leave-key': [{ type: 'leave-key' }, { type: 'leave-key' }],
  signal: [
    { type: 'signal', targetId: 't', signalKind: 'offer' },
    {
      type: 'signal',
      targetId: 't',
      signalKind: 'ice',
      channel: 'call',
      sdp: 'v=0\r\n',
      candidate,
    },
  ],
  'call-control': [
    { type: 'call-control', targetId: 't', action: 'call-end' },
    {
      type: 'call-control',
      targetId: 't',
      action: 'call-decline',
      mode: 'audio',
      reason: 'busy',
    },
  ],
  metric: [
    { type: 'metric', event: 'transfer-completed' },
    { type: 'metric', event: 'transfer-completed' },
  ],
};

/** Each field is given every one of these whose type differs from its own. */
const WRONG: unknown[] = ['x', 7, true, ['x'], { a: 1 }];

for (const [type, [minimal, full]] of Object.entries(SAMPLES)) {
  test(`${type}: valid messages pass and unknown fields are dropped`, () => {
    assert.deepEqual(parse(minimal), minimal);
    assert.deepEqual(parse(full), full);
    assert.deepEqual(parse({ ...full, extra: 1, fromId: 'forged' }), full);
    const polluted = JSON.stringify(full).replace(
      '{',
      '{"__proto__":{"name":"x"},"constructor":1,"toString":2,',
    );
    const message = parseClientMessage(polluted);
    assert.deepEqual(message && JSON.parse(JSON.stringify(message)), full);
    assert.equal(Object.getPrototypeOf(message), Object.prototype);
  });

  test(`${type}: every field is checked`, () => {
    for (const [field, value] of Object.entries(full)) {
      if (field === 'type') continue;
      for (const wrong of WRONG) {
        if (typeof wrong === typeof value && typeof value !== 'object') continue;
        if (field === 'candidate' && typeof wrong === 'object') continue;
        assert.equal(
          parse({ ...full, [field]: wrong }),
          null,
          `${field}=${JSON.stringify(wrong)}`,
        );
      }
    }
  });

  test(`${type}: required fields must be present, optional ones may be null`, () => {
    for (const field of Object.keys(full)) {
      const isRequired = field in minimal;
      const without: Record<string, unknown> = { ...full };
      delete without[field];
      const nulled = parse({ ...full, [field]: null });
      if (isRequired) {
        assert.equal(parse(without), null, `without ${field}`);
        assert.equal(nulled, null, `${field}=null`);
      } else {
        assert.deepEqual(nulled, without, `${field}=null`);
      }
    }
  });
}

test('arrays and objects cannot pass as register strings', () => {
  assert.equal(
    parse({
      type: 'register',
      name: ['x'],
      deviceKind: { a: 1 },
      os: ['o'],
      browser: ['b'],
    }),
    null,
  );
});

test('unknown enum values are rejected', () => {
  const signal = SAMPLES.signal[1];
  const call = SAMPLES['call-control'][1];
  for (const input of [
    { ...SAMPLES.register[1], deviceKind: 'watch' },
    { ...SAMPLES.register[1], deviceKind: 'toString' },
    { ...signal, signalKind: 'pranswer' },
    { ...signal, channel: 'video' },
    { ...call, action: 'call-hijack' },
    { ...call, mode: 'screen' },
    { ...call, reason: '__proto__' },
  ]) {
    assert.equal(parse(input), null, JSON.stringify(input));
  }
});

test('ice candidates: null and missing fields, end of candidates', () => {
  const base = { type: 'signal', targetId: 't', signalKind: 'ice' } as const;
  const empty = {
    candidate: '',
    sdpMid: null,
    sdpMLineIndex: null,
    usernameFragment: null,
  };
  for (const sent of [empty, { candidate: '' }]) {
    assert.deepEqual(parse({ ...base, candidate: sent }), {
      ...base,
      candidate: empty,
    });
  }
  assert.deepEqual(
    parse({ ...base, candidate: { ...candidate, extra: 1 } }),
    { ...base, candidate },
  );
  for (const bad of [
    'candidate:1',
    ['x'],
    {},
    { ...candidate, candidate: null },
    { ...candidate, sdpMid: 0 },
    { ...candidate, sdpMLineIndex: '0' },
    { ...candidate, sdpMLineIndex: -1 },
    { ...candidate, sdpMLineIndex: 0.5 },
    { ...candidate, usernameFragment: {} },
  ]) {
    assert.equal(parse({ ...base, candidate: bad }), null, JSON.stringify(bad));
  }
  assert.equal(
    parseClientMessage(
      '{"type":"signal","targetId":"t","signalKind":"ice","candidate":{"candidate":"","sdpMLineIndex":1e999}}',
    ),
    null,
  );
});

test('input that is not a known message object is ignored', () => {
  for (const raw of [
    '',
    'not json',
    '{"type":"active"',
    'null',
    '7',
    '"active"',
    '[]',
    '[{"type":"active"}]',
    '{}',
    '{"type":7}',
    '{"type":["active"]}',
    '{"type":"unknown"}',
    '{"type":"__proto__"}',
    '{"type":"constructor"}',
    '{"type":"toString"}',
    '{"__proto__":{"type":"active"}}',
  ]) {
    assert.equal(parseClientMessage(raw), null, raw);
  }
});
