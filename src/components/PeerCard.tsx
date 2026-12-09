'use client';

import { useRef, useState } from 'react';
import { KeyRound, Laptop, Smartphone, Tablet } from 'lucide-react';
import type { PeerDevice } from '@/types/signaling';

interface PeerCardProps {
  peer: PeerDevice;
  activeProgress?: number;
  onSendFiles: (peerId: string, files: File[]) => void;
}

export function PeerCard({
  peer,
  activeProgress,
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

  function handleDrop(event: React.DragEvent<HTMLButtonElement>): void {
    event.preventDefault();
    setIsDragging(false);
    const dropped = event.dataTransfer.files;
    if (dropped && dropped.length > 0) {
      onSendFiles(peer.id, Array.from(dropped));
    }
  }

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
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className="group relative flex flex-col items-center gap-2.5 rounded-2xl p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <div
          className={`relative flex h-20 w-20 items-center justify-center rounded-full transition-all duration-200 ${
            isDragging
              ? 'scale-110 bg-blue-500/20 shadow-[0_0_32px_rgba(59,130,246,0.45)]'
              : 'bg-[#12161c] group-hover:scale-105 group-hover:bg-[#161c24] group-hover:shadow-[0_0_24px_rgba(59,130,246,0.22)]'
          } ring-1 ${
            isDragging
              ? 'ring-blue-400'
              : 'ring-white/10 group-hover:ring-blue-400/50'
          }`}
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
            className={`h-8 w-8 transition-colors duration-200 ${
              isDragging
                ? 'text-blue-300'
                : 'text-slate-200 group-hover:text-blue-400'
            }`}
          />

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
            {isTransferring ? `${activeProgress}%` : peer.os}
          </p>
        </div>
      </button>
    </div>
  );
}
