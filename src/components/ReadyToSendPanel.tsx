'use client';

import { useRef, useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  FolderPlus,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { extractFilesFromDrop } from '@/lib/zip';
import type { PeerDevice } from '@/types/signaling';

interface ReadyToSendPanelProps {
  stagedFiles: File[];
  peers: PeerDevice[];
  selectedPeerIds: string[];
  isMultiSelect: boolean;
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  onToggleMultiSelect: () => void;
  onSendToSelected: () => void;
  onSendToAll: () => void;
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

function getFileExtension(name: string): string {
  const parts = name.split('.');
  if (parts.length < 2) return 'FILE';
  return parts[parts.length - 1].slice(0, 4).toUpperCase();
}

export function ReadyToSendPanel({
  stagedFiles,
  peers,
  selectedPeerIds,
  isMultiSelect,
  onAddFiles,
  onRemoveFile,
  onToggleMultiSelect,
  onSendToSelected,
  onSendToAll,
}: ReadyToSendPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const totalBytes = stagedFiles.reduce((sum, file) => sum + file.size, 0);
  const selectedPeers = peers.filter((peer) =>
    selectedPeerIds.includes(peer.id),
  );

  const primaryLabel =
    peers.length === 0
      ? 'Waiting for a nearby device...'
      : selectedPeers.length === 0
        ? 'Select a device on radar'
        : selectedPeers.length === 1
          ? `Send to ${selectedPeers[0].name}`
          : `Send to ${selectedPeers.length} devices`;

  const canSendPrimary = stagedFiles.length > 0 && selectedPeers.length > 0;

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>): void {
    const picked = event.target.files;
    if (picked && picked.length > 0) {
      onAddFiles(Array.from(picked));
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
      onAddFiles(extracted);
    }
  }

  return (
    <section
      onDragOver={(event) => {
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(event) => void handleDrop(event)}
      className={`flex w-full flex-col gap-4 rounded-[20px] border bg-[var(--bg-surface)] p-5 shadow-sm backdrop-blur-md transition-colors ${
        isDragging
          ? 'border-blue-500/60 bg-blue-500/[0.06]'
          : 'border-[var(--border-subtle)]'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileChange}
      />

      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold tracking-tight text-[var(--text-primary)] sm:text-xl">
          Ready to send
        </h2>
        <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
          {stagedFiles.length > 0
            ? `${stagedFiles.length} ${stagedFiles.length === 1 ? 'FILE' : 'FILES'} · ${formatBytes(totalBytes)}`
            : 'NO FILES YET'}
        </span>
      </div>

      {stagedFiles.length === 0 ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)]/60 px-4 py-8 text-center transition-colors hover:border-blue-500/60 hover:bg-blue-500/[0.04]"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-blue-500">
            <FolderPlus className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[var(--text-primary)]">
            Tap to pick files or drop a folder
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Photos, videos, PDFs, or folders (auto-zipped)
          </p>
        </button>
      ) : (
        <div className="flex flex-col">
          <div className="max-h-52 divide-y divide-[var(--border-subtle)] overflow-y-auto pr-1">
            {stagedFiles.map((file, index) => (
              <div
                key={`${file.name}-${file.size}-${index}`}
                className="flex items-center gap-3 py-2.5"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--bg-subtle)] font-mono text-[10px] font-medium text-blue-500">
                  {getFileExtension(file.name)}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-[var(--text-primary)]">
                  {file.name}
                </span>
                <span className="shrink-0 font-mono text-xs text-[var(--text-muted)]">
                  {formatBytes(file.size)}
                </span>
                <button
                  type="button"
                  onClick={() => onRemoveFile(index)}
                  aria-label={`Remove ${file.name}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="mt-2 inline-flex items-center justify-center gap-1.5 self-start rounded-lg px-2 py-1 text-xs font-medium text-blue-500 hover:bg-blue-500/10"
          >
            <Plus className="h-3.5 w-3.5" />
            Add more files
          </button>
        </div>
      )}

      {/* Primary Send CTA */}
      <button
        type="button"
        disabled={!canSendPrimary}
        onClick={onSendToSelected}
        className="flex h-[50px] w-full items-center justify-center gap-2.5 rounded-[14px] bg-blue-600 px-5 text-[15px] font-semibold text-white transition-all hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-[var(--bg-subtle)] disabled:text-[var(--text-muted)]"
      >
        <span>{primaryLabel}</span>
        {canSendPrimary ? <ArrowRight className="h-4 w-4" /> : null}
      </button>

      {/* Multi-device controls when 2+ peers are online */}
      {peers.length >= 2 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={onToggleMultiSelect}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
              isMultiSelect
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface-solid)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            {isMultiSelect ? 'Done selecting' : 'Select multiple'}
          </button>

          <button
            type="button"
            disabled={stagedFiles.length === 0}
            onClick={onSendToAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-solid)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-blue-500/50 hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Users className="h-3.5 w-3.5 text-blue-500" />
            Send to All ({peers.length})
          </button>
        </div>
      ) : null}
    </section>
  );
}
