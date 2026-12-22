/**
 * Validates what a browser sends over `/ws`. Peers are untrusted and much of this is relayed to
 * other browsers, so nothing reaches the server unless every field has the right type.
 *
 * One rule for every optional field: missing or `null` means absent, and any other wrong value
 * rejects the whole message. Unknown fields are dropped. Imports are relative because `server.ts`
 * loads this without the `@/` alias.
 */
import type {
  CallControlAction,
  CallDeclineReason,
  CallMediaMode,
  ClientMessage,
  DeviceKind,
  IceCandidatePayload,
  SignalChannel,
  SignalKind,
  UsageMetricEvent,
} from '../types/signaling';

type Fields = Record<string, unknown>;
type Guard<T> = (value: unknown) => value is T;
/** Every key of `T`, optional ones included, so a new field cannot be forgotten here. */
type EveryField<T> = { [K in keyof Required<T>]: T[K] };
type Parsers = {
  [K in ClientMessage['type']]: (
    fields: Fields,
  ) => EveryField<Extract<ClientMessage, { type: K }>> | null;
};

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isBoolean = (value: unknown): value is boolean =>
  typeof value === 'boolean';
/** `sdpMLineIndex`; JSON can carry `1e999`, which would be relayed as `null`. */
const isIndex = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

/** A `Record` of the union, so a new member fails typecheck until it is listed. */
function oneOf<T extends string>(members: Record<T, true>): Guard<T> {
  return (value): value is T =>
    typeof value === 'string' && Object.hasOwn(members, value);
}

const optional =
  <T>(guard: Guard<T>): Guard<T | null | undefined> =>
  (value): value is T | null | undefined =>
    value === undefined || value === null || guard(value);

const isDeviceKind = oneOf<DeviceKind>({
  desktop: true,
  mobile: true,
  tablet: true,
});
const isSignalKind = oneOf<SignalKind>({
  offer: true,
  answer: true,
  ice: true,
});
const isSignalChannel = oneOf<SignalChannel>({ data: true, call: true });
const isCallAction = oneOf<CallControlAction>({
  'call-ring': true,
  'call-accept': true,
  'call-join': true,
  'call-decline': true,
  'call-end': true,
});
const isCallMode = oneOf<CallMediaMode>({ video: true, audio: true });
const isDeclineReason = oneOf<CallDeclineReason>({
  declined: true,
  busy: true,
  full: true,
});
const isMetricEvent = oneOf<UsageMetricEvent>({
  'transfer-completed': true,
});

function parseCandidate(value: unknown): IceCandidatePayload | null {
  if (!isObject(value)) return null;
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = value;
  // An empty `candidate` is legitimate: it marks the end of candidates.
  if (
    !isString(candidate) ||
    !optional(isString)(sdpMid) ||
    !optional(isIndex)(sdpMLineIndex) ||
    !optional(isString)(usernameFragment)
  ) {
    return null;
  }
  return {
    candidate,
    sdpMid: sdpMid ?? null,
    sdpMLineIndex: sdpMLineIndex ?? null,
    usernameFragment: usernameFragment ?? null,
  };
}

const PARSERS: Parsers = {
  register: (fields) => {
    const { clientId, deviceSecret, background, linked } = fields;
    const { name, deviceKind, os, browser, model } = fields;
    if (
      !optional(isString)(clientId) ||
      !optional(isString)(deviceSecret) ||
      !optional(isBoolean)(background) ||
      !optional(isBoolean)(linked) ||
      !isString(name) ||
      !isDeviceKind(deviceKind) ||
      !isString(os) ||
      !isString(browser) ||
      !optional(isString)(model)
    ) {
      return null;
    }
    return {
      type: 'register',
      clientId: clientId ?? undefined,
      deviceSecret: deviceSecret ?? undefined,
      background: background ?? undefined,
      linked: linked ?? undefined,
      name,
      deviceKind,
      os,
      browser,
      model: model ?? undefined,
    };
  },
  rename: ({ name, model }) => {
    if (!optional(isString)(name) || !optional(isString)(model)) return null;
    return { type: 'rename', name: name ?? undefined, model: model ?? undefined };
  },
  active: () => ({ type: 'active' }),
  'create-link': () => ({ type: 'create-link' }),
  'join-link': ({ code }) =>
    isString(code) ? { type: 'join-link', code } : null,
  'approve-link': ({ requestId, deviceSecret }) =>
    isString(requestId) && isString(deviceSecret)
      ? { type: 'approve-link', requestId, deviceSecret }
      : null,
  'decline-link': ({ requestId }) =>
    isString(requestId) ? { type: 'decline-link', requestId } : null,
  'cancel-link': () => ({ type: 'cancel-link' }),
  'create-key': () => ({ type: 'create-key' }),
  'join-key': ({ key }) => (isString(key) ? { type: 'join-key', key } : null),
  'leave-key': () => ({ type: 'leave-key' }),
  signal: (fields) => {
    const { targetId, signalKind, channel, sdp, candidate } = fields;
    if (
      !isString(targetId) ||
      !isSignalKind(signalKind) ||
      !optional(isSignalChannel)(channel) ||
      !optional(isString)(sdp)
    ) {
      return null;
    }
    const ice =
      candidate === undefined || candidate === null
        ? undefined
        : parseCandidate(candidate);
    if (ice === null) return null;
    return {
      type: 'signal',
      targetId,
      signalKind,
      channel: channel ?? undefined,
      sdp: sdp ?? undefined,
      candidate: ice,
    };
  },
  'call-control': ({ targetId, action, mode, reason }) => {
    if (
      !isString(targetId) ||
      !isCallAction(action) ||
      !optional(isCallMode)(mode) ||
      !optional(isDeclineReason)(reason)
    ) {
      return null;
    }
    return {
      type: 'call-control',
      targetId,
      action,
      mode: mode ?? undefined,
      reason: reason ?? undefined,
    };
  },
  metric: ({ event }) =>
    isMetricEvent(event) ? { type: 'metric', event } : null,
};

const isMessageType = (value: unknown): value is ClientMessage['type'] =>
  typeof value === 'string' && Object.hasOwn(PARSERS, value);

/** A new object holding only known fields, or null when the message must be ignored. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(parsed) || !isMessageType(parsed.type)) return null;
  return PARSERS[parsed.type](parsed);
}
