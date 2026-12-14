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

export type CallPhase =
  | 'idle'
  | 'ringing-outgoing'
  | 'ringing-incoming'
  | 'connecting'
  | 'connected';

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

export interface VideoCallSnapshot {
  phase: CallPhase;
  peerId: string | null;
  peerName: string;
  mode: CallMediaMode;
  quality: VideoQualityPreset;
  isMuted: boolean;
  isCameraOff: boolean;
  isScreenSharing: boolean;
  facingMode: 'user' | 'environment';
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  startedAt: number | null;
  stats: CallLiveStats;
  isTurnBitrateGuarded: boolean;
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
  startCall: (
    peerId: string,
    quality?: VideoQualityPreset,
  ) => Promise<void>;
  acceptIncomingCall: (quality?: VideoQualityPreset) => Promise<void>;
  declineIncomingCall: () => void;
  endCall: (notifyPeer?: boolean) => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  switchCamera: () => Promise<void>;
  setQuality: (preset: VideoQualityPreset) => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  handleCallControl: (msg: ServerCallControlMessage) => Promise<void>;
  handleSignal: (msg: ServerSignalMessage) => Promise<void>;
  handlePeerLeft: (peerId: string) => void;
  clearNotice: () => void;
  destroy: () => void;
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

const TURN_SAFE_MAX_BITRATE_BPS = 900_000;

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
    peerId: null,
    peerName: '',
    mode: 'video',
    quality: 'balanced',
    isMuted: false,
    isCameraOff: false,
    isScreenSharing: false,
    facingMode: 'user',
    localStream: null,
    remoteStream: null,
    startedAt: null,
    stats: createInitialStats(),
    isTurnBitrateGuarded: false,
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
  let pc: RTCPeerConnection | null = null;
  let pendingIce: IceCandidatePayload[] = [];
  let statsTimer: number | null = null;
  let lastBytesSample = 0;
  let lastSampleAt = 0;
  let screenStream: MediaStream | null = null;
  let cameraTrackBeforeScreen: MediaStreamTrack | null = null;

  function emit(): void {
    callbacks.onStateChange({
      ...state,
      stats: { ...state.stats },
    });
  }

  function stopStatsPolling(): void {
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
    lastBytesSample = 0;
    lastSampleAt = 0;
  }

  function stopStreamTracks(stream: MediaStream | null): void {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }

  function cleanupCall(notice: string | null = null): void {
    stopStatsPolling();
    stopStreamTracks(screenStream);
    screenStream = null;
    if (cameraTrackBeforeScreen) {
      cameraTrackBeforeScreen.stop();
      cameraTrackBeforeScreen = null;
    }
    stopStreamTracks(state.localStream);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
      pc = null;
    }
    pendingIce = [];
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
              width: { ideal: preset.width },
              height: { ideal: preset.height },
              frameRate: { ideal: preset.frameRate, max: preset.frameRate },
              facingMode,
            },
    };

    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      throw new Error(
        formatMediaError(err instanceof Error ? err : null),
      );
    }
  }

  async function applyBitrateCap(
    quality: VideoQualityPreset,
    forceTurnGuard: boolean,
  ): Promise<void> {
    if (!pc) return;
    const videoSender = pc
      .getSenders()
      .find((sender) => sender.track?.kind === 'video');
    if (!videoSender) return;

    const preset = VIDEO_QUALITY_PRESETS[quality];
    const targetBitrate =
      forceTurnGuard && preset.maxBitrateBps > TURN_SAFE_MAX_BITRATE_BPS
        ? TURN_SAFE_MAX_BITRATE_BPS
        : preset.maxBitrateBps;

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

  function startStatsPolling(): void {
    stopStatsPolling();
    statsTimer = window.setInterval(() => {
      void collectStats();
    }, 2000);
  }

  async function collectStats(): Promise<void> {
    if (!pc) return;
    try {
      const report = await pc.getStats();
      let remoteCandidateId = '';
      let localCandidateId = '';
      let rttMs: number | null = null;
      let totalVideoBytes = 0;
      let resolution = '';
      let fps = 0;

      report.forEach((entry) => {
        if (entry.type === 'candidate-pair') {
          const pair = entry as RTCIceCandidatePairStats;
          if (pair.state === 'succeeded' && pair.nominated) {
            remoteCandidateId = pair.remoteCandidateId ?? '';
            localCandidateId = pair.localCandidateId ?? '';
            if (typeof pair.currentRoundTripTime === 'number') {
              rttMs = Math.round(pair.currentRoundTripTime * 1000);
            }
          }
        }

        if (entry.type === 'inbound-rtp') {
          const inbound = entry as InboundVideoStatReport;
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

        if (entry.type === 'outbound-rtp' && !resolution) {
          const outbound = entry as OutboundVideoStatReport;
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
      let bitrateKbps = state.stats.bitrateKbps;
      if (lastSampleAt > 0 && now > lastSampleAt && totalVideoBytes >= lastBytesSample) {
        const deltaBytes = totalVideoBytes - lastBytesSample;
        const deltaSec = (now - lastSampleAt) / 1000;
        bitrateKbps = Math.round((deltaBytes * 8) / (deltaSec * 1000));
      }
      lastBytesSample = totalVideoBytes;
      lastSampleAt = now;

      const shouldGuardTurn = route === 'turn' && state.quality === 'crisp';
      if (shouldGuardTurn && !state.isTurnBitrateGuarded) {
        state.isTurnBitrateGuarded = true;
        void applyBitrateCap(state.quality, true);
      } else if (!shouldGuardTurn && state.isTurnBitrateGuarded) {
        state.isTurnBitrateGuarded = false;
        void applyBitrateCap(state.quality, false);
      }

      state.stats = {
        route,
        resolution,
        fps,
        bitrateKbps,
        rttMs,
      };
      emit();
    } catch {
      // Ignore transient stats errors while renegotiating.
    }
  }

  function createCallPeerConnection(peerId: string): RTCPeerConnection {
    if (pc && pc.connectionState !== 'closed') {
      return pc;
    }

    const nextPc = new RTCPeerConnection(rtcConfig);
    pc = nextPc;

    const remoteMedia = new MediaStream();
    state.remoteStream = remoteMedia;

    if (state.localStream) {
      for (const track of state.localStream.getTracks()) {
        nextPc.addTrack(track, state.localStream);
      }
    }

    nextPc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) {
        state.remoteStream = stream;
      } else {
        remoteMedia.addTrack(event.track);
        state.remoteStream = remoteMedia;
      }
      if (state.phase !== 'connected') {
        state.phase = 'connected';
        state.startedAt = state.startedAt ?? Date.now();
        startStatsPolling();
      }
      emit();
    };

    nextPc.onicecandidate = (event) => {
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

    nextPc.onconnectionstatechange = () => {
      if (nextPc.connectionState === 'connected') {
        state.phase = 'connected';
        state.startedAt = state.startedAt ?? Date.now();
        startStatsPolling();
        emit();
      } else if (nextPc.connectionState === 'disconnected') {
        if (typeof nextPc.restartIce === 'function') {
          nextPc.restartIce();
        }
      } else if (nextPc.connectionState === 'failed') {
        cleanupCall('Call connection dropped. Check your network and try again.');
      }
    };

    return nextPc;
  }

  async function flushPendingIce(targetPc: RTCPeerConnection): Promise<void> {
    if (pendingIce.length === 0) return;
    const queued = [...pendingIce];
    pendingIce = [];
    for (const candidate of queued) {
      await targetPc.addIceCandidate(candidate).catch(() => undefined);
    }
  }

  async function sendOfferToPeer(peerId: string): Promise<void> {
    const conn = createCallPeerConnection(peerId);
    const offer = await conn.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
    });
    await conn.setLocalDescription(offer);
    await applyBitrateCap(state.quality, state.isTurnBitrateGuarded);

    callbacks.sendSignal({
      type: 'signal',
      targetId: peerId,
      channel: 'call',
      signalKind: 'offer',
      sdp: offer.sdp,
    });
  }

  async function startCall(
    peerId: string,
    quality: VideoQualityPreset = 'balanced',
  ): Promise<void> {
    if (state.phase !== 'idle') return;

    try {
      const localStream = await acquireLocalMedia(quality, 'user');
      const mode: CallMediaMode = quality === 'audio' ? 'audio' : 'video';

      state = {
        ...createIdleSnapshot(),
        phase: 'ringing-outgoing',
        peerId,
        peerName: callbacks.getPeerName(peerId),
        mode,
        quality,
        isCameraOff: mode === 'audio',
        localStream,
      };
      emit();

      callbacks.sendCallControl({
        type: 'call-control',
        targetId: peerId,
        action: 'call-ring',
        mode,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to start call.';
      cleanupCall(message);
    }
  }

  async function acceptIncomingCall(
    quality?: VideoQualityPreset,
  ): Promise<void> {
    if (state.phase !== 'ringing-incoming' || !state.peerId) return;
    const peerId = state.peerId;
    const chosenQuality: VideoQualityPreset =
      quality ?? (state.mode === 'audio' ? 'audio' : 'balanced');

    try {
      const localStream = await acquireLocalMedia(chosenQuality, 'user');
      state.quality = chosenQuality;
      state.mode = chosenQuality === 'audio' ? 'audio' : 'video';
      state.isCameraOff = chosenQuality === 'audio';
      state.localStream = localStream;
      state.phase = 'connecting';
      emit();

      callbacks.sendCallControl({
        type: 'call-control',
        targetId: peerId,
        action: 'call-accept',
        mode: state.mode,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to accept call.';
      callbacks.sendCallControl({
        type: 'call-control',
        targetId: peerId,
        action: 'call-decline',
        reason: 'declined',
      });
      cleanupCall(message);
    }
  }

  function declineIncomingCall(): void {
    if (state.phase !== 'ringing-incoming' || !state.peerId) return;
    callbacks.sendCallControl({
      type: 'call-control',
      targetId: state.peerId,
      action: 'call-decline',
      reason: 'declined',
    });
    cleanupCall();
  }

  function endCall(notifyPeer = true): void {
    const peerId = state.peerId;
    if (notifyPeer && peerId && state.phase !== 'idle') {
      callbacks.sendCallControl({
        type: 'call-control',
        targetId: peerId,
        action: 'call-end',
      });
    }
    cleanupCall();
  }

  function toggleMute(): void {
    if (!state.localStream) return;
    const nextMuted = !state.isMuted;
    for (const track of state.localStream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    state.isMuted = nextMuted;
    emit();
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

    // Started in audio-only mode — upgrade to video live!
    try {
      const preset = VIDEO_QUALITY_PRESETS.balanced;
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: preset.width },
          height: { ideal: preset.height },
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

      if (pc && state.peerId) {
        const sender = pc
          .getSenders()
          .find((item) => item.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(newTrack);
        } else {
          pc.addTrack(newTrack, state.localStream);
          await sendOfferToPeer(state.peerId);
        }
        await applyBitrateCap(state.quality, state.isTurnBitrateGuarded);
      }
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
    const preset = VIDEO_QUALITY_PRESETS[
      state.quality === 'audio' ? 'balanced' : state.quality
    ];

    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: preset.width },
          height: { ideal: preset.height },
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

      const videoSender = pc
        ?.getSenders()
        .find((sender) => sender.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(newTrack);
      }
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
      state.isTurnBitrateGuarded = false;
      emit();
      return;
    }

    const preset = VIDEO_QUALITY_PRESETS[presetId];
    const videoTrack = state.localStream?.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = true;
      state.isCameraOff = false;
      try {
        await videoTrack.applyConstraints({
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: preset.frameRate, max: preset.frameRate },
        });
      } catch {
        // Fallback gracefully if camera doesn't support exact constraints.
      }
    } else if (state.localStream) {
      await toggleCamera();
    }

    const shouldGuard = state.stats.route === 'turn' && presetId === 'crisp';
    state.isTurnBitrateGuarded = shouldGuard;
    await applyBitrateCap(presetId, shouldGuard);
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
      const videoSender = pc
        ?.getSenders()
        .find((sender) => sender.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(cameraTrackBeforeScreen);
      }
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

      const videoSender = pc
        ?.getSenders()
        .find((sender) => sender.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(screenTrack);
      } else if (pc && state.peerId) {
        pc.addTrack(screenTrack, state.localStream);
        await sendOfferToPeer(state.peerId);
      }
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
          peerId: msg.fromId,
          peerName: callbacks.getPeerName(msg.fromId),
          mode: msg.mode ?? 'video',
          quality: msg.mode === 'audio' ? 'audio' : 'balanced',
        };
        emit();
        break;
      }

      case 'call-accept': {
        if (state.phase !== 'ringing-outgoing' || state.peerId !== msg.fromId) {
          return;
        }
        state.phase = 'connecting';
        emit();
        await sendOfferToPeer(msg.fromId);
        break;
      }

      case 'call-decline': {
        if (state.peerId !== msg.fromId) return;
        const peerName = state.peerName || 'Peer';
        const notice =
          msg.reason === 'busy'
            ? `${peerName} is currently in another call.`
            : `${peerName} declined the call.`;
        cleanupCall(notice);
        break;
      }

      case 'call-end': {
        if (state.peerId !== msg.fromId) return;
        const peerName = state.peerName || 'Peer';
        cleanupCall(`${peerName} ended the call.`);
        break;
      }
    }
  }

  async function handleSignal(msg: ServerSignalMessage): Promise<void> {
    if (msg.channel !== 'call') return;
    if (state.peerId && state.peerId !== msg.fromId) return;

    if (msg.signalKind === 'offer' && msg.sdp) {
      const conn = createCallPeerConnection(msg.fromId);
      await conn.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      await flushPendingIce(conn);
      const answer = await conn.createAnswer();
      await conn.setLocalDescription(answer);
      await applyBitrateCap(state.quality, state.isTurnBitrateGuarded);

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
      if (!pc) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      await flushPendingIce(pc);
      return;
    }

    if (msg.signalKind === 'ice' && msg.candidate) {
      if (!pc || !pc.remoteDescription) {
        pendingIce.push(msg.candidate);
        return;
      }
      await pc.addIceCandidate(msg.candidate).catch(() => undefined);
    }
  }

  function handlePeerLeft(peerId: string): void {
    if (state.peerId === peerId && state.phase !== 'idle') {
      const peerName = state.peerName || 'Peer';
      cleanupCall(`${peerName} disconnected.`);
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
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
    endCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    setQuality,
    toggleScreenShare,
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
