'use client';

import { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  MessageSquareText,
  Paperclip,
  Send,
  X,
} from 'lucide-react';
import type { CallParticipant } from '@/lib/video-call';
import type { FileTransferItem } from '@/lib/webrtc';
import { extractFilesFromDrop } from '@/lib/zip';

interface InCallSharePanelProps {
  participants: CallParticipant[];
  transfers: FileTransferItem[];
  onSendFiles: (peerIds: string[], files: File[]) => Promise<void>;
  onSendText: (peerIds: string[], text: string) => Promise<void>;
  onAcceptFile: (transferId: string) => void;
  onDeclineFile: (transferId: string) => void;
  onAcceptAllFiles: (transferIds: string[]) => void;
  onCancelTransfer: (transferId: string) => void;
  onClose: () => void;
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

function formatSpeed(bps: number): string {
  if (bps <= 0) return '';
  return `${formatBytes(bps)}/s`;
}

function isSafeHttpUrl(text: string): boolean {
  try {
    const parsed = new URL(text.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function InCallSharePanel({
  participants,
  transfers,
  onSendFiles,
  onSendText,
  onAcceptFile,
  onDeclineFile,
  onAcceptAllFiles,
  onCancelTransfer,
  onClose,
}: InCallSharePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<'all' | string>('all');
  const [draftText, setDraftText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<string[]>([]);

  const connectedPeers = participants.filter((p) => p.status === 'connected');
  const effectiveTarget =
    selectedTarget === 'all' ||
    connectedPeers.some((p) => p.peerId === selectedTarget)
      ? selectedTarget
      : 'all';

  const targetIds =
    effectiveTarget === 'all'
      ? connectedPeers.map((p) => p.peerId)
      : [effectiveTarget];

  const pendingIncomingIds = transfers
    .filter(
      (item) =>
        item.itemKind === 'file' &&
        item.direction === 'receive' &&
        item.status === 'waiting-accept',
    )
    .map((item) => item.transferId);

  async function handleSendSelectedFiles(files: File[]): Promise<void> {
    if (files.length === 0 || targetIds.length === 0) return;
    setErrorMsg(null);
    setIsSending(true);
    try {
      await onSendFiles(targetIds, files);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to send files.',
      );
    } finally {
      setIsSending(false);
    }
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>): void {
    const picked = event.target.files;
    if (picked && picked.length > 0) {
      void handleSendSelectedFiles(Array.from(picked));
      event.target.value = '';
    }
  }

  async function handleDrop(
    event: React.DragEvent<HTMLElement>,
  ): Promise<void> {
    event.preventDefault();
    setIsDragging(false);
    const extracted = await extractFilesFromDrop(event.dataTransfer);
    if (extracted.length > 0) {
      await handleSendSelectedFiles(extracted);
    }
  }

  async function handleSubmitText(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    const trimmed = draftText.trim();
    if (!trimmed || targetIds.length === 0) return;
    setErrorMsg(null);
    setIsSending(true);
    try {
      await onSendText(targetIds, trimmed);
      setDraftText('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to send message.',
      );
    } finally {
      setIsSending(false);
    }
  }

  async function handleCopyText(id: string, text: string): Promise<void> {
    if (!navigator.clipboard) return;
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  }

  function toggleRevealPreview(transferId: string): void {
    setRevealedIds((prev) =>
      prev.includes(transferId)
        ? prev.filter((id) => id !== transferId)
        : [...prev, transferId],
    );
  }

  return (
    <aside
      aria-label="In-call files and chat"
      onDragOver={(event) => {
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(event) => void handleDrop(event)}
      className={`animate-float-in absolute inset-x-2 bottom-20 top-16 z-40 flex flex-col overflow-hidden rounded-2xl border bg-zinc-950/95 text-white shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-24 sm:right-4 sm:top-16 sm:w-[370px] ${
        isDragging ? 'border-blue-400 ring-2 ring-blue-500/40' : 'border-white/15'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Panel Header */}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2">
          <Paperclip className="h-4 w-4 text-blue-400" />
          <h3 className="font-display text-sm font-semibold">
            Files &amp; Chat
          </h3>
          {pendingIncomingIds.length > 0 ? (
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
              {pendingIncomingIds.length} new
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close files and chat"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Recipient Selector (shown when 2+ peers are in the call) */}
      {connectedPeers.length > 1 ? (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/10 px-3 py-2">
          <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
            To:
          </span>
          <button
            type="button"
            onClick={() => setSelectedTarget('all')}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              effectiveTarget === 'all'
                ? 'bg-blue-600 text-white'
                : 'bg-white/10 text-zinc-300 hover:bg-white/15'
            }`}
          >
            Everyone ({connectedPeers.length})
          </button>
          {connectedPeers.map((peer) => (
            <button
              key={peer.peerId}
              type="button"
              onClick={() => setSelectedTarget(peer.peerId)}
              className={`max-w-[120px] shrink-0 truncate rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                effectiveTarget === peer.peerId
                  ? 'bg-blue-600 text-white'
                  : 'bg-white/10 text-zinc-300 hover:bg-white/15'
              }`}
            >
              {peer.peerName}
            </button>
          ))}
        </div>
      ) : null}

      {/* Accept All Banner for Multiple Incoming Files */}
      {pendingIncomingIds.length > 1 ? (
        <div className="flex items-center justify-between gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-4 py-2">
          <span className="text-xs text-emerald-200">
            {pendingIncomingIds.length} incoming files waiting
          </span>
          <button
            type="button"
            onClick={() => onAcceptAllFiles(pendingIncomingIds)}
            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
          >
            Accept All
          </button>
        </div>
      ) : null}

      {/* Live Feed of In-Call Files & Messages */}
      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3">
        {connectedPeers.length === 0 ? (
          <div className="my-auto flex flex-col items-center gap-2 px-4 py-8 text-center text-zinc-400">
            <MessageSquareText className="h-7 w-7 opacity-50" />
            <p className="text-xs">
              Waiting for someone to join the call before sharing files or
              messages.
            </p>
          </div>
        ) : transfers.length === 0 ? (
          <div className="my-auto flex flex-col items-center gap-2 rounded-2xl border border-dashed border-white/15 px-4 py-8 text-center text-zinc-400">
            <FolderPlus className="h-7 w-7 text-blue-400/80" />
            <p className="text-xs font-medium text-zinc-200">
              Drop files, photos, or send a quick message
            </p>
            <p className="text-[11px] text-zinc-400">
              Sent directly P2P without interrupting your video call.
            </p>
          </div>
        ) : (
          transfers.map((item) => {
            const isSent = item.direction === 'send';
            const isRevealed = revealedIds.includes(item.transferId);

            if (item.itemKind === 'text' && item.textContent) {
              const isLink = isSafeHttpUrl(item.textContent);
              return (
                <div
                  key={item.transferId}
                  className={`flex flex-col gap-1 rounded-2xl border px-3 py-2.5 ${
                    isSent
                      ? 'ml-6 border-blue-500/30 bg-blue-600/20'
                      : 'mr-6 border-white/10 bg-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-zinc-400">
                      {isSent ? `You → ${item.peerName}` : item.peerName}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(item.transferId, item.textContent ?? '')
                      }
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10"
                    >
                      {copiedId === item.transferId ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>

                  {isLink ? (
                    <a
                      href={item.textContent.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="break-all text-xs text-blue-300 underline hover:text-blue-200"
                    >
                      {item.textContent}
                    </a>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-xs text-zinc-100">
                      {item.textContent}
                    </p>
                  )}
                </div>
              );
            }

            const isImage = item.mimeType.startsWith('image/');
            return (
              <div
                key={item.transferId}
                className={`flex flex-col gap-2 rounded-2xl border p-3 ${
                  item.status === 'waiting-accept' && !isSent
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : isSent
                      ? 'ml-4 border-blue-500/25 bg-blue-500/10'
                      : 'mr-4 border-white/10 bg-white/[0.06]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-blue-300">
                    {isImage ? (
                      <ImageIcon className="h-4 w-4" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">
                      {item.fileName}
                    </p>
                    <p className="font-mono text-[10px] text-zinc-400">
                      {isSent ? `To ${item.peerName}` : `From ${item.peerName}`} ·{' '}
                      {formatBytes(item.fileSize)}
                      {item.status === 'transferring' && item.speedBps > 0
                        ? ` · ${formatSpeed(item.speedBps)}`
                        : ''}
                    </p>
                  </div>
                </div>

                {/* Blurred tap-to-reveal preview for incoming offers or completed image */}
                {item.previewDataUrl ? (
                  <button
                    type="button"
                    onClick={() => toggleRevealPreview(item.transferId)}
                    className="group relative overflow-hidden rounded-xl border border-white/10 bg-black/40"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.previewDataUrl}
                      alt={item.fileName}
                      className={`max-h-32 w-full object-cover transition-all ${
                        item.status === 'completed' || isSent || isRevealed
                          ? 'blur-0'
                          : 'scale-105 blur-md'
                      }`}
                    />
                    {item.status === 'waiting-accept' &&
                    !isSent &&
                    !isRevealed ? (
                      <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/45 text-[11px] font-medium text-white">
                        <Eye className="h-3.5 w-3.5" />
                        Tap to preview
                      </span>
                    ) : null}
                  </button>
                ) : null}

                {/* Status / Action Row */}
                {item.status === 'waiting-accept' && !isSent ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onDeclineFile(item.transferId)}
                      className="flex-1 rounded-xl border border-white/15 bg-white/5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/15"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => onAcceptFile(item.transferId)}
                      className="flex-[1.4] rounded-xl bg-emerald-600 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      Accept
                    </button>
                  </div>
                ) : item.status === 'waiting-accept' && isSent ? (
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>Waiting for {item.peerName} to accept...</span>
                    <button
                      type="button"
                      onClick={() => onCancelTransfer(item.transferId)}
                      className="text-rose-400 hover:text-rose-300"
                    >
                      Cancel
                    </button>
                  </div>
                ) : item.status === 'transferring' ? (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-blue-500 transition-all"
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                      <span>{item.progress}%</span>
                      <button
                        type="button"
                        onClick={() => onCancelTransfer(item.transferId)}
                        className="text-rose-400 hover:text-rose-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : item.status === 'completed' ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-emerald-400">
                      {isSent ? 'Sent' : 'Received'}
                    </span>
                    {item.downloadUrl ? (
                      <a
                        href={item.downloadUrl}
                        download={item.fileName}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500"
                      >
                        <Download className="h-3 w-3" />
                        Save
                      </a>
                    ) : null}
                  </div>
                ) : (
                  <span className="font-mono text-[10px] capitalize text-zinc-400">
                    {item.status}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Error Message */}
      {errorMsg ? (
        <div className="border-t border-rose-500/25 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
          {errorMsg}
        </div>
      ) : null}

      {/* Bottom Composer (Attach Files + Send Text) */}
      <form
        onSubmit={(event) => void handleSubmitText(event)}
        className="flex items-center gap-2 border-t border-white/10 bg-black/50 p-2.5"
      >
        <button
          type="button"
          disabled={connectedPeers.length === 0 || isSending}
          onClick={() => fileInputRef.current?.click()}
          title="Send files or photos"
          aria-label="Send files or photos"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-zinc-100 transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Paperclip className="h-4 w-4" />
        </button>

        <input
          type="text"
          value={draftText}
          onChange={(event) => setDraftText(event.target.value)}
          disabled={connectedPeers.length === 0 || isSending}
          placeholder={
            connectedPeers.length === 0
              ? 'Waiting for peer...'
              : 'Send a message or link...'
          }
          className="h-10 min-w-0 flex-1 rounded-xl border border-white/15 bg-white/[0.06] px-3 text-xs text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none disabled:opacity-40"
        />

        <button
          type="submit"
          disabled={!draftText.trim() || connectedPeers.length === 0 || isSending}
          aria-label="Send message"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </aside>
  );
}
