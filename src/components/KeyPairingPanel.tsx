'use client';

import { useState } from 'react';
import { Check, Copy, KeyRound, LogOut, Sparkles } from 'lucide-react';
import { QrCodeBox } from '@/components/QrCodeBox';

interface KeyPairingPanelProps {
  activeKey: string | null;
  keyError: string | null;
  onCreateKey: () => void;
  onJoinKey: (key: string) => void;
  onLeaveKey: () => void;
}

export function KeyPairingPanel({
  activeKey,
  keyError,
  onCreateKey,
  onJoinKey,
  onLeaveKey,
}: KeyPairingPanelProps) {
  const [inputKey, setInputKey] = useState('');
  const [isCopied, setIsCopied] = useState(false);

  const shareUrl =
    activeKey && typeof window !== 'undefined'
      ? `${window.location.origin}/?key=${encodeURIComponent(activeKey)}`
      : '';

  function handleJoinSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!inputKey.trim()) return;
    onJoinKey(inputKey.trim());
  }

  async function handleCopyLink(): Promise<void> {
    if (!shareUrl || !navigator.clipboard) return;
    await navigator.clipboard.writeText(shareUrl);
    setIsCopied(true);
    window.setTimeout(() => setIsCopied(false), 2000);
  }

  return (
    <section className="animate-float-in w-full rounded-2xl border border-white/10 bg-[#12161c] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#f3f5f8]">
            <KeyRound className="h-4 w-4 text-blue-400" />
            Pair across different networks
          </h2>
          <p className="mt-1 text-xs text-[#8b95a5]">
            Generate a one-time key or enter a friend&apos;s code to connect
            over the internet with end-to-end encryption.
          </p>
        </div>
      </div>

      {activeKey ? (
        <div className="mt-4 flex flex-col items-center justify-between gap-5 rounded-xl border border-blue-500/25 bg-blue-500/[0.04] p-4 sm:flex-row">
          <div className="space-y-2 text-center sm:text-left">
            <p className="text-xs text-[#8b95a5]">Active pairing key</p>
            <p className="font-mono text-3xl font-semibold tracking-widest text-white">
              {activeKey}
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-1 sm:justify-start">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-[#f3f5f8] transition-colors hover:bg-white/[0.14]"
              >
                {isCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied link
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy invite link
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onLeaveKey}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-3.5 py-1.5 text-xs font-medium text-[#8b95a5] transition-colors hover:bg-white/[0.06] hover:text-[#f3f5f8]"
              >
                <LogOut className="h-3.5 w-3.5" />
                Leave
              </button>
            </div>
          </div>

          {shareUrl ? (
            <QrCodeBox value={shareUrl} size={120} label="Scan to pair" />
          ) : null}
        </div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={onCreateKey}
            className="flex items-center justify-center gap-2 rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-400"
          >
            <Sparkles className="h-4 w-4" />
            Generate pairing key
          </button>

          <form onSubmit={handleJoinSubmit} className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              placeholder="Enter 6-digit key"
              value={inputKey}
              onChange={(event) => setInputKey(event.target.value)}
              maxLength={7}
              className="w-full rounded-xl border border-white/10 bg-[#090b0e] px-3.5 py-2.5 font-mono text-sm text-[#f3f5f8] placeholder:font-sans placeholder:text-[#8b95a5]/60 focus:border-blue-500 focus:outline-none"
            />
            <button
              type="submit"
              className="shrink-0 rounded-xl bg-white/[0.08] px-4 py-2.5 text-sm font-medium text-[#f3f5f8] transition-colors hover:bg-white/[0.14]"
            >
              Join
            </button>
          </form>
        </div>
      )}

      {keyError ? (
        <p className="mt-3 text-xs text-rose-400">{keyError}</p>
      ) : null}
    </section>
  );
}
