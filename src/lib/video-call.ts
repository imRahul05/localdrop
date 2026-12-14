import {
  createVoiceIsolationPipeline,
  isVoiceIsolationSupported,
  type VoiceIsolationPipeline,
} from '@/lib/voice-isolation';
import type { ConnectionRoute } from '@/lib/webrtc';
import type {
  CallMediaMode,
  ClientCallControlPayload,
  ClientSignalPayload,
  IceCandidatePayload,
  IceServerConfig,
  ServerCallControlMessage,
  ServerSignalMessage,
} from '@/types/signaling';

export type VideoQualityPreset = 'audio' | 'saver' | 'balanced' | 'crisp';

export type CallPhase = 'idle' | 'ringing-incoming' | 'active';

export const MAX_CALL_PARTICIPANTS = 4;
const MAX_REMOTE_PEERS = MAX_CALL_PARTICIPANTS - 1;

export interface QualityPresetConfig {
  id: VideoQualityPreset;
  label: string;
  shortLabel: string;
  description: string;
  width: number;
  height: number;
  frameRate: number;
  maxBitrateBps: number;
}

export const VIDEO_QUALITY_PRESETS: Record<
  VideoQualityPreset,
  QualityPresetConfig
> = {
  audio: {
    id: 'audio',
    label: 'Audio Only',
    shortLabel: 'Audio',
    description: 'Voice only (~48 kbps)',
    width: 0,
    height: 0,
    frameRate: 0,
    maxBitrateBps: 0,
  },
  saver: {
    id: 'saver',
    label: 'Data Saver (360p)',
    shortLabel: '360p',
    description: 'Compressed (~400 kbps)',
    width: 640,
    height: 360,
    frameRate: 15,
    maxBitrateBps: 400_000,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced (720p)',
    shortLabel: '720p',
    description: 'Smooth HD (~1.5 Mbps)',
    width: 1280,
    height: 720,
    frameRate: 30,
    maxBitrateBps: 1_500_000,
  },
  crisp: {
    id: 'crisp',
    label: 'Crisp HD (1080p)',
    shortLabel: '1080p',
    description: 'Sharp P2P (~4.5 Mbps)',
    width: 1920,
    height: 1080,
    frameRate: 30,
    maxBitrateBps: 4_500_000,
  },
} as const;

export interface CallLiveStats {
  route: ConnectionRoute;
  resolution: string;
  fps: number;
  bitrateKbps: number;
  rttMs: number | null;
}

export interface CallParticipant {
  peerId: string;
  peerName: string;
  status: 'ringing' | 'connecting' | 'connected';
  isLocallyMuted: boolean;
  stream: MediaStream | null;
  stats: CallLiveStats;
}

export interface IncomingCallInvite {
  peerId: string;
  peerName: string;
  mode: CallMediaMode;
}

export interface VideoCallSnapshot {
  phase: CallPhase;
  incoming: IncomingCallInvite | null;
  participants: CallParticipant[];
  mode: CallMediaMode;
  quality: VideoQualityPreset;
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  isVoiceIsolationOn: boolean;
  isVoiceIsolationLoading: boolean;
  isVoiceIsolationSupported: boolean;
  facingMode: 'user' | 'environment';
  localStream: MediaStream | null;
  startedAt: number | null;
  isTurnRelayed: boolean;
  notice: string | null;
}

export interface VideoCallCallbacks {
  sendSignal: (payload: ClientSignalPayload) => void;
  sendCallControl: (payload: ClientCallControlPayload) => void;
  getPeerName: (peerId: string) => string;
  onStateChange: (snapshot: VideoCallSnapshot) => void;
}

export interface VideoCallController {
  updateIceServers: (servers: IceServerConfig[]) => void;
  openStudio: (
    quality?: VideoQualityPreset,
    ringPeerIds?: string[],
  ) => Promise<void>;
  joinRoomCall: (
    roomPeerIds: string[],
    quality?: VideoQualityPreset,
  ) => Promise<void>;
  ringPeer: (peerId: string) => void;
  removeParticipant: (peerId: string) => void;
  toggleRemoteMute: (peerId: string) => void;
  acceptIncomingCall: (
    quality?: VideoQualityPreset,
    roomPeerIds?: string[],
  ) => Promise<void>;
  declineIncomingCall: () => void;
  endCall: (notifyPeers?: boolean) => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  switchCamera: () => Promise<void>;
  setQuality: (preset: VideoQualityPreset) => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  toggleVoiceIsolation: () => Promise<void>;
  handleCallControl: (msg: ServerCallControlMessage) => Promise<void>;
  handleSignal: (msg: ServerSignalMessage) => Promise<void>;
  handlePeerLeft: (peerId: string) => void;
  clearNotice: () => void;
  destroy: () => void;
}

interface PeerConnectionEntry {
  peerId: string;
  pc: RTCPeerConnection;
  pendingIce: IceCandidatePayload[];
  lastBytesSample: number;
  lastSampleAt: number;
}

interface OutboundVideoStatReport {
  type: string;
  kind?: string;
  mediaType?: string;
  bytesSent?: number;
  framesPerSecond?: number;
  frameWidth?: number;
  frameHeight?: number;
}

interface InboundVideoStatReport {
  type: string;
  kind?: string;
  mediaType?: string;
  bytesReceived?: number;
  framesPerSecond?: number;
  frameWidth?: number;
  frameHeight?: number;
}

interface CandidateStatReport {
  id: string;
  candidateType?: string;
}

const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

const GROUP_PEER_MAX_BITRATE_BPS = 1_500_000;
const STALE_PENDING_TIMEOUT_MS = 30_000;

function getOrientationAwareDimensions(preset: QualityPresetConfig): {
  width: number;
  height: number;
} {
  if (
    typeof window !== 'undefined' &&
    window.innerHeight > window.innerWidth
  ) {
    return { width: preset.height, height: preset.width };
  }
  return { width: preset.width, height: preset.height };
}

function createInitialStats(): CallLiveStats {
  return {
    route: 'unknown',
    resolution: '',
    fps: 0,
    bitrateKbps: 0,
    rttMs: null,
  };
}

function createIdleSnapshot(notice: string | null = null): VideoCallSnapshot {
  return {
    phase: 'idle',
    incoming: null,
    participants: [],
    mode: 'video',
    quality: 'balanced',
    isMuted: false,
    isCameraOff: false,
    isScreenSharing: false,
    isVoiceIsolationOn: false,
    isVoiceIsolationLoading: false,
    isVoiceIsolationSupported: isVoiceIsolationSupported(),
    facingMode: 'user',
    localStream: null,
    startedAt: null,
    isTurnRelayed: false,
    notice,
  };
}

function formatMediaError(error: Error | null): string {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Camera & mic require HTTPS. Open your Railway HTTPS link to start a video call.';
  }
  const name = error?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera or microphone permission was denied. Allow access in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera or microphone was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera or microphone is already in use by another app.';
  }
  return error?.message || 'Unable to access camera or microphone.';
}

function resolveRouteFromStats(
  report: RTCStatsReport,
  localCandidateId: string,
  remoteCandidateId: string,
): ConnectionRoute {
  let route: ConnectionRoute = 'unknown';
  report.forEach((entry) => {
    if (entry.id === localCandidateId || entry.id === remoteCandidateId) {
      const cand = entry as CandidateStatReport;
      if (cand.candidateType === 'relay') {
        route = 'turn';
      } else if (route !== 'turn' && cand.candidateType === 'host') {
        route = 'lan';
      } else if (route === 'unknown' && cand.candidateType) {
        route = 'p2p';
      }
    }
  });
  return route;
}

export function createVideoCallController(
  callbacks: VideoCallCallbacks,
): VideoCallController {
  let rtcConfig: RTCConfiguration = DEFAULT_RTC_CONFIG;
  let state: VideoCallSnapshot = createIdleSnapshot();
  const peerConnections = new Map<string, PeerConnectionEntry>();
  const participantsMap = new Map<string, CallParticipant>();
  const pendingTimers = new Map<string, number>();
  let statsTimer: number | null = null;
  let rawAudioTrack: MediaStreamTrack | null = null;
  let voicePipeline: VoiceIsolationPipeline | null = null;
  let screenStream: MediaStream | null = null;
  let cameraTrackBeforeScreen: MediaStreamTrack | null = null;

  function syncParticipantsArray(): void {
    state.participants = Array.from(participantsMap.values()).map((item) => ({
      ...item,
      stats: { ...item.stats },
    }));
  }

  function emit(): void {
    syncParticipantsArray();
    callbacks.onStateChange({
      ...state,
      incoming: state.incoming ? { ...state.incoming } : null,
      participants: state.participants,
    });
  }

  function getActiveOutboundAudioTrack(): MediaStreamTrack | null {
    if (voicePipeline) {
      return voicePipeline.processedTrack;
    }
    return rawAudioTrack ?? state.localStream?.getAudioTracks()[0] ?? null;
  }

  function getActiveOutboundVideoTrack(): MediaStreamTrack | null {
    return state.localStream?.getVideoTracks()[0] ?? null;
  }

  function stopStatsPolling(): void {
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
  }

  function ensureStatsPolling(): void {
    if (statsTimer !== null) return;
    statsTimer = window.setInterval(() => {
      void collectAllStats();
    }, 2000);
  }

  function stopStreamTracks(stream: MediaStream | null): void {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }

  function clearPendingTimer(peerId: string): void {
    const timer = pendingTimers.get(peerId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingTimers.delete(peerId);
    }
  }

  function schedulePendingTimeout(peerId: string, label: string): void {
    clearPendingTimer(peerId);
    const timer = window.setTimeout(() => {
      pendingTimers.delete(peerId);
      const current = participantsMap.get(peerId);
      if (current && current.status !== 'connected') {
        const peerName = current.peerName;
        closePeerEntry(peerId);
        state.notice = `${peerName} ${label}`;
        emit();
      }
    }, STALE_PENDING_TIMEOUT_MS);
    pendingTimers.set(peerId, timer);
  }

  function closePeerEntry(peerId: string): void {
    clearPendingTimer(peerId);
    const entry = peerConnections.get(peerId);
    if (entry) {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
      peerConnections.delete(peerId);
    }
    participantsMap.delete(peerId);
  }

  function cleanupCall(notice: string | null = null): void {
    stopStatsPolling();
    if (voicePipeline) {
      voicePipeline.destroy();
      voicePipeline = null;
    }
    if (rawAudioTrack) {
      rawAudioTrack.stop();
      rawAudioTrack = null;
    }
    stopStreamTracks(screenStream);
    screenStream = null;
    if (cameraTrackBeforeScreen) {
      cameraTrackBeforeScreen.stop();
      cameraTrackBeforeScreen = null;
    }
    stopStreamTracks(state.localStream);

    for (const peerId of Array.from(peerConnections.keys())) {
      closePeerEntry(peerId);
    }
    participantsMap.clear();
    state = createIdleSnapshot(notice);
    emit();
  }

  async function acquireLocalMedia(
    quality: VideoQualityPreset,
    facingMode: 'user' | 'environment',
  ): Promise<MediaStream> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      throw new Error(formatMediaError(null));
    }

    const preset = VIDEO_QUALITY_PRESETS[quality];
    const dims = getOrientationAwareDimensions(preset);
    const constraints: MediaStreamConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video:
        quality === 'audio'
          ? false
          : {
              width: { ideal: dims.width },
              height: { ideal: dims.height },
              frameRate: { ideal: preset.frameRate, max: preset.frameRate },
              facingMode,
            },
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      rawAudioTrack = stream.getAudioTracks()[0] ?? null;
      return stream;
    } catch (err) {
      throw new Error(formatMediaError(err instanceof Error ? err : null));
    }
  }

  async function applyBitrateCapForPeer(
    entry: PeerConnectionEntry,
    quality: VideoQualityPreset,
  ): Promise<void> {
    const videoSender = entry.pc
      .getSenders()
      .find((sender) => sender.track?.kind === 'video');
    if (!videoSender) return;

    const preset = VIDEO_QUALITY_PRESETS[quality];
    let targetBitrate = preset.maxBitrateBps;

    // In 3–4 person mesh calls, keep per-peer upload sustainable on mobile
    if (peerConnections.size >= 2 && targetBitrate > GROUP_PEER_MAX_BITRATE_BPS) {
      targetBitrate = GROUP_PEER_MAX_BITRATE_BPS;
    }

    try {
      const params = videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (targetBitrate > 0) {
        params.encodings[0].maxBitrate = targetBitrate;
      }
      params.degradationPreference =
        quality === 'crisp'
          ? 'maintain-resolution'
          : quality === 'saver'
            ? 'maintain-framerate'
            : 'balanced';
      await videoSender.setParameters(params);
    } catch {
      // Some mobile browsers ignore degradationPreference or setParameters.
    }
  }

  async function applyBitrateCapToAll(): Promise<void> {
    await Promise.all(
      Array.from(peerConnections.values()).map((entry) =>
        applyBitrateCapForPeer(entry, state.quality),
      ),
    );
  }

  async function collectAllStats(): Promise<void> {
    if (peerConnections.size === 0) return;

    let anyTurnRelayed = false;

    for (const entry of peerConnections.values()) {
      const participant = participantsMap.get(entry.peerId);
      if (!participant) continue;

      try {
        const report = await entry.pc.getStats();
        let remoteCandidateId = '';
        let localCandidateId = '';
        let rttMs: number | null = null;
        let totalVideoBytes = 0;
        let resolution = '';
        let fps = 0;

        report.forEach((item) => {
          if (item.type === 'candidate-pair') {
            const pair = item as RTCIceCandidatePairStats;
            if (pair.state === 'succeeded' && pair.nominated) {
              remoteCandidateId = pair.remoteCandidateId ?? '';
              localCandidateId = pair.localCandidateId ?? '';
              if (typeof pair.currentRoundTripTime === 'number') {
                rttMs = Math.round(pair.currentRoundTripTime * 1000);
              }
            }
          }

          if (item.type === 'inbound-rtp') {
            const inbound = item as InboundVideoStatReport;
            if (inbound.kind === 'video' || inbound.mediaType === 'video') {
              totalVideoBytes += inbound.bytesReceived ?? 0;
              if (inbound.frameWidth && inbound.frameHeight) {
                resolution = `${inbound.frameWidth}×${inbound.frameHeight}`;
              }
              if (typeof inbound.framesPerSecond === 'number') {
                fps = Math.round(inbound.framesPerSecond);
              }
            }
          }

          if (item.type === 'outbound-rtp' && !resolution) {
            const outbound = item as OutboundVideoStatReport;
            if (outbound.kind === 'video' || outbound.mediaType === 'video') {
              if (outbound.frameWidth && outbound.frameHeight) {
                resolution = `${outbound.frameWidth}×${outbound.frameHeight}`;
              }
              if (typeof outbound.framesPerSecond === 'number' && fps === 0) {
                fps = Math.round(outbound.framesPerSecond);
              }
              if (totalVideoBytes === 0) {
                totalVideoBytes += outbound.bytesSent ?? 0;
              }
            }
          }
        });

        const route = resolveRouteFromStats(
          report,
          localCandidateId,
          remoteCandidateId,
        );

        const now = Date.now();
        let bitrateKbps = participant.stats.bitrateKbps;
        if (
          entry.lastSampleAt > 0 &&
          now > entry.lastSampleAt &&
          totalVideoBytes >= entry.lastBytesSample
        ) {
          const deltaBytes = totalVideoBytes - entry.lastBytesSample;
          const deltaSec = (now - entry.lastSampleAt) / 1000;
          bitrateKbps = Math.round((deltaBytes * 8) / (deltaSec * 1000));
        }
        entry.lastBytesSample = totalVideoBytes;
        entry.lastSampleAt = now;

        if (route === 'turn') {
          anyTurnRelayed = true;
        }

        participant.stats = {
          route,
          resolution,
          fps,
          bitrateKbps,
          rttMs,
        };
      } catch {
        // Ignore transient stats errors while renegotiating.
      }
    }

    state.isTurnRelayed = anyTurnRelayed;
    emit();
  }

  function ensureParticipantRecord(
    peerId: string,
    status: CallParticipant['status'],
  ): CallParticipant {
    const existing = participantsMap.get(peerId);
    if (existing) {
      existing.status = status;
      existing.peerName = callbacks.getPeerName(peerId);
      return existing;
    }
    const created: CallParticipant = {
      peerId,
      peerName: callbacks.getPeerName(peerId),
      status,
      isLocallyMuted: false,
      stream: null,
      stats: createInitialStats(),
    };
    participantsMap.set(peerId, created);
    return created;
  }

  function createOrGetPeerEntry(peerId: string): PeerConnectionEntry {
    const existing = peerConnections.get(peerId);
    if (existing && existing.pc.connectionState !== 'closed') {
      return existing;
    }

    const pc = new RTCPeerConnection(rtcConfig);
    const entry: PeerConnectionEntry = {
      peerId,
      pc,
      pendingIce: [],
      lastBytesSample: 0,
      lastSampleAt: 0,
    };
    peerConnections.set(peerId, entry);

    const participant = ensureParticipantRecord(peerId, 'connecting');
    const remoteMedia = new MediaStream();
    participant.stream = remoteMedia;

    const outboundStream = new MediaStream();
    const audioTrack = getActiveOutboundAudioTrack();
    const videoTrack = getActiveOutboundVideoTrack();
    if (audioTrack) {
      outboundStream.addTrack(audioTrack);
      pc.addTrack(audioTrack, outboundStream);
    }
    if (videoTrack) {
      outboundStream.addTrack(videoTrack);
      pc.addTrack(videoTrack, outboundStream);
    }

    pc.ontrack = (event) => {
      const target = participantsMap.get(peerId);
      if (!target) return;
      clearPendingTimer(peerId);
      const [stream] = event.streams;
      if (stream) {
        target.stream = stream;
      } else {
        remoteMedia.addTrack(event.track);
        target.stream = remoteMedia;
      }
      target.status = 'connected';
      state.startedAt = state.startedAt ?? Date.now();
      ensureStatsPolling();
      emit();
    };

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      callbacks.sendSignal({
        type: 'signal',
        targetId: peerId,
        channel: 'call',
        signalKind: 'ice',
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
          usernameFragment: event.candidate.usernameFragment ?? null,
        },
      });
    };

    pc.onconnectionstatechange = () => {
      const target = participantsMap.get(peerId);
      if (!target) return;

      if (pc.connectionState === 'connected') {
        clearPendingTimer(peerId);
        target.status = 'connected';
        state.startedAt = state.startedAt ?? Date.now();
        ensureStatsPolling();
        emit();
      } else if (pc.connectionState === 'disconnected') {
        if (typeof pc.restartIce === 'function') {
          pc.restartIce();
        }
        schedulePendingTimeout(peerId, 'connection timed out.');
      } else if (pc.connectionState === 'failed') {
        const peerName = target.peerName;
        closePeerEntry(peerId);
        state.notice = `${peerName} lost connection.`;
        emit();
      }
    };

    return entry;
  }

  async function flushPendingIce(entry: PeerConnectionEntry): Promise<void> {
    if (entry.pendingIce.length === 0) return;
    const queued = [...entry.pendingIce];
    entry.pendingIce = [];
    for (const candidate of queued) {
      await entry.pc.addIceCandidate(candidate).catch(() => undefined);
    }
  }

  async function sendOfferToPeer(peerId: string): Promise<void> {
    const entry = createOrGetPeerEntry(peerId);
    const offer = await entry.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
    });
    await entry.pc.setLocalDescription(offer);
    await applyBitrateCapForPeer(entry, state.quality);

    callbacks.sendSignal({
      type: 'signal',
      targetId: peerId,
      channel: 'call',
      signalKind: 'offer',
      sdp: offer.sdp,
    });
  }

  async function openStudio(
    quality: VideoQualityPreset = 'balanced',
    ringPeerIds: string[] = [],
  ): Promise<void> {
    if (state.phase === 'active') return;

    try {
      const localStream = await acquireLocalMedia(quality, 'user');
      const mode: CallMediaMode = quality === 'audio' ? 'audio' : 'video';

      state = {
        ...createIdleSnapshot(),
        phase: 'active',
        mode,
        quality,
        isCameraOff: mode === 'audio',
        localStream,
      };

      const targets = ringPeerIds.slice(0, MAX_REMOTE_PEERS);
      for (const peerId of targets) {
        ensureParticipantRecord(peerId, 'ringing');
        schedulePendingTimeout(peerId, 'did not answer.');
        callbacks.sendCallControl({
          type: 'call-control',
          targetId: peerId,
          action: 'call-ring',
          mode,
        });
      }

      emit();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to start call.';
      cleanupCall(message);
    }
  }

  async function joinRoomCall(
    roomPeerIds: string[],
    quality: VideoQualityPreset = 'balanced',
  ): Promise<void> {
    if (state.phase === 'active') return;

    try {
      const localStream = await acquireLocalMedia(quality, 'user');
      const mode: CallMediaMode = quality === 'audio' ? 'audio' : 'video';

      state = {
        ...createIdleSnapshot(),
        phase: 'active',
        mode,
        quality,
        isCameraOff: mode === 'audio',
        localStream,
      };

      const targets = roomPeerIds.slice(0, MAX_REMOTE_PEERS);
      for (const peerId of targets) {
        callbacks.sendCallControl({
          type: 'call-control',
          targetId: peerId,
          action: 'call-join',
          mode,
        });
      }

      emit();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to join call.';
      cleanupCall(message);
    }
  }

  function ringPeer(peerId: string): void {
    if (state.phase !== 'active') return;
    if (participantsMap.has(peerId)) return;
    if (participantsMap.size >= MAX_REMOTE_PEERS) {
      state.notice = `Group calls support up to ${MAX_CALL_PARTICIPANTS} participants.`;
      emit();
      return;
    }

    ensureParticipantRecord(peerId, 'ringing');
    schedulePendingTimeout(peerId, 'did not answer.');
    callbacks.sendCallControl({
      type: 'call-control',
      targetId: peerId,
      action: 'call-ring',
      mode: state.mode,
    });
    emit();
  }

  function removeParticipant(peerId: string): void {
    if (!participantsMap.has(peerId)) return;
    const peerName = participantsMap.get(peerId)?.peerName ?? 'Peer';
    callbacks.sendCallControl({
      type: 'call-control',
      targetId: peerId,
      action: 'call-end',
    });
    closePeerEntry(peerId);
    state.notice = `Removed ${peerName} from the call.`;
    emit();
  }

  function toggleRemoteMute(peerId: string): void {
    const participant = participantsMap.get(peerId);
    if (!participant) return;
    participant.isLocallyMuted = !participant.isLocallyMuted;
    emit();
  }

  async function acceptIncomingCall(
    quality?: VideoQualityPreset,
    roomPeerIds: string[] = [],
  ): Promise<void> {
    if (state.phase !== 'ringing-incoming' || !state.incoming) return;
    const inviter = state.incoming;
    const chosenQuality: VideoQualityPreset =
      quality ?? (inviter.mode === 'audio' ? 'audio' : 'balanced');

    try {
      const localStream = await acquireLocalMedia(chosenQuality, 'user');
      const mode: CallMediaMode = chosenQuality === 'audio' ? 'audio' : 'video';

      state = {
        ...createIdleSnapshot(),
        phase: 'active',
        mode,
        quality: chosenQuality,
        isCameraOff: chosenQuality === 'audio',
        localStream,
      };
      ensureParticipantRecord(inviter.peerId, 'connecting');
      emit();

      callbacks.sendCallControl({
        type: 'call-control',
        targetId: inviter.peerId,
        action: 'call-accept',
        mode,
      });

      // Also mesh with any other active peers already in the same call room
      for (const otherId of roomPeerIds) {
        if (otherId === inviter.peerId) continue;
        if (participantsMap.size >= MAX_REMOTE_PEERS) break;
        callbacks.sendCallControl({
          type: 'call-control',
          targetId: otherId,
          action: 'call-join',
          mode,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to accept call.';
      callbacks.sendCallControl({
        type: 'call-control',
        targetId: inviter.peerId,
        action: 'call-decline',
        reason: 'declined',
      });
      cleanupCall(message);
    }
  }

  function declineIncomingCall(): void {
    if (state.phase !== 'ringing-incoming' || !state.incoming) return;
    callbacks.sendCallControl({
      type: 'call-control',
      targetId: state.incoming.peerId,
      action: 'call-decline',
      reason: 'declined',
    });
    cleanupCall();
  }

  function endCall(notifyPeers = true): void {
    if (notifyPeers && state.phase === 'active') {
      for (const peerId of participantsMap.keys()) {
        callbacks.sendCallControl({
          type: 'call-control',
          targetId: peerId,
          action: 'call-end',
        });
      }
    }
    cleanupCall();
  }

  function toggleMute(): void {
    if (!state.localStream) return;
    const nextMuted = !state.isMuted;
    if (rawAudioTrack) {
      rawAudioTrack.enabled = !nextMuted;
    }
    if (voicePipeline) {
      voicePipeline.processedTrack.enabled = !nextMuted;
    }
    for (const track of state.localStream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    state.isMuted = nextMuted;
    emit();
  }

  async function replaceAudioTrackAcrossPeers(
    nextTrack: MediaStreamTrack,
  ): Promise<void> {
    await Promise.all(
      Array.from(peerConnections.values()).map(async (entry) => {
        const audioSender = entry.pc
          .getSenders()
          .find((sender) => sender.track?.kind === 'audio');
        if (audioSender) {
          await audioSender.replaceTrack(nextTrack);
        }
      }),
    );
  }

  async function replaceVideoTrackAcrossPeers(
    nextTrack: MediaStreamTrack,
    renegotiateIfMissing: boolean,
  ): Promise<void> {
    await Promise.all(
      Array.from(peerConnections.values()).map(async (entry) => {
        const videoSender = entry.pc
          .getSenders()
          .find((sender) => sender.track?.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(nextTrack);
        } else if (renegotiateIfMissing && state.localStream) {
          entry.pc.addTrack(nextTrack, state.localStream);
          await sendOfferToPeer(entry.peerId);
        }
      }),
    );
  }

  async function toggleVoiceIsolation(): Promise<void> {
    if (state.phase !== 'active' || state.isVoiceIsolationLoading) return;

    if (state.isVoiceIsolationOn) {
      if (rawAudioTrack) {
        rawAudioTrack.enabled = !state.isMuted;
        await replaceAudioTrackAcrossPeers(rawAudioTrack);
      }
      if (voicePipeline) {
        voicePipeline.destroy();
        voicePipeline = null;
      }
      state.isVoiceIsolationOn = false;
      emit();
      return;
    }

    if (!rawAudioTrack) {
      state.notice = 'No microphone track available for voice isolation.';
      emit();
      return;
    }

    state.isVoiceIsolationLoading = true;
    emit();

    try {
      const pipeline = await createVoiceIsolationPipeline(rawAudioTrack);
      pipeline.processedTrack.enabled = !state.isMuted;
      voicePipeline = pipeline;
      await replaceAudioTrackAcrossPeers(pipeline.processedTrack);
      state.isVoiceIsolationOn = true;
      state.isVoiceIsolationLoading = false;
      emit();
    } catch (err) {
      state.isVoiceIsolationLoading = false;
      state.isVoiceIsolationOn = false;
      state.notice =
        err instanceof Error
          ? err.message
          : 'Could not enable AI Voice Isolation on this device.';
      emit();
    }
  }

  async function toggleCamera(): Promise<void> {
    if (!state.localStream) return;
    const videoTracks = state.localStream.getVideoTracks();

    if (videoTracks.length > 0) {
      const nextOff = !state.isCameraOff;
      for (const track of videoTracks) {
        track.enabled = !nextOff;
      }
      state.isCameraOff = nextOff;
      emit();
      return;
    }

    try {
      const preset = VIDEO_QUALITY_PRESETS.balanced;
      const dims = getOrientationAwareDimensions(preset);
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: dims.width },
          height: { ideal: dims.height },
          frameRate: { ideal: preset.frameRate },
          facingMode: state.facingMode,
        },
      });
      const newTrack = camStream.getVideoTracks()[0];
      if (!newTrack) return;

      state.localStream.addTrack(newTrack);
      state.isCameraOff = false;
      state.mode = 'video';
      state.quality = 'balanced';

      await replaceVideoTrackAcrossPeers(newTrack, true);
      await applyBitrateCapToAll();
      emit();
    } catch (err) {
      state.notice = formatMediaError(err instanceof Error ? err : null);
      emit();
    }
  }

  async function switchCamera(): Promise<void> {
    if (!state.localStream || state.isScreenSharing) return;
    const nextFacing: 'user' | 'environment' =
      state.facingMode === 'user' ? 'environment' : 'user';
    const preset =
      VIDEO_QUALITY_PRESETS[
        state.quality === 'audio' ? 'balanced' : state.quality
      ];
    const dims = getOrientationAwareDimensions(preset);

    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: dims.width },
          height: { ideal: dims.height },
          frameRate: { ideal: preset.frameRate },
          facingMode: { exact: nextFacing },
        },
      });
      const newTrack = nextStream.getVideoTracks()[0];
      if (!newTrack) return;

      const oldTrack = state.localStream.getVideoTracks()[0];
      if (oldTrack) {
        state.localStream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      state.localStream.addTrack(newTrack);
      state.facingMode = nextFacing;
      state.isCameraOff = false;

      await replaceVideoTrackAcrossPeers(newTrack, false);
      emit();
    } catch {
      // Device likely has only one camera.
    }
  }

  async function setQuality(presetId: VideoQualityPreset): Promise<void> {
    state.quality = presetId;

    if (presetId === 'audio') {
      if (state.localStream) {
        for (const track of state.localStream.getVideoTracks()) {
          track.enabled = false;
        }
      }
      state.isCameraOff = true;
      emit();
      return;
    }

    const preset = VIDEO_QUALITY_PRESETS[presetId];
    const dims = getOrientationAwareDimensions(preset);
    const videoTrack = state.localStream?.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = true;
      state.isCameraOff = false;
      try {
        await videoTrack.applyConstraints({
          width: { ideal: dims.width },
          height: { ideal: dims.height },
          frameRate: { ideal: preset.frameRate, max: preset.frameRate },
        });
      } catch {
        // Fallback gracefully if camera doesn't support exact constraints.
      }
    } else if (state.localStream) {
      await toggleCamera();
    }

    await applyBitrateCapToAll();
    emit();
  }

  async function stopScreenShare(): Promise<void> {
    if (!state.isScreenSharing) return;
    stopStreamTracks(screenStream);
    screenStream = null;
    state.isScreenSharing = false;

    if (cameraTrackBeforeScreen && state.localStream) {
      const currentVideo = state.localStream.getVideoTracks()[0];
      if (currentVideo) {
        state.localStream.removeTrack(currentVideo);
      }
      state.localStream.addTrack(cameraTrackBeforeScreen);
      await replaceVideoTrackAcrossPeers(cameraTrackBeforeScreen, false);
      cameraTrackBeforeScreen = null;
    }
    emit();
  }

  async function toggleScreenShare(): Promise<void> {
    if (state.isScreenSharing) {
      await stopScreenShare();
      return;
    }
    if (
      !state.localStream ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      state.notice = 'Screen sharing is not supported in this browser.';
      emit();
      return;
    }

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: false,
      });
      const screenTrack = display.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStream = display;
      cameraTrackBeforeScreen = state.localStream.getVideoTracks()[0] ?? null;

      if (cameraTrackBeforeScreen) {
        state.localStream.removeTrack(cameraTrackBeforeScreen);
      }
      state.localStream.addTrack(screenTrack);
      state.isScreenSharing = true;
      state.isCameraOff = false;

      screenTrack.onended = () => {
        void stopScreenShare();
      };

      await replaceVideoTrackAcrossPeers(screenTrack, true);
      emit();
    } catch {
      // User cancelled screen picker.
    }
  }

  async function handleCallControl(
    msg: ServerCallControlMessage,
  ): Promise<void> {
    switch (msg.action) {
      case 'call-ring': {
        if (state.phase === 'active') {
          // Already in a call studio — connect directly if we have room!
          if (participantsMap.size < MAX_REMOTE_PEERS) {
            ensureParticipantRecord(msg.fromId, 'connecting');
            emit();
            callbacks.sendCallControl({
              type: 'call-control',
              targetId: msg.fromId,
              action: 'call-accept',
              mode: state.mode,
            });
          } else {
            callbacks.sendCallControl({
              type: 'call-control',
              targetId: msg.fromId,
              action: 'call-decline',
              reason: 'full',
            });
          }
          return;
        }

        if (state.phase !== 'idle') {
          callbacks.sendCallControl({
            type: 'call-control',
            targetId: msg.fromId,
            action: 'call-decline',
            reason: 'busy',
          });
          return;
        }

        state = {
          ...createIdleSnapshot(),
          phase: 'ringing-incoming',
          incoming: {
            peerId: msg.fromId,
            peerName: callbacks.getPeerName(msg.fromId),
            mode: msg.mode ?? 'video',
          },
          mode: msg.mode ?? 'video',
          quality: msg.mode === 'audio' ? 'audio' : 'balanced',
        };
        emit();
        break;
      }

      case 'call-accept': {
        if (state.phase !== 'active') return;
        if (
          !participantsMap.has(msg.fromId) &&
          participantsMap.size >= MAX_REMOTE_PEERS
        ) {
          callbacks.sendCallControl({
            type: 'call-control',
            targetId: msg.fromId,
            action: 'call-decline',
            reason: 'full',
          });
          return;
        }
        ensureParticipantRecord(msg.fromId, 'connecting');
        emit();
        await sendOfferToPeer(msg.fromId);
        break;
      }

      case 'call-join': {
        // Another peer clicked the invite link and joined the call room
        if (state.phase !== 'active') return;
        if (
          !participantsMap.has(msg.fromId) &&
          participantsMap.size >= MAX_REMOTE_PEERS
        ) {
          callbacks.sendCallControl({
            type: 'call-control',
            targetId: msg.fromId,
            action: 'call-decline',
            reason: 'full',
          });
          return;
        }
        ensureParticipantRecord(msg.fromId, 'connecting');
        emit();
        await sendOfferToPeer(msg.fromId);
        break;
      }

      case 'call-decline': {
        if (state.phase !== 'active') return;
        if (!participantsMap.has(msg.fromId) && msg.reason !== 'full') return;
        const peerName = callbacks.getPeerName(msg.fromId);
        closePeerEntry(msg.fromId);
        state.notice =
          msg.reason === 'full'
            ? `Call is full (max ${MAX_CALL_PARTICIPANTS} participants).`
            : msg.reason === 'busy'
              ? `${peerName} is currently in another call.`
              : `${peerName} declined the call.`;
        emit();
        break;
      }

      case 'call-end': {
        if (state.phase === 'ringing-incoming' && state.incoming?.peerId === msg.fromId) {
          cleanupCall(`${state.incoming.peerName} cancelled the call.`);
          return;
        }
        if (!participantsMap.has(msg.fromId)) return;
        const peerName = callbacks.getPeerName(msg.fromId);
        closePeerEntry(msg.fromId);
        state.notice = `${peerName} left the call.`;
        emit();
        break;
      }
    }
  }

  async function handleSignal(msg: ServerSignalMessage): Promise<void> {
    if (msg.channel !== 'call') return;
    if (state.phase !== 'active') return;

    if (msg.signalKind === 'offer' && msg.sdp) {
      if (
        !participantsMap.has(msg.fromId) &&
        participantsMap.size >= MAX_REMOTE_PEERS
      ) {
        return;
      }
      const entry = createOrGetPeerEntry(msg.fromId);
      await entry.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      await flushPendingIce(entry);
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      await applyBitrateCapForPeer(entry, state.quality);

      callbacks.sendSignal({
        type: 'signal',
        targetId: msg.fromId,
        channel: 'call',
        signalKind: 'answer',
        sdp: answer.sdp,
      });
      return;
    }

    if (msg.signalKind === 'answer' && msg.sdp) {
      const entry = peerConnections.get(msg.fromId);
      if (!entry) return;
      await entry.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      await flushPendingIce(entry);
      return;
    }

    if (msg.signalKind === 'ice' && msg.candidate) {
      const entry = peerConnections.get(msg.fromId);
      if (!entry || !entry.pc.remoteDescription) {
        if (entry) {
          entry.pendingIce.push(msg.candidate);
        }
        return;
      }
      await entry.pc.addIceCandidate(msg.candidate).catch(() => undefined);
    }
  }

  function handlePeerLeft(peerId: string): void {
    if (state.phase === 'ringing-incoming' && state.incoming?.peerId === peerId) {
      cleanupCall(`${state.incoming.peerName} disconnected.`);
      return;
    }
    if (participantsMap.has(peerId)) {
      const peerName = callbacks.getPeerName(peerId);
      closePeerEntry(peerId);
      state.notice = `${peerName} disconnected.`;
      emit();
    }
  }

  return {
    updateIceServers(servers: IceServerConfig[]): void {
      if (servers.length === 0) return;
      rtcConfig = {
        iceServers: servers.map((server) => ({
          urls: server.urls,
          username: server.username,
          credential: server.credential,
        })),
      };
    },
    openStudio,
    joinRoomCall,
    ringPeer,
    removeParticipant,
    toggleRemoteMute,
    acceptIncomingCall,
    declineIncomingCall,
    endCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    setQuality,
    toggleScreenShare,
    toggleVoiceIsolation,
    handleCallControl,
    handleSignal,
    handlePeerLeft,
    clearNotice(): void {
      if (state.notice) {
        state.notice = null;
        emit();
      }
    },
    destroy(): void {
      cleanupCall();
    },
  };
}
