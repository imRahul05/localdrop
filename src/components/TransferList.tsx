'use client';

import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileIcon,
  Gamepad2,
  Lock,
  MessageSquareText,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { FileTransferItem } from '@/lib/webrtc';

interface TransferListProps {
  transfers: FileTransferItem[];
  onAccept: (transferId: string) => void;
  onDecline: (transferId: string) => void;
  onCancel: (transferId: string) => void;
  onAcceptAll: (transferIds: string[]) => void;
  onDeclineAll: (transferIds: string[]) => void;
  onClearFinished: () => void;
  onOpenMiniGame?: () => void;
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

function formatEta(remainingBytes: number, speedBps: number): string {
  if (speedBps <= 0 || remainingBytes <= 0) return '';
  const seconds = Math.max(1, Math.round(remainingBytes / speedBps));
  if (seconds < 60) return `~${seconds} s left`;
  const mins = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  return `~${mins}m ${remSec}s left`;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

export function TransferList({
  transfers,
  onAccept,
  onDecline,
  onCancel,
  onAcceptAll,
  onDeclineAll,
  onClearFinished,
  onOpenMiniGame,
}: TransferListProps) {
  const [revealedIds, setRevealedIds] = useState<string[]>([]);
  const [copiedTextIds, setCopiedTextIds] = useState<string[]>([]);

  if (transfers.length === 0) return null;

  const hasActiveTransfer = transfers.some(
    (item) => item.status === 'transferring',
  );
  const hasFinishedItems = transfers.some(
    (item) =>
      item.status === 'completed' ||
      item.status === 'declined' ||
      item.status === 'cancelled' ||
      item.status === 'error',
  );

  const pendingIncoming = transfers.filter(
    (item) =>
      item.itemKind === 'file' &&
      item.direction === 'receive' &&
      item.status === 'waiting-accept',
  );
  const completedDownloads = transfers.filter(
    (item) =>
      item.itemKind === 'file' &&
      item.direction === 'receive' &&
      item.status === 'completed' &&
      Boolean(item.downloadUrl),
  );

  function toggleReveal(transferId: string): void {
    setRevealedIds((prev) =>
      prev.includes(transferId)
        ? prev.filter((id) => id !== transferId)
        : [...prev, transferId],
    );
  }

  async function handleCopyText(
    transferId: string,
    text: string,
  ): Promise<void> {
    if (!navigator.clipboard) return;
    await navigator.clipboard.writeText(text);
    setCopiedTextIds((prev) => [...prev, transferId]);
    window.setTimeout(() => {
      setCopiedTextIds((prev) => prev.filter((id) => id !== transferId));
    }, 2000);
  }

  function handleSaveAll(): void {
    completedDownloads.forEach((item, index) => {
      if (!item.downloadUrl) return;
      const url = item.downloadUrl;
      const fileName = item.fileName;
      window.setTimeout(() => {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = fileName;
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      }, index * 180);
    });
  }

  return (
    <section className="animate-float-in w-full space-y-2.5">
      {hasActiveTransfer && onOpenMiniGame ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-blue-500/25 bg-blue-500/[0.06] px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs text-blue-200">
            <Sparkles className="h-3.5 w-3.5 text-blue-400" />
            <span>Transferring in the background — want to play while waiting?</span>
          </div>
          <button
            type="button"
            onClick={onOpenMiniGame}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-blue-500 px-3.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-blue-400"
          >
            <Gamepad2 className="h-3.5 w-3.5" />
            Play Packet Catch
          </button>
        </div>
      ) : null}

      {pendingIncoming.length >= 2 ||
      completedDownloads.length >= 2 ||
      hasFinishedItems ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 shadow-sm">
          <span className="text-xs font-medium text-[var(--text-muted)]">
            {pendingIncoming.length >= 2
              ? `${pendingIncoming.length} incoming files (${formatBytes(
                  pendingIncoming.reduce((sum, item) => sum + item.fileSize, 0),
                )})`
              : completedDownloads.length >= 2
                ? `${completedDownloads.length} files ready to save`
                : 'Transfer history'}
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {pendingIncoming.length >= 2 ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onDeclineAll(pendingIncoming.map((item) => item.transferId))
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-white/[0.08]"
                >
                  <X className="h-3.5 w-3.5" />
                  Decline All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAcceptAll(pendingIncoming.map((item) => item.transferId))
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-400"
                >
                  <Check className="h-3.5 w-3.5" />
                  Accept All ({pendingIncoming.length})
                </button>
              </>
            ) : null}

            {completedDownloads.length >= 2 ? (
              <button
                type="button"
                onClick={handleSaveAll}
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
              >
                <Download className="h-3.5 w-3.5" />
                Save All ({completedDownloads.length})
              </button>
            ) : null}

            {hasFinishedItems ? (
              <button
                type="button"
                onClick={onClearFinished}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {transfers.map((item) => {
        if (item.itemKind === 'text' && item.textContent) {
          const isCopied = copiedTextIds.includes(item.transferId);
          const isUrl = isHttpUrl(item.textContent);
          return (
            <div
              key={item.transferId}
              className="rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm backdrop-blur-md"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-blue-500">
                    <MessageSquareText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-[var(--text-muted)]">
                      {item.direction === 'send' ? 'Sent to' : 'From'}{' '}
                      {item.peerName}
                    </p>
                    <p className="mt-1 break-all text-sm text-[var(--text-primary)]">
                      {item.textContent}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isUrl ? (
                    <a
                      href={item.textContent.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-[#f3f5f8] hover:bg-white/[0.1]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        item.transferId,
                        item.textContent ?? '',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-full bg-blue-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-400"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        }

        const canCancel =
          item.status === 'transferring' ||
          (item.status === 'waiting-accept' && item.direction === 'send');

        return (
          <div
            key={item.transferId}
            className="rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm backdrop-blur-md"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {item.previewDataUrl ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (item.direction === 'receive') {
                        toggleReveal(item.transferId);
                      }
                    }}
                    title={
                      item.direction === 'receive'
                        ? revealedIds.includes(item.transferId)
                          ? 'Tap to blur preview'
                          : 'Tap to reveal preview'
                        : undefined
                    }
                    className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-white/[0.05] ring-1 ring-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.previewDataUrl}
                      alt={item.fileName}
                      className={`h-full w-full object-cover transition-all duration-200 ${
                        item.direction === 'receive' &&
                        !revealedIds.includes(item.transferId)
                          ? 'scale-110 blur-md brightness-75'
                          : 'scale-100 blur-0'
                      }`}
                    />
                    {item.direction === 'receive' &&
                    !revealedIds.includes(item.transferId) ? (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                        <Eye className="h-4 w-4 drop-shadow" />
                      </span>
                    ) : null}
                  </button>
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-blue-500">
                    <FileIcon className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                    {item.fileName}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                    <span>{formatBytes(item.fileSize)}</span>
                    <span>
                      {item.direction === 'send' ? 'to' : 'from'}{' '}
                      {item.peerName}
                    </span>
                    {item.isSwarm ? (
                      <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-medium text-blue-300">
                        Swarm
                      </span>
                    ) : null}
                    {item.connectionRoute === 'lan' ? (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        Direct Wi-Fi
                      </span>
                    ) : item.connectionRoute === 'p2p' ? (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                        Direct P2P
                      </span>
                    ) : item.connectionRoute === 'turn' ? (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                        TURN Relayed
                      </span>
                    ) : null}
                    {item.isAesEncrypted ? (
                      <Lock className="h-3 w-3 text-emerald-400" />
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {item.status === 'waiting-accept' &&
                item.direction === 'receive' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onDecline(item.transferId)}
                      className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[#f3f5f8] transition-colors hover:bg-white/[0.08]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => onAccept(item.transferId)}
                      className="inline-flex items-center gap-1 rounded-full bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-400"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Accept
                    </button>
                  </>
                ) : null}

                {item.status === 'waiting-accept' &&
                item.direction === 'send' ? (
                  <span className="text-xs text-[#8b95a5]">
                    Waiting for {item.peerName}...
                  </span>
                ) : null}

                {item.status === 'transferring' ? (
                  <span className="font-mono text-xs text-[#a1a1aa]">
                    {item.progress}% · {formatBytes(item.speedBps)}/s
                  </span>
                ) : null}

                {canCancel ? (
                  <button
                    type="button"
                    onClick={() => onCancel(item.transferId)}
                    title="Cancel transfer"
                    aria-label="Cancel transfer"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-[#8b95a5] transition-colors hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}

                {item.status === 'completed' && item.downloadUrl ? (
                  <a
                    href={item.downloadUrl}
                    download={item.fileName}
                    className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Save
                  </a>
                ) : null}

                {item.status === 'completed' && !item.downloadUrl ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    Sent
                  </span>
                ) : null}

                {item.status === 'declined' ? (
                  <span className="text-xs text-[#8b95a5]">Declined</span>
                ) : null}

                {item.status === 'cancelled' ? (
                  <span className="text-xs text-rose-400">Cancelled</span>
                ) : null}
              </div>
            </div>

            {item.status === 'transferring' || item.status === 'completed' ? (
              <div className="mt-3 space-y-1.5">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${
                      item.status === 'completed'
                        ? 'bg-emerald-500'
                        : 'animate-ld-bar bg-blue-500'
                    }`}
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
                {item.status === 'transferring' ? (
                  <p className="font-mono text-[11px] tracking-wide text-[var(--text-muted)]">
                    {item.fileName}
                    {item.speedBps > 0
                      ? ` · ${formatEta(item.fileSize - item.bytesTransferred, item.speedBps)}`
                      : ''}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
