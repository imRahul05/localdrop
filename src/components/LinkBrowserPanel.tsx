'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, X } from 'lucide-react';
import { buildLinkUrl } from '@/lib/link-code';
import type { LinkSnapshot } from '@/lib/link-controller';

interface LinkBrowserPanelProps {
  link: LinkSnapshot;
  /** A transfer or call is running, which registering again would cut off. */
  isBusy: boolean;
  isConnected: boolean;
  onCreate: () => void;
  onEnterCode: (code: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onUnlink: () => void;
  onClose: () => void;
}

const PRIMARY_BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40';
const QUIET_BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-40';

export function LinkBrowserPanel({
  link,
  isBusy,
  isConnected,
  onCreate,
  onEnterCode,
  onConfirm,
  onCancel,
  onUnlink,
  onClose,
}: LinkBrowserPanelProps) {
  const { view, linked, error } = link;
  const [inputCode, setInputCode] = useState('');
  const [copiedCode, setCopiedCode] = useState('');
  const [isUnlinkAsked, setIsUnlinkAsked] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isBlocked = isBusy || !isConnected;

  // The control just used is usually gone after a state change, so keep focus in the panel.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [view.step]);

  const shareUrl =
    view.step === 'code' && typeof window !== 'undefined'
      ? buildLinkUrl(window.location.origin, view.code)
      : '';

  function handleJoinSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!inputCode.trim()) return;
    onEnterCode(inputCode.trim());
    setInputCode('');
  }

  async function handleCopyLink(code: string): Promise<void> {
    if (!navigator.clipboard) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopiedCode(code);
  }

  return (
    <section
      aria-labelledby="link-panel-title"
      className="animate-float-in w-full rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface-solid)] p-5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="link-panel-title"
            ref={headingRef}
            tabIndex={-1}
            className="flex items-center gap-2 font-display text-base font-semibold text-[var(--text-primary)] focus:outline-none"
          >
            <Link2 className="h-4 w-4 text-blue-500" />
            Link browsers
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Using LocalDrop in Chrome and Safari on this computer? Link them so
            they show as one device.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close link browsers panel"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] max-sm:h-11 max-sm:w-11"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div aria-live="polite" className="mt-4 space-y-3 text-sm text-[var(--text-primary)]">
        {view.step === 'idle' ? (
          <>
            {linked ? (
              <p className="flex items-center gap-2 font-medium">
                <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                This browser is linked.
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={onCreate}
                disabled={isBlocked}
                className={PRIMARY_BUTTON}
              >
                Show a link code
              </button>
              <form onSubmit={handleJoinSubmit} className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Link code from the other browser"
                  placeholder="Enter link code"
                  value={inputCode}
                  onChange={(event) => setInputCode(event.target.value)}
                  maxLength={7}
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3.5 py-2.5 font-mono text-base text-[var(--text-primary)] placeholder:font-sans placeholder:text-sm placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none"
                />
                <button type="submit" disabled={isBlocked} className={QUIET_BUTTON}>
                  Link
                </button>
              </form>
            </div>
            {linked && !isUnlinkAsked ? (
              <button
                type="button"
                onClick={() => setIsUnlinkAsked(true)}
                disabled={isBusy}
                className={QUIET_BUTTON}
              >
                Unlink this browser
              </button>
            ) : null}
            {linked && isUnlinkAsked ? (
              <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                <p className="text-xs">
                  Unlink this browser? It becomes a separate device, and devices
                  that trusted it may ask to be trusted again.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsUnlinkAsked(false);
                      onUnlink();
                    }}
                    disabled={isBusy}
                    className={PRIMARY_BUTTON}
                  >
                    Yes, unlink
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsUnlinkAsked(false)}
                    className={QUIET_BUTTON}
                  >
                    Keep linked
                  </button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {view.step === 'code' ? (
          <div className="space-y-3 rounded-xl border border-blue-500/25 bg-blue-500/[0.05] p-4 text-center">
            <p className="text-xs text-[var(--text-muted)]">
              In the other browser on this device, enter this code or open the
              link. It works once, for 5 minutes.
            </p>
            <p className="font-mono text-3xl font-semibold tracking-widest">
              {view.code}
            </p>
            <p className="select-all break-all font-mono text-[11px] text-[var(--text-muted)]">
              {shareUrl}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyLink(view.code)}
                className={QUIET_BUTTON}
              >
                {copiedCode === view.code ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedCode === view.code ? 'Copied link' : 'Copy link'}
              </button>
              <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {view.step === 'confirm' ? (
          <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
            <h3 className="font-semibold">Link this browser?</h3>
            <p className="text-xs">
              It will become the same device as the browser that made this code.
              Only continue if you started this yourself.
            </p>
            {linked ? (
              <p className="text-xs">This browser leaves its current link.</p>
            ) : null}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={onConfirm}
                disabled={isBlocked}
                className={PRIMARY_BUTTON}
              >
                Link
              </button>
              <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
                Not now
              </button>
            </div>
          </div>
        ) : null}

        {view.step === 'joining' || view.step === 'pending' ? (
          <div className="space-y-2 text-center">
            {view.step === 'pending' ? (
              <>
                <p>
                  Check that both screens show{' '}
                  <strong className="font-mono text-2xl">{view.check}</strong>
                </p>
                <p className="break-words text-xs text-[var(--text-muted)]">
                  Waiting for approval in {view.browser} ({view.name}).
                </p>
              </>
            ) : (
              <p>Contacting the other browser…</p>
            )}
            <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
              Cancel
            </button>
          </div>
        ) : null}

        {view.step === 'request' ? (
          <p>Approve or decline the request shown at the top of the screen.</p>
        ) : null}

        {view.step === 'success' ? (
          <div className="space-y-2">
            <p className="flex items-start gap-2 break-words">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              {view.role === 'host'
                ? `Linked. ${view.browser} now shows as the same device as this browser.`
                : `Linked. This browser now shows as ${view.name}. Devices that trusted it before may ask to be trusted again.`}
            </p>
            <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
              Done
            </button>
          </div>
        ) : null}

        {error ? <p className="text-xs text-rose-400">{error}</p> : null}
        {isBusy && (view.step === 'idle' || view.step === 'confirm') ? (
          <p className="text-xs text-[var(--text-muted)]">
            Finish the current transfer or call before linking or unlinking.
          </p>
        ) : null}
      </div>
    </section>
  );
}
