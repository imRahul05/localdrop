'use client';

import { Lock, Phone, PhoneOff, Video } from 'lucide-react';
import type { VideoQualityPreset } from '@/lib/video-call';
import type { CallMediaMode } from '@/types/signaling';

interface IncomingCallBannerProps {
  peerName: string;
  mode: CallMediaMode;
  onAccept: (quality: VideoQualityPreset) => void;
  onDecline: () => void;
}

export function IncomingCallBanner({
  peerName,
  mode,
  onAccept,
  onDecline,
}: IncomingCallBannerProps) {
  return (
    <div
      role="dialog"
      aria-label="Incoming call"
      className="animate-float-in fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[390px]"
    >
      <div className="overflow-hidden rounded-[22px] border border-emerald-500/45 bg-[var(--bg-surface-solid)] shadow-[0_24px_64px_rgba(0,0,0,0.6)] backdrop-blur-xl">
        <div className="flex items-center gap-3.5 px-4 py-4">
          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
            <span className="absolute inset-0 animate-ping rounded-2xl bg-emerald-500/20" />
            {mode === 'audio' ? (
              <Phone className="relative h-5 w-5" />
            ) : (
              <Video className="relative h-5 w-5" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-base font-semibold text-[var(--text-primary)]">
              {peerName}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <Lock className="h-3 w-3 text-emerald-400" />
              Incoming P2P {mode === 'audio' ? 'audio' : 'video'} call
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-4 py-3">
          <button
            type="button"
            onClick={onDecline}
            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/25"
          >
            <PhoneOff className="h-4 w-4" />
            Decline
          </button>

          {mode === 'video' ? (
            <button
              type="button"
              onClick={() => onAccept('audio')}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
              title="Accept with audio only"
            >
              <Phone className="h-3.5 w-3.5" />
              Audio
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => onAccept(mode === 'audio' ? 'audio' : 'balanced')}
            className="inline-flex h-10 flex-[1.3] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            {mode === 'audio' ? (
              <Phone className="h-4 w-4" />
            ) : (
              <Video className="h-4 w-4" />
            )}
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
