'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Lock,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  RefreshCw,
  SlidersHorizontal,
  Video,
  VideoOff,
  Wifi,
} from 'lucide-react';
import {
  VIDEO_QUALITY_PRESETS,
  type VideoCallSnapshot,
  type VideoQualityPreset,
} from '@/lib/video-call';
import type { ConnectionRoute } from '@/lib/webrtc';

interface VideoCallModalProps {
  call: VideoCallSnapshot;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onSetQuality: (preset: VideoQualityPreset) => void;
  onToggleScreenShare: () => void;
  onEndCall: () => void;
}

const QUALITY_ORDER: VideoQualityPreset[] = [
  'audio',
  'saver',
  'balanced',
  'crisp',
];

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getRouteBadge(route: ConnectionRoute): {
  label: string;
  tone: string;
} {
  switch (route) {
    case 'lan':
      return {
        label: 'Direct Wi-Fi',
        tone: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      };
    case 'p2p':
      return {
        label: 'Direct P2P',
        tone: 'border-blue-500/40 bg-blue-500/15 text-blue-300',
      };
    case 'turn':
      return {
        label: 'TURN Relayed',
        tone: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      };
    default:
      return {
        label: 'Negotiating',
        tone: 'border-white/15 bg-white/10 text-zinc-300',
      };
  }
}

export function VideoCallModal({
  call,
  onToggleMute,
  onToggleCamera,
  onSwitchCamera,
  onSetQuality,
  onToggleScreenShare,
  onEndCall,
}: VideoCallModalProps) {
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const canScreenShare =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getDisplayMedia);

  useEffect(() => {
    const el = remoteVideoRef.current;
    if (!el) return;
    if (el.srcObject !== call.remoteStream) {
      el.srcObject = call.remoteStream;
    }
  }, [call.remoteStream]);

  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;
    if (el.srcObject !== call.localStream) {
      el.srcObject = call.localStream;
    }
  }, [call.localStream]);

  useEffect(() => {
    if (!call.startedAt || call.phase !== 'connected') {
      return;
    }
    const startedAt = call.startedAt;
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [call.phase, call.startedAt]);

  const routeBadge = getRouteBadge(call.stats.route);
  const hasRemoteVideo = Boolean(
    call.remoteStream &&
      call.remoteStream
        .getVideoTracks()
        .some((track) => track.readyState === 'live'),
  );
  const hasLocalVideo = Boolean(
    !call.isCameraOff &&
      call.localStream &&
      call.localStream
        .getVideoTracks()
        .some((track) => track.readyState === 'live' && track.enabled),
  );

  const bitrateLabel =
    call.stats.bitrateKbps >= 1000
      ? `${(call.stats.bitrateKbps / 1000).toFixed(1)} Mbps`
      : call.stats.bitrateKbps > 0
        ? `${call.stats.bitrateKbps} kbps`
        : '';

  const initials = (call.peerName || 'P')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div
      role="dialog"
      aria-label="Video call"
      className="fixed inset-0 z-50 flex flex-col bg-[#060911] text-white"
    >
      {/* Top Studio Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/45 to-transparent px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/25 font-display text-sm font-semibold text-blue-300 ring-1 ring-blue-500/40">
            {initials || 'P'}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm font-semibold sm:text-base">
                {call.peerName}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2 py-0.5 font-mono text-[10px] text-zinc-200">
                <Lock className="h-2.5 w-2.5 text-emerald-400" />
                E2E
              </span>
            </div>
            <p className="font-mono text-[11px] text-zinc-400">
              {call.phase === 'ringing-outgoing'
                ? 'Ringing...'
                : call.phase === 'connecting'
                  ? 'Establishing direct P2P stream...'
                  : formatDuration(elapsedSec)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] ${routeBadge.tone}`}
          >
            <Wifi className="h-3 w-3" />
            {routeBadge.label}
          </span>

          {call.phase === 'connected' &&
          (call.stats.resolution || bitrateLabel) ? (
            <span className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-2.5 py-1 font-mono text-[11px] text-zinc-300 backdrop-blur-md sm:inline-flex">
              {call.stats.resolution ? <span>{call.stats.resolution}</span> : null}
              {call.stats.fps > 0 ? <span>· {call.stats.fps}fps</span> : null}
              {bitrateLabel ? <span>· {bitrateLabel}</span> : null}
              {call.stats.rttMs !== null ? (
                <span>· {call.stats.rttMs}ms</span>
              ) : null}
            </span>
          ) : null}
        </div>
      </header>

      {/* TURN Quota Guard Notice */}
      {call.isTurnBitrateGuarded ? (
        <div className="relative z-20 mx-auto mt-1 flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/15 px-3.5 py-1.5 text-[11px] text-amber-200 backdrop-blur-md">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            TURN relay active — capped at 900 kbps to protect relay bandwidth.
          </span>
        </div>
      ) : null}

      {/* Main Video Stage */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`h-full w-full object-contain transition-opacity duration-300 ${
            call.phase === 'connected' && hasRemoteVideo
              ? 'opacity-100'
              : 'opacity-0'
          }`}
        />

        {/* Placeholder while ringing / audio-only / remote camera off */}
        {call.phase !== 'connected' || !hasRemoteVideo ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
            <div className="relative flex h-24 w-24 items-center justify-center rounded-full border border-blue-500/40 bg-blue-500/15 font-display text-3xl font-semibold text-blue-200">
              {call.phase === 'ringing-outgoing' ? (
                <span className="absolute inset-0 animate-ping rounded-full bg-blue-500/20" />
              ) : null}
              <span className="relative">{initials || 'P'}</span>
            </div>
            <div className="space-y-1">
              <p className="font-display text-lg font-semibold text-white">
                {call.peerName}
              </p>
              <p className="text-xs text-zinc-400">
                {call.phase === 'ringing-outgoing'
                  ? 'Waiting for peer to accept...'
                  : call.phase === 'connecting'
                    ? 'Connecting peer-to-peer...'
                    : 'Connected · Audio active'}
              </p>
            </div>
          </div>
        ) : null}

        {/* Local Picture-in-Picture Preview */}
        <div className="absolute bottom-24 right-4 z-20 h-36 w-24 overflow-hidden rounded-2xl border border-white/20 bg-zinc-900 shadow-2xl sm:bottom-28 sm:right-6 sm:h-40 sm:w-56">
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            className={`h-full w-full object-cover ${
              call.facingMode === 'user' && !call.isScreenSharing
                ? '-scale-x-100'
                : ''
            } ${hasLocalVideo ? 'opacity-100' : 'opacity-0'}`}
          />
          {!hasLocalVideo ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-zinc-900/95 text-zinc-400">
              <VideoOff className="h-5 w-5" />
              <span className="text-[10px]">Camera off</span>
            </div>
          ) : null}
          <span className="absolute bottom-1.5 left-2 rounded-md bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
            {call.isScreenSharing ? 'Screen' : 'You'}
          </span>
        </div>
      </div>

      {/* Bottom Floating Control Dock */}
      <footer className="relative z-30 flex flex-col items-center gap-2 px-4 pb-5 pt-2 sm:pb-7">
        {/* Quality Popover */}
        {showQualityMenu ? (
          <div className="animate-float-in mb-1 w-full max-w-xs rounded-2xl border border-white/15 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-xl">
            <p className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
              Video Quality
            </p>
            <div className="flex flex-col gap-1">
              {QUALITY_ORDER.map((presetId) => {
                const preset = VIDEO_QUALITY_PRESETS[presetId];
                const isActive = call.quality === presetId;
                return (
                  <button
                    key={presetId}
                    type="button"
                    onClick={() => {
                      onSetQuality(presetId);
                      setShowQualityMenu(false);
                    }}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-left transition-colors ${
                      isActive
                        ? 'bg-blue-600/25 text-blue-300 ring-1 ring-blue-500/40'
                        : 'text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">{preset.label}</p>
                      <p className="text-[10px] text-zinc-400">
                        {preset.description}
                      </p>
                    </div>
                    {isActive ? (
                      <span className="h-2 w-2 rounded-full bg-blue-400" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-white/15 bg-zinc-950/85 px-3.5 py-2.5 shadow-2xl backdrop-blur-xl sm:gap-3 sm:px-5">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={call.isMuted ? 'Unmute microphone' : 'Mute microphone'}
            title={call.isMuted ? 'Unmute' : 'Mute'}
            className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
              call.isMuted
                ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/40'
                : 'bg-white/10 text-white hover:bg-white/20'
            }`}
          >
            {call.isMuted ? (
              <MicOff className="h-5 w-5" />
            ) : (
              <Mic className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleCamera}
            aria-label={call.isCameraOff ? 'Turn camera on' : 'Turn camera off'}
            title={call.isCameraOff ? 'Camera on' : 'Camera off'}
            className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
              call.isCameraOff
                ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/40'
                : 'bg-white/10 text-white hover:bg-white/20'
            }`}
          >
            {call.isCameraOff ? (
              <VideoOff className="h-5 w-5" />
            ) : (
              <Video className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            onClick={onSwitchCamera}
            aria-label="Flip camera"
            title="Flip camera"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <RefreshCw className="h-4 w-4" />
          </button>

          {canScreenShare ? (
            <button
              type="button"
              onClick={onToggleScreenShare}
              aria-label={
                call.isScreenSharing ? 'Stop screen share' : 'Share screen'
              }
              title={
                call.isScreenSharing ? 'Stop sharing screen' : 'Share screen'
              }
              className={`hidden h-11 w-11 items-center justify-center rounded-xl transition-colors sm:flex ${
                call.isScreenSharing
                  ? 'bg-blue-500/30 text-blue-300 ring-1 ring-blue-500/50'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {call.isScreenSharing ? (
                <MonitorOff className="h-5 w-5" />
              ) : (
                <Monitor className="h-5 w-5" />
              )}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setShowQualityMenu((prev) => !prev)}
            aria-label="Select video quality"
            title="Video quality"
            className={`inline-flex h-11 items-center gap-1.5 rounded-xl px-3 font-mono text-xs font-medium transition-colors ${
              showQualityMenu
                ? 'bg-blue-600/30 text-blue-200 ring-1 ring-blue-500/40'
                : 'bg-white/10 text-zinc-100 hover:bg-white/20'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>{VIDEO_QUALITY_PRESETS[call.quality].shortLabel}</span>
          </button>

          <button
            type="button"
            onClick={onEndCall}
            aria-label="End call"
            title="End call"
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
          >
            <PhoneOff className="h-4 w-4" />
            <span className="hidden sm:inline">End</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
