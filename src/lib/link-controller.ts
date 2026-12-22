/** The page's side of linking browsers: what the panel shows and what it sends. */

import {
  adoptDeviceIdentity,
  canStoreIdentity,
  getOrCreateDeviceSecret,
  isDeviceLinked,
  markDeviceLinked,
  resetDeviceIdentity,
} from '@/lib/device';
import { normalizeCode } from '@/lib/link-code';
import type {
  ClientMessage,
  LinkEndReason,
  LinkServerMessage,
} from '@/types/signaling';

export type LinkView =
  | { step: 'idle' }
  | { step: 'code'; code: string; expiresAt: number }
  | {
      step: 'request';
      requestId: string;
      name: string;
      os: string;
      browser: string;
      check: number;
    }
  /** Joiner: nothing is sent until the user confirms. */
  | { step: 'confirm'; code: string }
  | { step: 'joining' }
  | { step: 'pending'; check: number; name: string; browser: string }
  | { step: 'success'; role: 'host'; browser: string }
  | { step: 'success'; role: 'joiner'; name: string };

export interface LinkSnapshot {
  view: LinkView;
  linked: boolean;
  error: string | null;
}

export const INITIAL_LINK_SNAPSHOT: LinkSnapshot = {
  view: { step: 'idle' },
  linked: false,
  error: null,
};

interface LinkControllerDeps {
  /** False when the socket is not open and nothing was sent. */
  send: (message: ClientMessage) => boolean;
  onChange: (snapshot: LinkSnapshot) => void;
  /** Host events for Vela. Never carries the secret. */
  emit: (event: LinkHostEvent) => void;
  /** The stored secret changed: register again once nothing would be interrupted. */
  onIdentityChange: () => void;
}

export type LinkHostEvent =
  | Extract<
      LinkServerMessage,
      { type: 'link-created' | 'link-request' | 'link-done' | 'link-error' }
    >
  | { type: 'link-ended'; reason: LinkEndReason };

const NEEDS_STORAGE = 'Linking needs browser storage, which is blocked here.';
const NOT_CONNECTED = 'Not connected. Try again in a moment.';

const ENDED_MESSAGES: Record<LinkEndReason, string> = {
  declined: 'The other browser declined.',
  cancelled: 'Linking was cancelled.',
  expired: 'The link code expired.',
  left: 'The other browser closed or lost its connection.',
};

export function createLinkController(deps: LinkControllerDeps) {
  let snapshot: LinkSnapshot = { ...INITIAL_LINK_SNAPSHOT };
  /** True only between the user confirming on this page and the server's answer. */
  let isJoinConfirmed = false;
  /** A double tap on Approve must not turn the success into an error. */
  let approvedRequestId = '';

  function show(view: LinkView, error: string | null = null): void {
    snapshot = { view, linked: isDeviceLinked(), error };
    deps.onChange(snapshot);
  }

  function fail(message: string): void {
    isJoinConfirmed = false;
    show({ step: 'idle' }, message);
    deps.emit({ type: 'link-error', message });
  }

  /** The server holds something for this connection that a disconnect would end. */
  function isLive(): boolean {
    const { step } = snapshot.view;
    return (
      step === 'code' ||
      step === 'request' ||
      step === 'joining' ||
      step === 'pending'
    );
  }

  function createLink(): void {
    if (!canStoreIdentity()) return fail(NEEDS_STORAGE);
    if (!deps.send({ type: 'create-link' })) fail(NOT_CONNECTED);
  }

  function askToJoin(rawCode: string): void {
    // A second invite must not replace an exchange already under way.
    if (snapshot.view.step !== 'code' && isLive()) return;
    const code = normalizeCode(rawCode);
    if (!code) return show({ step: 'idle' }, 'Enter a valid 6-digit link code.');
    // This browser's own code is given up in favour of joining the other one.
    if (snapshot.view.step === 'code') deps.send({ type: 'cancel-link' });
    show({ step: 'confirm', code });
  }

  function confirmJoin(): void {
    const { view } = snapshot;
    if (view.step !== 'confirm') return;
    if (!canStoreIdentity()) return fail(NEEDS_STORAGE);
    if (!deps.send({ type: 'join-link', code: view.code })) {
      return fail(NOT_CONNECTED);
    }
    isJoinConfirmed = true;
    show({ step: 'joining' });
  }

  function approve(requestId: string): void {
    if (requestId === approvedRequestId) return;
    approvedRequestId = requestId;
    const sent = deps.send({
      type: 'approve-link',
      requestId,
      deviceSecret: getOrCreateDeviceSecret(),
    });
    if (!sent) fail(NOT_CONNECTED);
  }

  function decline(requestId: string): void {
    deps.send({ type: 'decline-link', requestId });
    show({ step: 'idle' });
  }

  /** Also dismisses a confirm, success or error state. */
  function cancel(): void {
    if (isLive()) deps.send({ type: 'cancel-link' });
    isJoinConfirmed = false;
    show({ step: 'idle' });
  }

  function unlink(): boolean {
    if (!resetDeviceIdentity()) {
      fail(NEEDS_STORAGE);
      return false;
    }
    cancel();
    deps.onIdentityChange();
    return true;
  }

  /** The connection closed or is being replaced, which ends any link on the server. */
  function handleDisconnect(): void {
    if (!isLive()) return;
    isJoinConfirmed = false;
    show({ step: 'idle' }, 'Connection lost. Start linking again.');
    deps.emit({ type: 'link-ended', reason: 'cancelled' });
  }

  function handleMessage(msg: LinkServerMessage): void {
    switch (msg.type) {
      case 'link-created':
        show({ step: 'code', code: msg.code, expiresAt: msg.expiresAt });
        deps.emit(msg);
        break;
      case 'link-request':
        show({
          step: 'request',
          requestId: msg.requestId,
          name: msg.name,
          os: msg.os,
          browser: msg.browser,
          check: msg.check,
        });
        deps.emit(msg);
        break;
      case 'link-pending':
        if (!isJoinConfirmed) return;
        show({
          step: 'pending',
          check: msg.check,
          name: msg.name,
          browser: msg.browser,
        });
        break;
      case 'link-approved':
        // Never take on an identity the user did not ask for on this page.
        if (!isJoinConfirmed) return;
        isJoinConfirmed = false;
        if (!adoptDeviceIdentity(msg.deviceSecret, msg.name)) {
          return fail(NEEDS_STORAGE);
        }
        show({ step: 'success', role: 'joiner', name: msg.name });
        deps.onIdentityChange();
        break;
      case 'link-done':
        if (!markDeviceLinked()) return fail(NEEDS_STORAGE);
        show({ step: 'success', role: 'host', browser: msg.browser });
        deps.emit(msg);
        break;
      case 'link-ended':
        isJoinConfirmed = false;
        show({ step: 'idle' }, ENDED_MESSAGES[msg.reason]);
        deps.emit(msg);
        break;
      case 'link-error':
        fail(msg.message);
        break;
    }
  }

  return {
    createLink,
    askToJoin,
    confirmJoin,
    approve,
    decline,
    cancel,
    unlink,
    handleDisconnect,
    handleMessage,
    /** Another tab may have linked or unlinked this browser. */
    refresh: (): void => show(snapshot.view, snapshot.error),
  };
}

export type LinkController = ReturnType<typeof createLinkController>;
