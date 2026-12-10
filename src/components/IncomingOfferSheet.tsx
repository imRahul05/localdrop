'use client';

import { useState } from 'react';
import { Check, Eye, FileIcon, Lock, X } from 'lucide-react';
import type { FileTransferItem } from '@/lib/webrtc';

interface IncomingOfferSheetProps {
  offers: FileTransferItem[];
  onAccept: (transferId: string) => void;
  onDecline: (transferId: string) => void;
  onAcceptAll: (transferIds: string[]) => void;
  onDeclineAll: (transferIds: string[]) => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function IncomingOfferSheet({
  offers,
  onAccept,
  onDecline,
  onAcceptAll,
  onDeclineAll,
}: IncomingOfferSheetProps) {
  const [revealedIds, setRevealedIds] = useState<string[]>([]);

  if (offers.length === 0) return null;

  const totalBytes = offers.reduce((sum, item) => sum + item.fileSize, 0);
  const firstOffer = offers[0];
  const isBatch = offers.length > 1;

  function toggleReveal(transferId: string): void {
    setRevealedIds((prev) =>
      prev.includes(transferId)
        ? prev.filter((id) => id !== transferId)
        : [...prev, transferId],
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Incoming file transfer"
      className="animate-float-in fixed inset-x-3 bottom-4 z-50 mx-auto max-w-md rounded-[22px] border border-blue-500/40 bg-[var(--bg-surface-solid)] p-4 shadow-[0_16px_48px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:inset-x-auto sm:right-6 sm:w-[400px]"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-blue-500" />
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-500">
            {isBatch
              ? `${offers.length} Incoming Files`
              : 'Incoming File'}
          </p>
        </div>
        <span className="font-mono text-[11px] text-[var(--text-muted)]">
          From {firstOffer.peerName} · {formatBytes(totalBytes)}
        </span>
      </div>

      <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
        {offers.map((item) => {
          const isRevealed = revealedIds.includes(item.transferId);
          return (
            <div
              key={item.transferId}
              className="flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 p-2.5"
            >
              {item.previewDataUrl ? (
                <button
                  type="button"
                  onClick={() => toggleReveal(item.transferId)}
                  title={isRevealed ? 'Tap to blur' : 'Tap to reveal preview'}
                  className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-[var(--bg-subtle)] ring-1 ring-[var(--border-strong)]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.previewDataUrl}
                    alt={item.fileName}
                    className={`h-full w-full object-cover transition-all duration-200 ${
                      isRevealed
                        ? 'scale-100 blur-0'
                        : 'scale-110 blur-md brightness-75'
                    }`}
                  />
                  {!isRevealed ? (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                      <Eye className="h-4 w-4 drop-shadow" />
                    </span>
                  ) : null}
                </button>
              ) : (
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-subtle)] text-blue-500">
                  <FileIcon className="h-5 w-5" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                  {item.fileName}
                </p>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                  <span>{formatBytes(item.fileSize)}</span>
                  {item.isAesEncrypted ? (
                    <Lock className="h-3 w-3 text-emerald-500" />
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3.5 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            if (isBatch) {
              onDeclineAll(offers.map((item) => item.transferId));
            } else {
              onDecline(firstOffer.transferId);
            }
          }}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
        >
          <X className="h-4 w-4" />
          {isBatch ? 'Decline All' : 'Decline'}
        </button>

        <button
          type="button"
          onClick={() => {
            if (isBatch) {
              onAcceptAll(offers.map((item) => item.transferId));
            } else {
              onAccept(firstOffer.transferId);
            }
          }}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 text-sm font-semibold text-white transition-colors hover:bg-blue-500"
        >
          <Check className="h-4 w-4" />
          {isBatch ? `Accept All (${offers.length})` : 'Accept'}
        </button>
      </div>
    </div>
  );
}
