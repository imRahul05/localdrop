'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  Check,
  Copy,
  Info,
  Loader2,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Paperclip,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  SlidersHorizontal,
  UserMinus,
  UserPlus,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { InCallSharePanel } from '@/components/InCallSharePanel';
import {
  MAX_CALL_PARTICIPANTS,
  VIDEO_QUALITY_PRESETS,
  type CallParticipant,
  type VideoCallSnapshot,
  type VideoQualityPreset,
} from '@/lib/video-call';
import type { ConnectionRoute, FileTransferItem } from '@/lib/webrtc';
import type { PeerDevice } from '@/types/signaling';

interface VideoCallModalProps {
  call: VideoCallSnapshot;
  availablePeers: PeerDevice[];
  activeKey: string | null;
  transfers: FileTransferItem[];
  onRingPeer: (peerId: string) => void;
  onRemoveParticipant: (peerId: string) => void;
  onToggleRemoteMute: (peerId: string) => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onSetQuality: (preset: VideoQualityPreset) => void;
  onToggleScreenShare: () => void;
  onToggleVoiceIsolation: () => void;
  onSendFiles: (peerIds: string[], files: File[]) => Promise<void>;
  onSendText: (peerIds: string[], text: string) => Promise<void>;
  onAcceptFile: (transferId: string) => void;
  onDeclineFile: (transferId: string) => void;
  onAcceptAllFiles: (transferIds: string[]) => void;
  onCancelTransfer: (transferId: string) => void;
  onEndCall: () => void;
}

interface RemoteVideoTileProps {
  participant: CallParticipant;
  isCompact: boolean;
  onToggleMute: (peerId: string) => void;
  onRemove: (peerId: string) => void;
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

function getInitials(name: string): string {
  const parts = (name || 'P').split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || 'P';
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
        label: 'Connecting',
        tone: 'border-white/15 bg-white/10 text-zinc-300',
      };
  }
}

function RemoteVideoTile({
  participant,
  isCompact,
  onToggleMute,
  onRemove,
}: RemoteVideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isFillMode, setIsFillMode] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== participant.stream) {
      el.srcObject = participant.stream;
    }
  }, [participant.stream]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = participant.isLocallyMuted;
  }, [participant.isLocallyMuted]);

  const hasVideo = Boolean(
    participant.stream &&
      participant.stream
        .getVideoTracks()
        .some((track) => track.readyState === 'live'),
  );
  const routeBadge = getRouteBadge(participant.stats.route);
  const bitrateLabel =
    participant.stats.bitrateKbps >= 1000
      ? `${(participant.stats.bitrateKbps / 1000).toFixed(1)} Mbps`
      : participant.stats.bitrateKbps > 0
        ? `${participant.stats.bitrateKbps} kbps`
        : '';

  return (
    <div
      className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-zinc-950 ${
        isCompact ? 'rounded-2xl border border-white/10' : ''
      }`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={participant.isLocallyMuted}
        className={`h-full w-full ${
          isFillMode ? 'object-cover' : 'object-contain'
        } transition-opacity duration-300 ${
          participant.status === 'connected' && hasVideo
            ? 'opacity-100'
            : 'opacity-0'
        }`}
      />

      {/* Per-Participant Controls (Fit/Fill, Mute, Remove) */}
      <div className="absolute right-3 top-3 z-20 flex items-center gap-1.5">
        {participant.status === 'connected' && hasVideo ? (
          <button
            type="button"
            onClick={() => setIsFillMode((prev) => !prev)}
            title={isFillMode ? 'Fit full video (no crop)' : 'Fill frame'}
            aria-label={isFillMode ? 'Fit full video' : 'Fill frame'}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-black/65 text-zinc-200 backdrop-blur-md transition-colors hover:bg-black/85"
          >
            {isFillMode ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        ) : null}

        {participant.status === 'connected' ? (
          <button
            type="button"
            onClick={() => onToggleMute(participant.peerId)}
            title={
              participant.isLocallyMuted
                ? `Unmute ${participant.peerName}`
                : `Mute ${participant.peerName}`
            }
            aria-label={
              participant.isLocallyMuted
                ? `Unmute ${participant.peerName}`
                : `Mute ${participant.peerName}`
            }
            className={`flex h-8 w-8 items-center justify-center rounded-xl border backdrop-blur-md transition-colors ${
              participant.isLocallyMuted
                ? 'border-rose-500/45 bg-rose-500/25 text-rose-200'
                : 'border-white/15 bg-black/65 text-zinc-200 hover:bg-black/85'
            }`}
          >
            {participant.isLocallyMuted ? (
              <VolumeX className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => onRemove(participant.peerId)}
          title={`Remove ${participant.peerName}`}
          aria-label={`Remove ${participant.peerName}`}
          className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-500/35 bg-black/65 text-rose-300 backdrop-blur-md transition-colors hover:bg-rose-600/35 hover:text-white"
        >
          <UserMinus className="h-3.5 w-3.5" />
        </button>
      </div>

      {participant.status !== 'connected' || !hasVideo ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center">
          <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-blue-500/40 bg-blue-500/15 font-display text-2xl font-semibold text-blue-200">
            {participant.status === 'ringing' ? (
              <span className="absolute inset-0 animate-ping rounded-full bg-blue-500/20" />
            ) : null}
            <span className="relative">{getInitials(participant.peerName)}</span>
          </div>
          <div>
            <p className="font-display text-base font-semibold text-white">
              {participant.peerName}
            </p>
            <p className="text-xs text-zinc-400">
              {participant.status === 'ringing'
                ? 'Ringing...'
                : participant.status === 'connecting'
                  ? 'Connecting P2P...'
                  : 'Audio active'}
            </p>
          </div>
        </div>
      ) : null}

      {/* Tile Overlay Labels */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="rounded-lg bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
            {participant.peerName}
          </span>
          {participant.isLocallyMuted ? (
            <span className="rounded-lg bg-rose-500/25 px-2 py-1 font-mono text-[10px] text-rose-200 backdrop-blur-md">
              Muted
            </span>
          ) : null}
        </div>

        {participant.status === 'connected' ? (
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] backdrop-blur-md ${routeBadge.tone}`}
            >
              <Wifi className="h-2.5 w-2.5" />
              {routeBadge.label}
            </span>
            {participant.stats.resolution ? (
              <span className="hidden rounded-full border border-white/15 bg-black/60 px-2 py-0.5 font-mono text-[10px] text-zinc-300 backdrop-blur-md sm:inline-block">
                {participant.stats.resolution}
                {bitrateLabel ? ` · ${bitrateLabel}` : ''}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function VideoCallModal({
  call,
  availablePeers,
  activeKey,
  transfers,
  onRingPeer,
  onRemoveParticipant,
  onToggleRemoteMute,
  onToggleMute,
  onToggleCamera,
  onSwitchCamera,
  onSetQuality,
  onToggleScreenShare,
  onToggleVoiceIsolation,
  onSendFiles,
  onSendText,
  onAcceptFile,
  onDeclineFile,
  onAcceptAllFiles,
  onCancelTransfer,
  onEndCall,
}: VideoCallModalProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showInviteMenu, setShowInviteMenu] = useState(false);
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [seenIncomingCount, setSeenIncomingCount] = useState(
    () => transfers.filter((item) => item.direction === 'receive').length,
  );
  const [isCopied, setIsCopied] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pendingIncomingFiles = transfers.filter(
    (item) =>
      item.itemKind === 'file' &&
      item.direction === 'receive' &&
      item.status === 'waiting-accept',
  );
  const totalIncomingCount = transfers.filter(
    (item) => item.direction === 'receive',
  ).length;
  const unreadIncomingCount = showSharePanel
    ? 0
    : Math.max(0, totalIncomingCount - seenIncomingCount);
  const badgeCount = Math.max(pendingIncomingFiles.length, unreadIncomingCount);
  const latestPendingFile = pendingIncomingFiles[0] ?? null;

  function handleToggleSharePanel(): void {
    setShowSharePanel((prev) => {
      const next = !prev;
      if (next) {
        setSeenIncomingCount(totalIncomingCount);
        setShowQualityMenu(false);
        setShowInviteMenu(false);
      }
      return next;
    });
  }

  const canScreenShare =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getDisplayMedia);

  const callInviteUrl =
    activeKey && typeof window !== 'undefined'
      ? `${window.location.origin}/?key=${encodeURIComponent(activeKey)}&call=1`
      : '';

  const totalCount = 1 + call.participants.length;
  const isGroupGrid = call.participants.length >= 2;
  const isWaitingRoom = call.participants.length === 0;
  const canAddMore = totalCount < MAX_CALL_PARTICIPANTS;

  const invitablePeers = availablePeers.filter(
    (peer) => !call.participants.some((part) => part.peerId === peer.id),
  );

  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;
    if (el.srcObject !== call.localStream) {
      el.srcObject = call.localStream;
    }
  }, [call.localStream, isGroupGrid, isWaitingRoom]);

  useEffect(() => {
    if (!call.startedAt) return;
    const startedAt = call.startedAt;
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [call.startedAt]);

  async function handleCopyInvite(): Promise<void> {
    if (!callInviteUrl || !navigator.clipboard) return;
    await navigator.clipboard.writeText(callInviteUrl);
    setIsCopied(true);
    window.setTimeout(() => setIsCopied(false), 2000);
  }

  const hasLocalVideo = Boolean(
    !call.isCameraOff &&
      call.localStream &&
      call.localStream
        .getVideoTracks()
        .some((track) => track.readyState === 'live' && track.enabled),
  );

  const localVideoEl = (
    <video
      ref={localVideoRef}
      autoPlay
      playsInline
      muted
      className={`h-full w-full object-cover ${
        call.facingMode === 'user' && !call.isScreenSharing ? '-scale-x-100' : ''
      } ${hasLocalVideo ? 'opacity-100' : 'opacity-0'}`}
    />
  );

  return (
    <div
      role="dialog"
      aria-label="Video call studio"
      className="fixed inset-0 z-50 flex flex-col bg-[#060911] text-white"
    >
      {/* Top Studio Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 font-mono text-[11px] text-zinc-100">
            <Users className="h-3.5 w-3.5 text-blue-400" />
            {totalCount}/{MAX_CALL_PARTICIPANTS}
          </span>

          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
            <Lock className="h-3 w-3" />
            E2E
          </span>

          {call.isVoiceIsolationOn ? (
            <span className="hidden items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] text-emerald-300 sm:inline-flex">
              <AudioWaveform className="h-3 w-3" />
              RNNoise AI
            </span>
          ) : null}

          {call.startedAt ? (
            <span className="font-mono text-xs text-zinc-300">
              {formatDuration(elapsedSec)}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {activeKey ? (
            <button
              type="button"
              onClick={() => void handleCopyInvite()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-500/40 bg-blue-600/25 px-3 py-1.5 text-xs font-semibold text-blue-200 transition-colors hover:bg-blue-600/40"
            >
              {isCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Link copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Call Link</span>
                  <span className="hidden font-mono text-[10px] text-blue-300/90 sm:inline">
                    ({activeKey})
                  </span>
                </>
              )}
            </button>
          ) : null}

          {canAddMore && invitablePeers.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setShowInviteMenu((prev) => !prev);
                setShowQualityMenu(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                showInviteMenu
                  ? 'border-blue-500/50 bg-blue-600/30 text-blue-200'
                  : 'border-white/15 bg-white/10 text-zinc-100 hover:bg-white/20'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Add</span>
              <span className="rounded-full bg-blue-500/30 px-1.5 font-mono text-[10px]">
                {invitablePeers.length}
              </span>
            </button>
          ) : null}
        </div>
      </header>

      {/* TURN Info Notice (Non-throttling) */}
      {call.isTurnRelayed ? (
        <div className="relative z-20 mx-auto mt-1 flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3.5 py-1 text-[11px] text-amber-200 backdrop-blur-md">
          <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            TURN relay active (strict ISP/mobile NAT) · full quality presets
            available
          </span>
        </div>
      ) : null}

      {/* Main Stage: Waiting Room / 1-on-1 / 2x2 Group Grid */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden p-2 sm:p-4">
        {isWaitingRoom ? (
          <div className="relative h-full w-full overflow-hidden rounded-2xl border border-white/10 bg-zinc-950">
            {localVideoEl}
            {!hasLocalVideo ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-400">
                <VideoOff className="h-10 w-10" />
                <span className="text-xs">Camera off</span>
              </div>
            ) : null}

            {/* Clean WhatsApp-style Instant Invite Overlay */}
            <div className="absolute inset-x-4 bottom-6 mx-auto max-w-md rounded-2xl border border-white/15 bg-black/75 p-4 text-center shadow-2xl backdrop-blur-xl">
              <p className="font-display text-sm font-semibold text-white">
                Call room ready · Share link or ring nearby
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Anyone who opens your link can join directly (up to{' '}
                {MAX_CALL_PARTICIPANTS} people, E2E encrypted).
              </p>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {activeKey ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied invite link
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy invite link ({activeKey})
                      </>
                    )}
                  </button>
                ) : null}

                {invitablePeers.slice(0, 3).map((peer) => (
                  <button
                    key={peer.id}
                    type="button"
                    onClick={() => onRingPeer(peer.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25"
                  >
                    <PhoneCall className="h-3.5 w-3.5" />
                    Ring {peer.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : isGroupGrid ? (
          /* 3–4 Person Responsive 2x2 Grid */
          <div className="grid h-full w-full grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
            {call.participants.map((participant) => (
              <RemoteVideoTile
                key={participant.peerId}
                participant={participant}
                isCompact
                onToggleMute={onToggleRemoteMute}
                onRemove={onRemoveParticipant}
              />
            ))}

            {/* Self Tile in 2x2 Grid */}
            <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-blue-500/35 bg-zinc-950">
              {localVideoEl}
              {!hasLocalVideo ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-zinc-400">
                  <VideoOff className="h-7 w-7" />
                  <span className="text-xs">Camera off</span>
                </div>
              ) : null}
              <span className="absolute bottom-3 left-3 rounded-lg bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
                {call.isScreenSharing ? 'You (Screen)' : 'You'}
              </span>
            </div>
          </div>
        ) : (
          /* 1-on-1 Classic Fullscreen + Local PiP */
          <div className="relative h-full w-full overflow-hidden rounded-2xl">
            <RemoteVideoTile
              participant={call.participants[0]}
              isCompact={false}
              onToggleMute={onToggleRemoteMute}
              onRemove={onRemoveParticipant}
            />

            <div className="absolute bottom-4 right-4 z-20 h-36 w-24 overflow-hidden rounded-2xl border border-white/20 bg-zinc-900 shadow-2xl sm:h-40 sm:w-56">
              {localVideoEl}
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
        )}
      </div>

      {/* In-Call Files & Chat Slide-Over Panel */}
      {showSharePanel ? (
        <InCallSharePanel
          participants={call.participants}
          transfers={transfers}
          onSendFiles={onSendFiles}
          onSendText={onSendText}
          onAcceptFile={onAcceptFile}
          onDeclineFile={onDeclineFile}
          onAcceptAllFiles={onAcceptAllFiles}
          onCancelTransfer={onCancelTransfer}
          onClose={() => {
            setSeenIncomingCount(totalIncomingCount);
            setShowSharePanel(false);
          }}
        />
      ) : null}

      {/* Bottom Floating Control Dock */}
      <footer className="relative z-30 flex flex-col items-center gap-2 px-3 pb-5 pt-2 sm:pb-6">
        {/* Compact Toast for Incoming File Offer while Share Panel is Closed */}
        {!showSharePanel && latestPendingFile ? (
          <div className="animate-float-in mb-1 flex w-full max-w-sm items-center justify-between gap-2.5 rounded-2xl border border-emerald-500/40 bg-zinc-950/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-xl">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white">
                {latestPendingFile.peerName} sent {latestPendingFile.fileName}
              </p>
              <p className="text-[10px] text-zinc-400">
                {pendingIncomingFiles.length > 1
                  ? `+${pendingIncomingFiles.length - 1} more waiting`
                  : 'Tap Accept or open Files & Chat'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleSharePanel}
                className="rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/20"
              >
                View
              </button>
              <button
                type="button"
                onClick={() => onAcceptFile(latestPendingFile.transferId)}
                className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
              >
                Accept
              </button>
            </div>
          </div>
        ) : null}
        {/* Add / Ring Peers Popover */}
        {showInviteMenu && invitablePeers.length > 0 ? (
          <div className="animate-float-in mb-1 w-full max-w-xs rounded-2xl border border-white/15 bg-zinc-950/95 p-2 shadow-2xl backdrop-blur-xl">
            <p className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
              Add to call ({totalCount}/{MAX_CALL_PARTICIPANTS})
            </p>
            <div className="flex flex-col gap-1">
              {invitablePeers.map((peer) => (
                <button
                  key={peer.id}
                  type="button"
                  onClick={() => {
                    onRingPeer(peer.id);
                    setShowInviteMenu(false);
                  }}
                  className="flex items-center justify-between rounded-xl px-3 py-2 text-left text-zinc-100 transition-colors hover:bg-white/10"
                >
                  <div>
                    <p className="text-xs font-semibold">{peer.name}</p>
                    <p className="text-[10px] text-zinc-400">{peer.os}</p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                    <PhoneCall className="h-3 w-3" />
                    Ring
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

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

        <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-white/15 bg-zinc-950/85 px-3 py-2.5 shadow-2xl backdrop-blur-xl sm:gap-2.5 sm:px-5">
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

          {call.isVoiceIsolationSupported ? (
            <button
              type="button"
              disabled={call.isVoiceIsolationLoading}
              onClick={onToggleVoiceIsolation}
              aria-label={
                call.isVoiceIsolationOn
                  ? 'Disable AI voice isolation'
                  : 'Enable AI voice isolation'
              }
              title="AI Voice Isolation (RNNoise)"
              className={`inline-flex h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
                call.isVoiceIsolationOn
                  ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/45'
                  : 'bg-white/10 text-zinc-100 hover:bg-white/20'
              }`}
            >
              {call.isVoiceIsolationLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <AudioWaveform className="h-4 w-4" />
              )}
              <span className="hidden sm:inline">
                {call.isVoiceIsolationOn ? 'Voice AI On' : 'Voice AI'}
              </span>
            </button>
          ) : null}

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
            onClick={handleToggleSharePanel}
            aria-label="Share files or chat"
            title="Files & Chat"
            className={`relative inline-flex h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
              showSharePanel
                ? 'bg-blue-600/30 text-blue-200 ring-1 ring-blue-500/50'
                : 'bg-white/10 text-zinc-100 hover:bg-white/20'
            }`}
          >
            <Paperclip className="h-4 w-4" />
            <span className="hidden sm:inline">Share</span>
            {badgeCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1 font-mono text-[10px] font-bold text-slate-950 shadow-[0_0_10px_rgba(16,185,129,0.65)]">
                {badgeCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowQualityMenu((prev) => !prev);
              setShowInviteMenu(false);
              setShowSharePanel(false);
            }}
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
