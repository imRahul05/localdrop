'use client';

import { useEffect, useRef } from 'react';
import type { LinkView } from '@/lib/link-controller';

interface LinkApprovalSheetProps {
  request: Extract<LinkView, { step: 'request' }>;
  onApprove: (requestId: string) => void;
  onDecline: (requestId: string) => void;
}

export function LinkApprovalSheet({
  request,
  onApprove,
  onDecline,
}: LinkApprovalSheetProps) {
  const declineRef = useRef<HTMLButtonElement>(null);

  // Focus the safe choice, so a stray Enter never approves.
  useEffect(() => {
    declineRef.current?.focus();
  }, [request.requestId]);

  return (
    <div
      role="alertdialog"
      aria-labelledby="link-request-title"
      aria-describedby="link-request-detail"
      className="animate-float-in fixed inset-x-3 top-3 z-[120] mx-auto max-h-[calc(100dvh-1.5rem)] max-w-md overflow-y-auto rounded-[22px] border border-blue-500/45 bg-[var(--bg-surface-solid)] p-5 text-center shadow-[0_24px_64px_rgba(0,0,0,0.6)]"
    >
      <h2
        id="link-request-title"
        className="font-display text-base font-semibold text-[var(--text-primary)]"
      >
        Link another browser?
      </h2>
      <div id="link-request-detail">
        <p className="mt-1 break-words text-xs text-[var(--text-muted)]">
          {request.browser} on {request.os} ({request.name}) wants to become the
          same device as this browser. Approve only if you started this and it
          shows the same number.
        </p>
        <p className="mt-3 font-mono text-4xl font-semibold tracking-widest text-[var(--text-primary)]">
          {request.check}
        </p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          ref={declineRef}
          type="button"
          onClick={() => onDecline(request.requestId)}
          className="h-11 rounded-xl border border-rose-500/35 bg-rose-500/15 text-sm font-semibold text-rose-400 transition-colors hover:bg-rose-500/25"
        >
          Decline
        </button>
        <button
          type="button"
          onClick={() => onApprove(request.requestId)}
          className="h-11 rounded-xl bg-blue-600 text-sm font-semibold text-white transition-colors hover:bg-blue-500"
        >
          Approve
        </button>
      </div>
    </div>
  );
}
