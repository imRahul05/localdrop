'use client';

import { useRef, useState } from 'react';
import {
  Check,
  KeyRound,
  Laptop,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { extractFilesFromDrop } from '@/lib/zip';
import type { PeerDevice } from '@/types/signaling';

interface PeerCardProps {
  peer: PeerDevice;
  activeProgress?: number;
  selectionMode?: boolean;
  isSelected?: boolean;
  isTrusted?: boolean;
  onToggleSelect?: (peerId: string) => void;
  onToggleTrust?: (peer: PeerDevice) => void;
  onSendFiles: (peerId: string, files: File[]) => void;
}

export function PeerCard({
  peer,
  activeProgress,
  selectionMode = false,
  isSelected = false,
  isTrusted = false,
  onToggleSelect,
  onToggleTrust,
  onSendFiles,
}: PeerCardProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const DeviceIcon =
    peer.deviceKind === 'mobile'
      ? Smartphone
      : peer.deviceKind === 'tablet'
        ? Tablet
        : Laptop;

  const isTransferring = typeof activeProgress === 'number';
  const radius = 37;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = isTransferring
    ? circumference - (activeProgress / 100) * circumference
    : circumference;

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>): void {
    const selected = event.target.files;
    if (selected && selected.length > 0) {
      onSendFiles(peer.id, Array.from(selected));
      event.target.value = '';
    }
  }

  async function handleDrop(
    event: React.DragEvent<HTMLButtonElement>,
  ): Promise<void> {
    event.preventDefault();
    setIsDragging(false);
    const extracted = await extractFilesFromDrop(event.dataTransfer);
    if (extracted.length > 0) {
      onSendFiles(peer.id, extracted);
    }
  }

  function handleClick(): void {
    if (selectionMode && onToggleSelect) {
      onToggleSelect(peer.id);
      return;
    }
    inputRef.current?.click();
  }

  const orbStateClass = isDragging
    ? 'scale-110 bg-blue-500/20 shadow-[0_0_32px_rgba(59,130,246,0.45)] ring-blue-400'
    : isSelected
      ? 'scale-105 bg-emerald-500/15 shadow-[0_0_28px_rgba(16,185,129,0.28)] ring-emerald-400'
      : 'bg-[#12161c] ring-white/10 group-hover:scale-105 group-hover:bg-[#161c24] group-hover:shadow-[0_0_24px_rgba(59,130,246,0.22)] group-hover:ring-blue-400/50';

  const iconColorClass = isDragging
    ? 'text-blue-300'
    : isSelected
      ? 'text-emerald-300'
      : 'text-slate-200 group-hover:text-blue-400';

  return (
    <div className="animate-float-in flex flex-col items-center">
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileChange}
      />

      <button
        type="button"
        onClick={handleClick}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(event) => void handleDrop(event)}
        className="group relative flex flex-col items-center gap-2.5 rounded-2xl p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <div
          className={`relative flex h-20 w-20 items-center justify-center rounded-full ring-1 transition-all duration-200 ${orbStateClass}`}
        >
          {isTransferring ? (
            <svg
              className="pointer-events-none absolute inset-0 h-20 w-20 -rotate-90"
              viewBox="0 0 80 80"
            >
              <circle
                cx="40"
                cy="40"
                r={radius}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="3"
              />
              <circle
                cx="40"
                cy="40"
                r={radius}
                fill="none"
                stroke="#3b82f6"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeOffset}
                className="transition-all duration-150"
              />
            </svg>
          ) : null}

          <DeviceIcon
            className={`h-8 w-8 transition-colors duration-200 ${iconColorClass}`}
          />

          {selectionMode ? (
            <span
              className={`absolute -right-0.5 -top-0.5 flex h-6 w-6 items-center justify-center rounded-full transition-all duration-150 ${
                isSelected
                  ? 'scale-100 bg-emerald-500 text-slate-950 shadow-[0_0_12px_rgba(16,185,129,0.6)]'
                  : 'border border-white/25 bg-[#12161c] text-transparent'
              }`}
            >
              <Check className="h-3.5 w-3.5 stroke-[3]" />
            </span>
          ) : null}

          {isTrusted ? (
            <span
              title="Trusted device (auto-accepts incoming files)"
              className="absolute -left-0.5 -top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#12161c] text-emerald-400 ring-1 ring-emerald-500/40"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
            </span>
          ) : null}

          {peer.scope === 'key' ? (
            <span
              title="Connected via pairing key"
              className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#12161c] text-blue-400 ring-1 ring-white/15"
            >
              <KeyRound className="h-3 w-3" />
            </span>
          ) : null}
        </div>

        <div className="max-w-[120px] text-center">
          <p className="truncate text-sm font-medium text-[#f3f5f8]">
            {peer.name}
          </p>
          <p className="truncate text-[11px] text-[#8b95a5]">
            {isTransferring
              ? `${activeProgress}%`
              : isSelected
                ? 'Selected'
                : peer.os}
          </p>
        </div>
      </button>

      {onToggleTrust && peer.deviceId ? (
        <button
          type="button"
          onClick={() => onToggleTrust(peer)}
          className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
            isTrusted
              ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
              : 'text-[#8b95a5]/75 hover:bg-white/[0.06] hover:text-[#f3f5f8]'
          }`}
        >
          <ShieldCheck className="h-2.5 w-2.5" />
          {isTrusted ? 'Trusted' : 'Trust'}
        </button>
      ) : null}
    </div>
  );
}
