'use client';

import { useMemo, useState } from 'react';
import {
  Check,
  KeyRound,
  Laptop,
  LayoutGrid,
  Pencil,
  Radar,
  Search,
  ShieldCheck,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import { getDeviceAccent, type LocalDeviceProfile } from '@/lib/device';
import { getGroupKey } from '@/lib/device-groups';
import { isTrustedPeer } from '@/lib/trusted';
import { extractFilesFromDrop } from '@/lib/zip';
import type { PeerDevice } from '@/types/signaling';

interface RadarStageProps {
  deviceProfile: LocalDeviceProfile;
  peers: PeerDevice[];
  selectedPeerIds: string[];
  isMultiSelect: boolean;
  trustedIds: string[];
  getActiveProgress: (peer: PeerDevice) => number | undefined;
  onSelectPeer: (groupKey: string) => void;
  onToggleTrust: (peer: PeerDevice) => void;
  onDropFilesOnPeer: (groupKey: string, files: File[]) => void;
  onRenameSelf: (name: string) => void;
}

interface Point {
  x: number;
  y: number;
}

const CROWDED_PEER_THRESHOLD = 9;
const MANUAL_TOGGLE_THRESHOLD = 4;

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

function getDeviceSubtitle(peer: PeerDevice): string {
  if (peer.model) {
    return `${peer.os} · ${peer.model}`;
  }
  return peer.os;
}

export function RadarStage({
  deviceProfile,
  peers,
  selectedPeerIds,
  isMultiSelect,
  trustedIds,
  getActiveProgress,
  onSelectPeer,
  onToggleTrust,
  onDropFilesOnPeer,
  onRenameSelf,
}: RadarStageProps) {
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [preferredView, setPreferredView] = useState<'auto' | 'radar' | 'grid'>(
    'auto',
  );
  const [searchQuery, setSearchQuery] = useState('');

  const isCrowded = peers.length >= CROWDED_PEER_THRESHOLD;
  const isGridMode =
    isCrowded || (preferredView === 'grid' && peers.length >= MANUAL_TOGGLE_THRESHOLD);

  const SelfIcon =
    deviceProfile.deviceKind === 'mobile'
      ? Smartphone
      : deviceProfile.deviceKind === 'tablet'
        ? Tablet
        : Laptop;

  const sortedFilteredPeers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = query
      ? peers.filter((peer) => {
          const haystack =
            `${peer.name} ${peer.os} ${peer.model ?? ''} ${peer.browser}`.toLowerCase();
          return haystack.includes(query);
        })
      : peers;

    return [...filtered].sort((a, b) => {
      const aTrusted = isTrustedPeer(a, trustedIds) ? 1 : 0;
      const bTrusted = isTrustedPeer(b, trustedIds) ? 1 : 0;
      if (aTrusted !== bTrusted) return bTrusted - aTrusted;

      const aRemote = a.scope === 'key' ? 1 : 0;
      const bRemote = b.scope === 'key' ? 1 : 0;
      if (aRemote !== bRemote) return bRemote - aRemote;

      return a.name.localeCompare(b.name);
    });
  }, [peers, searchQuery, trustedIds]);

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
    event: React.DragEvent<HTMLElement>,
    groupKey: string,
  ): Promise<void> {
    event.preventDefault();
    setDraggingKey(null);
    const extracted = await extractFilesFromDrop(event.dataTransfer);
    if (extracted.length > 0) {
      onDropFilesOnPeer(groupKey, extracted);
    }
  }

  const selfNameControl = isEditingName ? (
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
        className="w-32 rounded-full border border-blue-500 bg-[var(--bg-surface-solid)] px-2.5 py-0.5 text-center font-mono text-[11px] text-[var(--text-primary)] focus:outline-none sm:w-40"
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
  );

  /* Crowded Network (9+ peers) or User-Selected Searchable Device Grid */
  if (isGridMode) {
    return (
      <section className="flex w-full max-w-[540px] shrink-0 flex-col gap-3 rounded-[24px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-sm backdrop-blur-md sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-solid)] text-blue-500">
              <SelfIcon className="h-4 w-4" />
            </div>
            {selfNameControl}
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              {peers.length} devices
            </span>
            {!isCrowded ? (
              <button
                type="button"
                onClick={() => setPreferredView('radar')}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Radar className="h-3.5 w-3.5 text-blue-500" />
                Radar
              </button>
            ) : null}
          </div>
        </div>

        {/* Instant Search Input */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search by codename, model, or OS..."
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] py-2 pl-9 pr-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {/* Scrollable Device Grid */}
        {sortedFilteredPeers.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border-strong)] py-8 text-center text-xs text-[var(--text-muted)]">
            No devices match &ldquo;{searchQuery}&rdquo;
          </p>
        ) : (
          <div className="grid max-h-[380px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {sortedFilteredPeers.map((peer) => {
              const isSelected = selectedPeerIds.includes(peer.id);
              const isTrusted = isTrustedPeer(peer, trustedIds);
              const groupKey = getGroupKey(peer);
              const isDragging = draggingKey === groupKey;
              const progress = getActiveProgress(peer);
              const isTransferring = typeof progress === 'number';
              const accent = getDeviceAccent(peer.name);

              const DeviceIcon =
                peer.deviceKind === 'mobile'
                  ? Smartphone
                  : peer.deviceKind === 'tablet'
                    ? Tablet
                    : Laptop;

              return (
                <div
                  key={groupKey}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDraggingKey(groupKey);
                  }}
                  onDragLeave={() => setDraggingKey(null)}
                  onDrop={(event) => void handlePeerDrop(event, groupKey)}
                  className={`relative flex items-center gap-3 rounded-2xl border p-3 transition-all ${
                    isDragging
                      ? 'border-blue-400 bg-blue-500/15'
                      : isSelected
                        ? 'border-blue-500 bg-blue-500/10 shadow-[0_0_0_2px_rgba(59,130,246,0.18)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-solid)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectPeer(groupKey)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <div
                      className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${accent.ring} ${accent.softBg} ${accent.text}`}
                    >
                      <DeviceIcon className="h-5 w-5" strokeWidth={1.7} />
                      {isMultiSelect && isSelected ? (
                        <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-slate-950">
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        </span>
                      ) : null}
                      {peer.scope === 'key' ? (
                        <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--bg-surface-solid)] text-blue-500 ring-1 ring-[var(--border-strong)]">
                          <KeyRound className="h-2.5 w-2.5" />
                        </span>
                      ) : null}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {peer.name}
                      </p>
                      <p className="truncate font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                        {isTransferring
                          ? `Sending · ${progress}%`
                          : getDeviceSubtitle(peer)}
                      </p>
                    </div>
                  </button>

                  {peer.deviceId ? (
                    <button
                      type="button"
                      onClick={() => onToggleTrust(peer)}
                      title={
                        isTrusted
                          ? 'Trusted device (auto-accepts incoming files)'
                          : 'Trust this device'
                      }
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors ${
                        isTrusted
                          ? 'bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25'
                          : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                    </button>
                  ) : null}

                  {isTransferring ? (
                    <div className="absolute inset-x-3 bottom-1 h-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        className="h-full rounded-full bg-blue-500 transition-all"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="relative my-3 aspect-square w-full max-w-[320px] shrink-0 sm:my-0 sm:max-w-[440px] lg:max-w-[540px]">
      {/* Optional List Toggle when 4–8 devices are connected */}
      {peers.length >= MANUAL_TOGGLE_THRESHOLD ? (
        <button
          type="button"
          onClick={() => setPreferredView('grid')}
          className="absolute right-0 top-0 z-30 inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-solid)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] shadow-sm transition-colors hover:bg-[var(--bg-hover)]"
        >
          <LayoutGrid className="h-3.5 w-3.5 text-blue-500" />
          List ({peers.length})
        </button>
      ) : null}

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
            key={getGroupKey(peer)}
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
          {selfNameControl}
        </div>
      </div>

      {/* Orbiting Discovered Peers — orb centered exactly at (point.x%, point.y%) */}
      {positionedPeers.map(({ peer, point }, index) => {
        const isSelected = selectedPeerIds.includes(peer.id);
        const isTrusted = isTrustedPeer(peer, trustedIds);
        const groupKey = getGroupKey(peer);
        const isDragging = draggingKey === groupKey;
        const progress = getActiveProgress(peer);
        const isTransferring = typeof progress === 'number';
        const accent = getDeviceAccent(peer.name);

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
            key={groupKey}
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
              onClick={() => onSelectPeer(groupKey)}
              onDragOver={(event) => {
                event.preventDefault();
                setDraggingKey(groupKey);
              }}
              onDragLeave={() => setDraggingKey(null)}
              onDrop={(event) => void handlePeerDrop(event, groupKey)}
              className={`group relative flex h-14 w-14 items-center justify-center rounded-full border bg-[var(--bg-surface-solid)] transition-all duration-200 hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:h-[68px] sm:w-[68px] ${
                isDragging
                  ? 'scale-110 border-blue-400 text-blue-500 shadow-[0_0_0_6px_rgba(59,130,246,0.22),0_0_36px_rgba(59,130,246,0.45)]'
                  : isSelected
                    ? 'border-blue-500 text-blue-500 shadow-[0_0_0_6px_rgba(59,130,246,0.16),0_0_30px_rgba(59,130,246,0.3)]'
                    : `${accent.ring} ${accent.text} hover:border-blue-400/70 hover:text-blue-500`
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
                onClick={() => onSelectPeer(groupKey)}
                className="flex max-w-[116px] items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] hover:text-blue-400 sm:max-w-[140px] sm:text-sm"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${accent.dot}`}
                />
                <span className="truncate">{peer.name}</span>
              </button>
              <span className="max-w-[130px] truncate font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                {isTransferring ? `${progress}%` : getDeviceSubtitle(peer)}
              </span>
              {peer.deviceId ? (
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
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
