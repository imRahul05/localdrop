'use client';

import { useState } from 'react';
import {
  Check,
  KeyRound,
  Laptop,
  Pencil,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react';
import type { LocalDeviceProfile } from '@/lib/device';
import { extractFilesFromDrop } from '@/lib/zip';
import type { PeerDevice } from '@/types/signaling';

interface RadarStageProps {
  deviceProfile: LocalDeviceProfile;
  peers: PeerDevice[];
  selectedPeerIds: string[];
  isMultiSelect: boolean;
  trustedKeys: string[];
  getTrustedKey: (peer: PeerDevice) => string;
  getActiveProgress: (peerId: string) => number | undefined;
  onSelectPeer: (peerId: string) => void;
  onToggleTrust: (peer: PeerDevice) => void;
  onDropFilesOnPeer: (peerId: string, files: File[]) => void;
  onRenameSelf: (name: string) => void;
}

interface Point {
  x: number;
  y: number;
}

function getPeerCoordinates(index: number, total: number): Point {
  if (total === 1) return { x: 50, y: 20 };
  if (total === 2) {
    return index === 0 ? { x: 24, y: 26 } : { x: 76, y: 26 };
  }
  if (total === 3) {
    const presets: Point[] = [
      { x: 20, y: 25 },
      { x: 80, y: 38 },
      { x: 30, y: 78 },
    ];
    return presets[index];
  }
  const angle = (Math.PI * 2 * index) / total - Math.PI / 2;
  const radius = 33;
  return {
    x: Math.round(50 + radius * Math.cos(angle)),
    y: Math.round(50 + radius * Math.sin(angle)),
  };
}

export function RadarStage({
  deviceProfile,
  peers,
  selectedPeerIds,
  isMultiSelect,
  trustedKeys,
  getTrustedKey,
  getActiveProgress,
  onSelectPeer,
  onToggleTrust,
  onDropFilesOnPeer,
  onRenameSelf,
}: RadarStageProps) {
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draggingPeerId, setDraggingPeerId] = useState<string | null>(null);

  const SelfIcon =
    deviceProfile.deviceKind === 'mobile'
      ? Smartphone
      : deviceProfile.deviceKind === 'tablet'
        ? Tablet
        : Laptop;

  const positionedPeers = peers.map((peer, index) => ({
    peer,
    point: getPeerCoordinates(index, peers.length),
  }));

  const selectedLines = positionedPeers.filter(({ peer }) =>
    selectedPeerIds.includes(peer.id),
  );

  function handleSaveName(): void {
    const trimmed = draftName.trim().slice(0, 40);
    if (trimmed) {
      onRenameSelf(trimmed);
    }
    setIsEditingName(false);
  }

  async function handlePeerDrop(
    event: React.DragEvent<HTMLButtonElement>,
    peerId: string,
  ): Promise<void> {
    event.preventDefault();
    setDraggingPeerId(null);
    const extracted = await extractFilesFromDrop(event.dataTransfer);
    if (extracted.length > 0) {
      onDropFilesOnPeer(peerId, extracted);
    }
  }

  return (
    <div className="relative my-3 aspect-square w-full max-w-[320px] shrink-0 sm:my-0 sm:max-w-[440px] lg:max-w-[540px]">
      {/* Concentric Rings */}
      <div
        className="pointer-events-none absolute inset-0 rounded-full border"
        style={{ borderColor: 'var(--radar-ring-1)' }}
      />
      <div
        className="pointer-events-none absolute inset-[15%] rounded-full border"
        style={{ borderColor: 'var(--radar-ring-2)' }}
      />
      <div
        className="animate-ld-orbit pointer-events-none absolute inset-[7.5%] rounded-full border border-dashed"
        style={{ borderColor: 'var(--radar-orbit)' }}
      />

      {/* Dual Radar Pulses */}
      <div className="animate-ld-pulse pointer-events-none absolute inset-0 rounded-full border border-blue-500/60" />
      <div className="animate-ld-pulse-delay pointer-events-none absolute inset-0 rounded-full border border-blue-500/50" />

      {/* Live Dashed SVG Connection Beams */}
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {selectedLines.map(({ peer, point }) => (
          <line
            key={peer.id}
            x1="50"
            y1="50"
            x2={point.x}
            y2={point.y}
            stroke="var(--accent)"
            strokeWidth="0.45"
            strokeDasharray="1.5 1.5"
          />
        ))}
      </svg>

      {/* Center Self Node — tile centered exactly at (50%, 50%) */}
      <div className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2">
        <div
          className="flex h-[72px] w-[72px] items-center justify-center rounded-[22px] border border-[var(--border-strong)] bg-[var(--bg-surface-solid)] text-blue-500 sm:h-[88px] sm:w-[88px] sm:rounded-[26px]"
          style={{
            boxShadow:
              '0 0 0 8px var(--self-halo), 0 0 60px rgba(59,130,246,0.22)',
          }}
        >
          <SelfIcon
            className="animate-ld-icon h-8 w-8 sm:h-9 sm:w-9"
            strokeWidth={1.6}
          />
        </div>

        <div className="absolute left-1/2 top-full mt-2.5 -translate-x-1/2 whitespace-nowrap">
          {isEditingName ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                handleSaveName();
              }}
              className="flex items-center gap-1"
            >
              <input
                type="text"
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                maxLength={40}
                autoFocus
                className="w-28 rounded-full border border-blue-500 bg-[var(--bg-surface-solid)] px-2.5 py-0.5 text-center font-mono text-[11px] text-[var(--text-primary)] focus:outline-none sm:w-36"
              />
              <button
                type="submit"
                aria-label="Save device name"
                className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-white hover:bg-blue-400"
              >
                <Check className="h-3 w-3" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftName(deviceProfile.name);
                setIsEditingName(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-surface)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:text-xs"
            >
              <span>YOU · {deviceProfile.name}</span>
              <Pencil className="h-2.5 w-2.5 opacity-70" />
            </button>
          )}
        </div>
      </div>

      {/* Orbiting Discovered Peers — orb centered exactly at (point.x%, point.y%) */}
      {positionedPeers.map(({ peer, point }, index) => {
        const isSelected = selectedPeerIds.includes(peer.id);
        const isTrusted = trustedKeys.includes(getTrustedKey(peer));
        const isDragging = draggingPeerId === peer.id;
        const progress = getActiveProgress(peer.id);
        const isTransferring = typeof progress === 'number';

        const DeviceIcon =
          peer.deviceKind === 'mobile'
            ? Smartphone
            : peer.deviceKind === 'tablet'
              ? Tablet
              : Laptop;

        const radius = 31;
        const circumference = 2 * Math.PI * radius;
        const strokeOffset = isTransferring
          ? circumference - (progress / 100) * circumference
          : circumference;

        return (
          <div
            key={peer.id}
            style={{
              left: `${point.x}%`,
              top: `${point.y}%`,
              animationDelay: `${index * 0.12}s`,
            }}
            className="animate-ld-pop absolute z-20 -translate-x-1/2 -translate-y-1/2"
          >
            <button
              type="button"
              aria-pressed={isSelected}
              aria-label={`Select ${peer.name}`}
              onClick={() => onSelectPeer(peer.id)}
              onDragOver={(event) => {
                event.preventDefault();
                setDraggingPeerId(peer.id);
              }}
              onDragLeave={() => setDraggingPeerId(null)}
              onDrop={(event) => void handlePeerDrop(event, peer.id)}
              className={`group relative flex h-14 w-14 items-center justify-center rounded-full border bg-[var(--bg-surface-solid)] transition-all duration-200 hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:h-[68px] sm:w-[68px] ${
                isDragging
                  ? 'scale-110 border-blue-400 text-blue-500 shadow-[0_0_0_6px_rgba(59,130,246,0.22),0_0_36px_rgba(59,130,246,0.45)]'
                  : isSelected
                    ? 'border-blue-500 text-blue-500 shadow-[0_0_0_6px_rgba(59,130,246,0.16),0_0_30px_rgba(59,130,246,0.3)]'
                    : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-blue-400/70 hover:text-blue-500'
              }`}
            >
              {isTransferring ? (
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                  viewBox="0 0 68 68"
                >
                  <circle
                    cx="34"
                    cy="34"
                    r={radius}
                    fill="none"
                    stroke="var(--border-subtle)"
                    strokeWidth="3"
                  />
                  <circle
                    cx="34"
                    cy="34"
                    r={radius}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeOffset}
                  />
                </svg>
              ) : null}

              <DeviceIcon
                style={{ animationDelay: `${index * 0.45}s` }}
                className="animate-ld-icon h-5 w-5 transition-transform duration-200 group-hover:scale-110 sm:h-6 sm:w-6"
                strokeWidth={1.65}
              />

              {isMultiSelect ? (
                <span
                  className={`absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full transition-all ${
                    isSelected
                      ? 'bg-emerald-500 text-slate-950 shadow-[0_0_10px_rgba(16,185,129,0.6)]'
                      : 'border border-[var(--border-strong)] bg-[var(--bg-surface-solid)] text-transparent'
                  }`}
                >
                  <Check className="h-3 w-3 stroke-[3]" />
                </span>
              ) : null}

              {isTrusted ? (
                <span
                  title="Trusted device (auto-accepts incoming files)"
                  className="absolute -left-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-surface-solid)] text-emerald-500 ring-1 ring-emerald-500/40"
                >
                  <ShieldCheck className="h-3 w-3" />
                </span>
              ) : null}

              {peer.scope === 'key' ? (
                <span
                  title="Connected via pairing key"
                  className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-surface-solid)] text-blue-500 ring-1 ring-[var(--border-strong)]"
                >
                  <KeyRound className="h-2.5 w-2.5" />
                </span>
              ) : null}
            </button>

            <div className="absolute left-1/2 top-full mt-2 flex -translate-x-1/2 flex-col items-center whitespace-nowrap">
              <button
                type="button"
                onClick={() => onSelectPeer(peer.id)}
                className="max-w-[100px] truncate text-xs font-semibold text-[var(--text-primary)] hover:text-blue-400 sm:max-w-[124px] sm:text-sm"
              >
                {peer.name}
              </button>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                {isTransferring ? `${progress}%` : peer.os}
              </span>
              <button
                type="button"
                onClick={() => onToggleTrust(peer)}
                className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                  isTrusted
                    ? 'bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25 dark:text-emerald-300'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <ShieldCheck className="h-2.5 w-2.5" />
                {isTrusted ? 'Trusted' : 'Trust'}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
