'use client';

import { useState } from 'react';
import {
  Check,
  Download,
  Eye,
  FileIcon,
  Gamepad2,
  Lock,
  Sparkles,
  X,
} from 'lucide-react';
import type { FileTransferItem } from '@/lib/webrtc';

interface TransferListProps {
  transfers: FileTransferItem[];
  onAccept: (transferId: string) => void;
  onDecline: (transferId: string) => void;
  onAcceptAll: (transferIds: string[]) => void;
  onDeclineAll: (transferIds: string[]) => void;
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

export function TransferList({
  transfers,
  onAccept,
  onDecline,
  onAcceptAll,
  onDeclineAll,
  onOpenMiniGame,
}: TransferListProps) {
  const [revealedIds, setRevealedIds] = useState<string[]>([]);

  if (transfers.length === 0) return null;

  const hasActiveTransfer = transfers.some(
    (item) => item.status === 'transferring',
  );

  function toggleReveal(transferId: string): void {
    setRevealedIds((prev) =>
      prev.includes(transferId)
        ? prev.filter((id) => id !== transferId)
        : [...prev, transferId],
    );
  }

  const pendingIncoming = transfers.filter(
    (item) => item.direction === 'receive' && item.status === 'waiting-accept',
  );
  const completedDownloads = transfers.filter(
    (item) =>
      item.direction === 'receive' &&
      item.status === 'completed' &&
      Boolean(item.downloadUrl),
  );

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

      {pendingIncoming.length >= 2 || completedDownloads.length >= 2 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#12161c]/95 px-4 py-3">
          <span className="text-xs font-medium text-[#8b95a5]">
            {pendingIncoming.length >= 2
              ? `${pendingIncoming.length} incoming files (${formatBytes(
                  pendingIncoming.reduce((sum, item) => sum + item.fileSize, 0),
                )})`
              : `${completedDownloads.length} files ready to save`}
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {pendingIncoming.length >= 2 ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onDeclineAll(pendingIncoming.map((item) => item.transferId))
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[#f3f5f8] transition-colors hover:bg-white/[0.08]"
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
          </div>
        </div>
      ) : null}

      {transfers.map((item) => (
        <div
          key={item.transferId}
          className="rounded-2xl border border-white/10 bg-[#12161c]/95 p-4 shadow-2xl shadow-black/40 backdrop-blur-md"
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
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-blue-400">
                  <FileIcon className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[#f3f5f8]">
                  {item.fileName}
                </p>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-[#8b95a5]">
                  <span>{formatBytes(item.fileSize)}</span>
                  <span>
                    {item.direction === 'send' ? 'to' : 'from'} {item.peerName}
                  </span>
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
                <span className="font-mono text-xs text-blue-400">
                  {item.progress}% ({formatBytes(item.speedBps)}/s)
                </span>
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
            </div>
          </div>

          {item.status === 'transferring' || item.status === 'completed' ? (
            <div className="relative mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className={`h-full transition-all duration-150 ${
                  item.status === 'completed'
                    ? 'bg-emerald-500'
                    : 'bg-blue-500'
                }`}
                style={{ width: `${item.progress}%` }}
              />
              {item.status === 'transferring' ? (
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  <span className="animate-packet-1 absolute top-0 h-full w-10 rounded-full bg-white/45 blur-[1px]" />
                  <span className="animate-packet-2 absolute top-0 h-full w-8 rounded-full bg-sky-200/40 blur-[1px]" />
                  <span className="animate-packet-3 absolute top-0 h-full w-6 rounded-full bg-white/35 blur-[1px]" />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ))}
    </section>
  );
}
