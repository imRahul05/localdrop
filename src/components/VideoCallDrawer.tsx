'use client';

import { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Phone,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import {
  VIDEO_QUALITY_PRESETS,
  type VideoQualityPreset,
} from '@/lib/video-call';
import type { PeerDevice } from '@/types/signaling';

interface VideoCallDrawerProps {
  peers: PeerDevice[];
  activeKey: string | null;
  defaultQuality: VideoQualityPreset;
  onChangeQuality: (preset: VideoQualityPreset) => void;
  onStartCall: (peerId: string, quality: VideoQualityPreset) => void;
  onCreateCallLink: () => void;
  onClose: () => void;
}

const PRESET_LIST: VideoQualityPreset[] = [
  'audio',
  'saver',
  'balanced',
  'crisp',
];

export function VideoCallDrawer({
  peers,
  activeKey,
  defaultQuality,
  onChangeQuality,
  onStartCall,
  onCreateCallLink,
  onClose,
}: VideoCallDrawerProps) {
  const [isCopied, setIsCopied] = useState(false);

  const callInviteUrl =
    activeKey && typeof window !== 'undefined'
      ? `${window.location.origin}/?key=${encodeURIComponent(activeKey)}&call=1`
      : '';

  async function handleCopyCallLink(): Promise<void> {
    if (!callInviteUrl || !navigator.clipboard) return;
    await navigator.clipboard.writeText(callInviteUrl);
    setIsCopied(true);
    window.setTimeout(() => setIsCopied(false), 2000);
  }

  return (
    <section className="animate-float-in w-full rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface-solid)] p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-[var(--text-primary)]">
            <Video className="h-4 w-4 text-blue-500" />
            P2P Video Call
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Direct encrypted video &amp; audio with no central compression. Share
            a link or tap any connected device to call.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close video call panel"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Quality Selector */}
      <div className="mt-4">
        <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
          Call quality
        </p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {PRESET_LIST.map((presetId) => {
            const preset = VIDEO_QUALITY_PRESETS[presetId];
            const isSelected = defaultQuality === presetId;
            return (
              <button
                key={presetId}
                type="button"
                onClick={() => onChangeQuality(presetId)}
                className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                  isSelected
                    ? 'border-blue-500/50 bg-blue-500/15 text-blue-500'
                    : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <p className="text-xs font-semibold">{preset.shortLabel}</p>
                <p className="truncate text-[10px] text-[var(--text-muted)]">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Shareable Call Link */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/25 bg-blue-500/[0.05] px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link2 className="h-4 w-4 shrink-0 text-blue-500" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-primary)]">
              {activeKey ? `Call room ${activeKey}` : 'Invite anyone over internet'}
            </p>
            <p className="truncate text-[11px] text-[var(--text-muted)]">
              {activeKey
                ? 'Send this link — they click and join directly.'
                : 'Generate a 1-click room link (no account needed).'}
            </p>
          </div>
        </div>

        {activeKey ? (
          <button
            type="button"
            onClick={() => void handleCopyCallLink()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500"
          >
            {isCopied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Copied link
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy call link
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={onCreateCallLink}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Create call link
          </button>
        )}
      </div>

      {/* Connected Peers List */}
      <div className="mt-4">
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
          Connected devices ({peers.length})
        </p>
        {peers.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border-strong)] px-4 py-4 text-center text-xs text-[var(--text-muted)]">
            No devices in this room yet. Share the call link above or open
            LocalDrop on another device on your Wi-Fi.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {peers.map((peer) => (
              <div
                key={peer.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                    {peer.name}
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    {peer.os} · {peer.scope === 'key' ? 'Remote room' : 'Same Wi-Fi'}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onStartCall(peer.id, 'audio')}
                    title={`Audio call ${peer.name}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    <Phone className="h-3.5 w-3.5 text-emerald-500" />
                    <span className="hidden sm:inline">Audio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onStartCall(
                        peer.id,
                        defaultQuality === 'audio' ? 'balanced' : defaultQuality,
                      )
                    }
                    title={`Video call ${peer.name}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-500"
                  >
                    <Video className="h-3.5 w-3.5" />
                    Call
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
