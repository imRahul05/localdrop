import {
  decryptChunk,
  deriveAesKey,
  encryptChunk,
  generateSaltBase64,
  isWebCryptoAvailable,
} from '@/lib/crypto';
import { createOpfsWriter, type OpfsFileWriter } from '@/lib/opfs';
import { generateFilePreview } from '@/lib/preview';
import type {
  ClientSignalPayload,
  IceCandidatePayload,
  IceServerConfig,
  ServerSignalMessage,
} from '@/types/signaling';

export type TransferDirection = 'send' | 'receive';

export type TransferItemKind = 'file' | 'text';

export type ConnectionRoute = 'lan' | 'p2p' | 'turn' | 'unknown';

export type TransferStatus =
  | 'waiting-accept'
  | 'transferring'
  | 'completed'
  | 'declined'
  | 'cancelled'
  | 'error';

export interface FileTransferItem {
  transferId: string;
  peerId: string;
  peerName: string;
  itemKind: TransferItemKind;
  direction: TransferDirection;
  fileName: string;
  fileSize: number;
  mimeType: string;
  progress: number;
  bytesTransferred: number;
  speedBps: number;
  status: TransferStatus;
  isAesEncrypted: boolean;
  isSwarm?: boolean;
  connectionRoute?: ConnectionRoute;
  textContent?: string;
  previewDataUrl?: string;
  downloadUrl?: string;
  errorMessage?: string;
}

interface FileOfferControl {
  kind: 'file-offer';
  transferId: string;
  swarmId?: string;
  swarmPeers?: string[];
  name: string;
  size: number;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
  saltBase64: string;
  isAesEncrypted: boolean;
  previewDataUrl?: string;
}

interface FileAcceptControl {
  kind: 'file-accept';
  transferId: string;
}

interface FileDeclineControl {
  kind: 'file-decline';
  transferId: string;
}

interface FileCancelControl {
  kind: 'file-cancel';
  transferId: string;
}

interface FileCompleteControl {
  kind: 'file-complete';
  transferId: string;
}

interface TextShareControl {
  kind: 'text-share';
  transferId: string;
  text: string;
}

interface SwarmChunkRequestControl {
  kind: 'swarm-chunk-request';
  transferId: string;
  missingIndices: number[];
}

type DataChannelControl =
  | FileOfferControl
  | FileAcceptControl
  | FileDeclineControl
  | FileCancelControl
  | FileCompleteControl
  | TextShareControl
  | SwarmChunkRequestControl;

interface OutgoingTransferState {
  transferId: string;
  peerId: string;
  file: File;
  chunkSize: number;
  totalChunks: number;
  aesKey: CryptoKey | null;
  isAesEncrypted: boolean;
  previewDataUrl?: string;
  startedAt: number;
  swarmGroupId?: string;
}

interface SwarmGroupState {
  swarmId: string;
  file: File;
  chunkSize: number;
  totalChunks: number;
  aesKey: CryptoKey | null;
  isAesEncrypted: boolean;
  previewDataUrl?: string;
  memberTransferIds: Map<string, string>;
  acceptedPeerIds: string[];
  isStreaming: boolean;
  startedAt: number;
}

interface IncomingTransferState {
  transferId: string;
  peerId: string;
  swarmId?: string;
  swarmPeers: string[];
  name: string;
  size: number;
  mimeType: string;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: (Uint8Array | undefined)[];
  receivedIndices: Set<number>;
  receivedBytes: number;
  opfsWriter: OpfsFileWriter | null;
  aesKey: CryptoKey | null;
  isAesEncrypted: boolean;
  previewDataUrl?: string;
  startedAt: number;
  lastChunkAt: number;
  stallTimer?: number;
  accepted: boolean;
  isCompleted: boolean;
}

export interface PeerTransferCallbacks {
  sendSignal: (payload: ClientSignalPayload) => void;
  getPeerName: (peerId: string) => string;
  getPairingPassphrase: () => string | null;
  /** True for a connection that is in this page's key room, so it holds the passphrase. */
  isKeyPeer: (peerId: string) => boolean;
  onTransferUpdate: (item: FileTransferItem) => void;
}

const DEFAULT_CHUNK_SIZE = 65_536;
const MAX_CHUNK_SIZE = 262_144;
const FRAME_OVERHEAD_BYTES = 128;
const BUFFER_HIGH_WATER = 4_194_304;
const TRANSFER_ID_LEN = 36;
const CHUNK_INDEX_LEN = 4;
const FRAME_HEADER_LEN = TRANSFER_ID_LEN + CHUNK_INDEX_LEN;
const SWARM_MIN_FILE_BYTES = 524_288;
const PROGRESS_THROTTLE_MS = 100;

const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

function createTransferUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const hex = '0123456789abcdef';
  let result = '';
  for (let i = 0; i < 36; i += 1) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      result += '-';
    } else {
      result += hex[Math.floor(Math.random() * 16)];
    }
  }
  return result;
}

function parseControlMessage(raw: string): DataChannelControl | null {
  try {
    const parsed = JSON.parse(raw) as DataChannelControl;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.kind !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export class PeerTransferManager {
  private connections = new Map<string, RTCPeerConnection>();
  private channels = new Map<string, RTCDataChannel>();
  private pendingIce = new Map<string, IceCandidatePayload[]>();
  private outgoing = new Map<string, OutgoingTransferState>();
  private incoming = new Map<string, IncomingTransferState>();
  private swarms = new Map<string, SwarmGroupState>();
  private swarmToIncomingId = new Map<string, string>();
  private peerRoutes = new Map<string, ConnectionRoute>();
  private lastProgressEmit = new Map<string, number>();
  private cancelledIds = new Set<string>();
  private rtcConfig: RTCConfiguration = DEFAULT_RTC_CONFIG;
  private callbacks: PeerTransferCallbacks;

  constructor(callbacks: PeerTransferCallbacks) {
    this.callbacks = callbacks;
  }

  public updateIceServers(servers: IceServerConfig[]): void {
    if (servers.length === 0) return;
    this.rtcConfig = {
      iceServers: servers.map((server) => ({
        urls: server.urls,
        username: server.username,
        credential: server.credential,
      })),
    };
  }

  /** The key encrypts only what goes to its holders: anyone else would save ciphertext. */
  private passphraseFor(peerId: string): string | null {
    return this.callbacks.isKeyPeer(peerId)
      ? this.callbacks.getPairingPassphrase()
      : null;
  }

  public async sendTextToPeers(
    peerIds: string[],
    text: string,
  ): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || peerIds.length === 0) return;

    await Promise.all(
      peerIds.map(async (peerId) => {
        const channel = await this.ensureChannel(peerId);
        const transferId = createTransferUuid();
        const msg: TextShareControl = {
          kind: 'text-share',
          transferId,
          text: trimmed,
        };
        channel.send(JSON.stringify(msg));

        this.callbacks.onTransferUpdate({
          transferId,
          peerId,
          peerName: this.callbacks.getPeerName(peerId),
          itemKind: 'text',
          direction: 'send',
          fileName: 'Text message',
          fileSize: new TextEncoder().encode(trimmed).length,
          mimeType: 'text/plain',
          progress: 100,
          bytesTransferred: trimmed.length,
          speedBps: 0,
          status: 'completed',
          isAesEncrypted: false,
          textContent: trimmed,
        });
      }),
    );
  }

  public async sendFilesToPeers(
    peerIds: string[],
    files: File[],
  ): Promise<void> {
    if (peerIds.length === 0 || files.length === 0) return;

    if (peerIds.length === 1) {
      await this.sendFilesToPeer(peerIds[0], files);
      return;
    }

    // A swarm shares one AES key and relays between its members, so key holders and others
    // are sent to as separate groups.
    const keyed = peerIds.filter((id) => this.passphraseFor(id) !== null);
    if (keyed.length > 0 && keyed.length < peerIds.length) {
      await Promise.all([
        this.sendFilesToPeers(keyed, files),
        this.sendFilesToPeers(
          peerIds.filter((id) => !keyed.includes(id)),
          files,
        ),
      ]);
      return;
    }
    const passphrase = this.passphraseFor(peerIds[0]);

    const channels = await Promise.all(
      peerIds.map((peerId) => this.ensureChannel(peerId)),
    );

    const canAes = Boolean(passphrase && isWebCryptoAvailable());

    for (const file of files) {
      const useSwarm = file.size >= SWARM_MIN_FILE_BYTES;
      if (!useSwarm) {
        await Promise.all(
          peerIds.map((peerId) => this.sendFilesToPeer(peerId, [file])),
        );
        continue;
      }

      const swarmId = createTransferUuid();
      const chunkSize = Math.min(
        ...peerIds.map((id) => this.getEffectiveChunkSize(id)),
      );
      const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
      const saltBase64 = canAes ? generateSaltBase64() : '';
      const aesKey =
        canAes && passphrase ? await deriveAesKey(passphrase, saltBase64) : null;
      const previewDataUrl = await generateFilePreview(file);

      const swarmState: SwarmGroupState = {
        swarmId,
        file,
        chunkSize,
        totalChunks,
        aesKey,
        isAesEncrypted: Boolean(aesKey),
        previewDataUrl,
        memberTransferIds: new Map<string, string>(),
        acceptedPeerIds: [],
        isStreaming: false,
        startedAt: Date.now(),
      };
      this.swarms.set(swarmId, swarmState);

      peerIds.forEach((peerId, index) => {
        const transferId = createTransferUuid();
        swarmState.memberTransferIds.set(peerId, transferId);

        this.outgoing.set(transferId, {
          transferId,
          peerId,
          file,
          chunkSize,
          totalChunks,
          aesKey,
          isAesEncrypted: Boolean(aesKey),
          previewDataUrl,
          startedAt: Date.now(),
          swarmGroupId: swarmId,
        });

        this.callbacks.onTransferUpdate({
          transferId,
          peerId,
          peerName: this.callbacks.getPeerName(peerId),
          itemKind: 'file',
          direction: 'send',
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || 'application/octet-stream',
          progress: 0,
          bytesTransferred: 0,
          speedBps: 0,
          status: 'waiting-accept',
          isAesEncrypted: Boolean(aesKey),
          isSwarm: true,
          previewDataUrl,
        });

        const offerMsg: FileOfferControl = {
          kind: 'file-offer',
          transferId,
          swarmId,
          swarmPeers: peerIds.filter((id) => id !== peerId),
          name: file.name,
          size: file.size,
          mimeType: file.type || 'application/octet-stream',
          chunkSize,
          totalChunks,
          saltBase64,
          isAesEncrypted: Boolean(aesKey),
          previewDataUrl,
        };
        channels[index].send(JSON.stringify(offerMsg));
      });
    }
  }

  public async sendFilesToPeer(peerId: string, files: File[]): Promise<void> {
    const passphrase = this.passphraseFor(peerId);
    const channel = await this.ensureChannel(peerId);
    const chunkSize = this.getEffectiveChunkSize(peerId);
    const canAes = Boolean(passphrase && isWebCryptoAvailable());

    for (const file of files) {
      const transferId = createTransferUuid();
      const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
      const saltBase64 = canAes ? generateSaltBase64() : '';
      const aesKey =
        canAes && passphrase ? await deriveAesKey(passphrase, saltBase64) : null;
      const previewDataUrl = await generateFilePreview(file);

      const state: OutgoingTransferState = {
        transferId,
        peerId,
        file,
        chunkSize,
        totalChunks,
        aesKey,
        isAesEncrypted: Boolean(aesKey),
        previewDataUrl,
        startedAt: Date.now(),
      };
      this.outgoing.set(transferId, state);

      this.callbacks.onTransferUpdate({
        transferId,
        peerId,
        peerName: this.callbacks.getPeerName(peerId),
        itemKind: 'file',
        direction: 'send',
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'application/octet-stream',
        progress: 0,
        bytesTransferred: 0,
        speedBps: 0,
        status: 'waiting-accept',
        isAesEncrypted: state.isAesEncrypted,
        previewDataUrl,
      });

      const offerMsg: FileOfferControl = {
        kind: 'file-offer',
        transferId,
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        chunkSize,
        totalChunks,
        saltBase64,
        isAesEncrypted: state.isAesEncrypted,
        previewDataUrl,
      };
      channel.send(JSON.stringify(offerMsg));
    }
  }

  public acceptManyIncoming(transferIds: string[]): void {
    for (const id of transferIds) {
      this.acceptIncomingTransfer(id);
    }
  }

  public declineManyIncoming(transferIds: string[]): void {
    for (const id of transferIds) {
      this.declineIncomingTransfer(id);
    }
  }

  public acceptIncomingTransfer(transferId: string): void {
    const state = this.incoming.get(transferId);
    if (!state) return;
    const channel = this.channels.get(state.peerId);
    if (!channel || channel.readyState !== 'open') return;

    state.accepted = true;
    state.startedAt = Date.now();

    void this.prepareIncomingAndAccept(state, channel);
  }

  private async prepareIncomingAndAccept(
    state: IncomingTransferState,
    channel: RTCDataChannel,
  ): Promise<void> {
    if (state.size > 0) {
      state.opfsWriter = await createOpfsWriter(state.transferId);
    }

    if (state.swarmId && state.swarmPeers.length > 0) {
      await Promise.all(
        state.swarmPeers.map((swarmPeerId) =>
          this.ensureChannel(swarmPeerId).catch(() => null),
        ),
      );
    }

    const route = await this.inspectConnectionRoute(state.peerId);
    state.lastChunkAt = Date.now();

    if (state.swarmId && state.totalChunks > 0) {
      state.stallTimer = window.setInterval(() => {
        if (
          state.isCompleted ||
          this.cancelledIds.has(state.transferId) ||
          Date.now() - state.lastChunkAt < 4000
        ) {
          return;
        }
        const missingIndices: number[] = [];
        for (let idx = 0; idx < state.totalChunks; idx += 1) {
          if (!state.receivedIndices.has(idx)) {
            missingIndices.push(idx);
            if (missingIndices.length >= 32) break;
          }
        }
        if (missingIndices.length > 0 && channel.readyState === 'open') {
          const req: SwarmChunkRequestControl = {
            kind: 'swarm-chunk-request',
            transferId: state.transferId,
            missingIndices,
          };
          channel.send(JSON.stringify(req));
          state.lastChunkAt = Date.now();
        }
      }, 3000);
    }

    const acceptMsg: FileAcceptControl = {
      kind: 'file-accept',
      transferId: state.transferId,
    };
    channel.send(JSON.stringify(acceptMsg));

    this.callbacks.onTransferUpdate({
      transferId: state.transferId,
      peerId: state.peerId,
      peerName: this.callbacks.getPeerName(state.peerId),
      itemKind: 'file',
      direction: 'receive',
      fileName: state.name,
      fileSize: state.size,
      mimeType: state.mimeType,
      progress: 0,
      bytesTransferred: 0,
      speedBps: 0,
      status: 'transferring',
      isAesEncrypted: state.isAesEncrypted,
      isSwarm: Boolean(state.swarmId),
      connectionRoute: route,
      previewDataUrl: state.previewDataUrl,
    });
  }

  public declineIncomingTransfer(transferId: string): void {
    const state = this.incoming.get(transferId);
    if (!state) return;
    const channel = this.channels.get(state.peerId);
    if (channel && channel.readyState === 'open') {
      const declineMsg: FileDeclineControl = {
        kind: 'file-decline',
        transferId,
      };
      channel.send(JSON.stringify(declineMsg));
    }

    this.callbacks.onTransferUpdate({
      transferId,
      peerId: state.peerId,
      peerName: this.callbacks.getPeerName(state.peerId),
      itemKind: 'file',
      direction: 'receive',
      fileName: state.name,
      fileSize: state.size,
      mimeType: state.mimeType,
      progress: 0,
      bytesTransferred: 0,
      speedBps: 0,
      status: 'declined',
      isAesEncrypted: state.isAesEncrypted,
      previewDataUrl: state.previewDataUrl,
    });

    if (state.swarmId) {
      this.swarmToIncomingId.delete(state.swarmId);
    }
    this.incoming.delete(transferId);
  }

  public cancelTransfer(transferId: string): void {
    this.cancelledIds.add(transferId);

    const out = this.outgoing.get(transferId);
    if (out) {
      const channel = this.channels.get(out.peerId);
      if (channel && channel.readyState === 'open') {
        const cancelMsg: FileCancelControl = {
          kind: 'file-cancel',
          transferId,
        };
        channel.send(JSON.stringify(cancelMsg));
      }
      this.callbacks.onTransferUpdate({
        transferId,
        peerId: out.peerId,
        peerName: this.callbacks.getPeerName(out.peerId),
        itemKind: 'file',
        direction: 'send',
        fileName: out.file.name,
        fileSize: out.file.size,
        mimeType: out.file.type || 'application/octet-stream',
        progress: 0,
        bytesTransferred: 0,
        speedBps: 0,
        status: 'cancelled',
        isAesEncrypted: out.isAesEncrypted,
        previewDataUrl: out.previewDataUrl,
      });
      this.outgoing.delete(transferId);
      return;
    }

    const inc = this.incoming.get(transferId);
    if (inc) {
      const channel = this.channels.get(inc.peerId);
      if (channel && channel.readyState === 'open') {
        const cancelMsg: FileCancelControl = {
          kind: 'file-cancel',
          transferId,
        };
        channel.send(JSON.stringify(cancelMsg));
      }
      void inc.opfsWriter?.abort();
      if (inc.swarmId) {
        this.swarmToIncomingId.delete(inc.swarmId);
      }
      this.callbacks.onTransferUpdate({
        transferId,
        peerId: inc.peerId,
        peerName: this.callbacks.getPeerName(inc.peerId),
        itemKind: 'file',
        direction: 'receive',
        fileName: inc.name,
        fileSize: inc.size,
        mimeType: inc.mimeType,
        progress: 0,
        bytesTransferred: inc.receivedBytes,
        speedBps: 0,
        status: 'cancelled',
        isAesEncrypted: inc.isAesEncrypted,
        previewDataUrl: inc.previewDataUrl,
      });
      this.incoming.delete(transferId);
    }
  }

  public async handleSignal(msg: ServerSignalMessage): Promise<void> {
    const { fromId, signalKind } = msg;

    if (signalKind === 'offer' && msg.sdp) {
      const pc = this.createPeerConnection(fromId);
      await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      await this.flushPendingIce(fromId, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.callbacks.sendSignal({
        type: 'signal',
        targetId: fromId,
        signalKind: 'answer',
        sdp: answer.sdp,
      });
      return;
    }

    if (signalKind === 'answer' && msg.sdp) {
      const pc = this.connections.get(fromId);
      if (!pc) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      await this.flushPendingIce(fromId, pc);
      return;
    }

    if (signalKind === 'ice' && msg.candidate) {
      const pc = this.connections.get(fromId);
      if (!pc || !pc.remoteDescription) {
        const list = this.pendingIce.get(fromId) ?? [];
        list.push(msg.candidate);
        this.pendingIce.set(fromId, list);
        return;
      }
      await pc.addIceCandidate(msg.candidate);
    }
  }

  public closePeer(peerId: string): void {
    const channel = this.channels.get(peerId);
    if (channel) {
      channel.close();
      this.channels.delete(peerId);
    }
    const pc = this.connections.get(peerId);
    if (pc) {
      pc.close();
      this.connections.delete(peerId);
    }
    this.pendingIce.delete(peerId);
  }

  public closeAll(): void {
    for (const inc of this.incoming.values()) {
      if (inc.stallTimer !== undefined) {
        window.clearInterval(inc.stallTimer);
      }
    }
    for (const peerId of Array.from(this.connections.keys())) {
      this.closePeer(peerId);
    }
  }

  private async inspectConnectionRoute(peerId: string): Promise<ConnectionRoute> {
    const cached = this.peerRoutes.get(peerId);
    if (cached && cached !== 'unknown') return cached;

    const pc = this.connections.get(peerId);
    if (!pc) return 'unknown';

    try {
      const stats = await pc.getStats();
      let remoteCandidateId = '';
      let localCandidateId = '';

      stats.forEach((report) => {
        if (report.type === 'candidate-pair') {
          const pair = report as RTCIceCandidatePairStats;
          if (pair.state === 'succeeded' && pair.nominated) {
            remoteCandidateId = pair.remoteCandidateId ?? '';
            localCandidateId = pair.localCandidateId ?? '';
          }
        }
      });

      let route: ConnectionRoute = 'unknown';
      stats.forEach((report) => {
        if (report.id === localCandidateId || report.id === remoteCandidateId) {
          const cand = report as {
            candidateType?: string;
            address?: string;
          };
          if (cand.candidateType === 'relay') {
            route = 'turn';
          } else if (route !== 'turn' && cand.candidateType === 'host') {
            route = 'lan';
          } else if (route === 'unknown' && cand.candidateType) {
            route = 'p2p';
          }
        }
      });

      this.peerRoutes.set(peerId, route);
      return route;
    } catch {
      return 'unknown';
    }
  }

  private async ensureChannel(peerId: string): Promise<RTCDataChannel> {
    const existing = this.channels.get(peerId);
    if (existing && existing.readyState === 'open') {
      return existing;
    }

    const pc = this.createPeerConnection(peerId);
    const channel = pc.createDataChannel('localdrop-files', { ordered: true });
    this.attachChannelHandlers(peerId, channel);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    this.callbacks.sendSignal({
      type: 'signal',
      targetId: peerId,
      signalKind: 'offer',
      sdp: offer.sdp,
    });

    return new Promise<RTCDataChannel>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('Connection timed out while pairing with device.'));
      }, 20_000);

      channel.addEventListener('open', () => {
        window.clearTimeout(timeout);
        resolve(channel);
      });

      channel.addEventListener('error', () => {
        window.clearTimeout(timeout);
        reject(new Error('Failed to open direct P2P channel.'));
      });
    });
  }

  private createPeerConnection(peerId: string): RTCPeerConnection {
    const existing = this.connections.get(peerId);
    if (existing && existing.connectionState !== 'closed') {
      return existing;
    }

    const pc = new RTCPeerConnection(this.rtcConfig);
    this.connections.set(peerId, pc);

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      this.callbacks.sendSignal({
        type: 'signal',
        targetId: peerId,
        signalKind: 'ice',
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
          usernameFragment: event.candidate.usernameFragment,
        },
      });
    };

    pc.ondatachannel = (event) => {
      this.attachChannelHandlers(peerId, event.channel);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected') {
        if (typeof pc.restartIce === 'function') {
          pc.restartIce();
        }
        return;
      }
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closePeer(peerId);
      }
    };

    return pc;
  }

  private async flushPendingIce(
    peerId: string,
    pc: RTCPeerConnection,
  ): Promise<void> {
    const queued = this.pendingIce.get(peerId);
    if (!queued) return;
    this.pendingIce.delete(peerId);
    for (const candidate of queued) {
      await pc.addIceCandidate(candidate);
    }
  }

  private attachChannelHandlers(peerId: string, channel: RTCDataChannel): void {
    channel.binaryType = 'arraybuffer';
    this.channels.set(peerId, channel);

    channel.onmessage = async (event) => {
      if (typeof event.data === 'string') {
        await this.handleControlMessage(peerId, event.data);
        return;
      }

      if (event.data instanceof ArrayBuffer) {
        await this.handleBinaryChunk(peerId, event.data);
        return;
      }

      if (event.data instanceof Blob) {
        const buffer = await event.data.arrayBuffer();
        await this.handleBinaryChunk(peerId, buffer);
      }
    };
  }

  private async handleControlMessage(
    peerId: string,
    raw: string,
  ): Promise<void> {
    const msg = parseControlMessage(raw);
    if (!msg) return;

    switch (msg.kind) {
      case 'text-share': {
        this.callbacks.onTransferUpdate({
          transferId: msg.transferId,
          peerId,
          peerName: this.callbacks.getPeerName(peerId),
          itemKind: 'text',
          direction: 'receive',
          fileName: 'Text message',
          fileSize: new TextEncoder().encode(msg.text).length,
          mimeType: 'text/plain',
          progress: 100,
          bytesTransferred: msg.text.length,
          speedBps: 0,
          status: 'completed',
          isAesEncrypted: false,
          textContent: msg.text,
        });
        break;
      }

      case 'file-offer': {
        const passphrase = this.callbacks.getPairingPassphrase();
        let aesKey: CryptoKey | null = null;
        if (msg.isAesEncrypted && passphrase && isWebCryptoAvailable()) {
          aesKey = await deriveAesKey(passphrase, msg.saltBase64);
        }
        if (msg.isAesEncrypted && !aesKey) {
          this.rejectUnreadableOffer(peerId, msg);
          break;
        }

        const state: IncomingTransferState = {
          transferId: msg.transferId,
          peerId,
          swarmId: msg.swarmId,
          swarmPeers: msg.swarmPeers ?? [],
          name: msg.name,
          size: msg.size,
          mimeType: msg.mimeType,
          chunkSize: msg.chunkSize || DEFAULT_CHUNK_SIZE,
          totalChunks: msg.totalChunks,
          receivedChunks: new Array<Uint8Array | undefined>(msg.totalChunks),
          receivedIndices: new Set<number>(),
          receivedBytes: 0,
          opfsWriter: null,
          aesKey,
          isAesEncrypted: Boolean(aesKey),
          previewDataUrl: msg.previewDataUrl,
          startedAt: Date.now(),
          lastChunkAt: Date.now(),
          accepted: false,
          isCompleted: false,
        };
        this.incoming.set(msg.transferId, state);
        if (msg.swarmId) {
          this.swarmToIncomingId.set(msg.swarmId, msg.transferId);
        }

        this.callbacks.onTransferUpdate({
          transferId: msg.transferId,
          peerId,
          peerName: this.callbacks.getPeerName(peerId),
          itemKind: 'file',
          direction: 'receive',
          fileName: msg.name,
          fileSize: msg.size,
          mimeType: msg.mimeType,
          progress: 0,
          bytesTransferred: 0,
          speedBps: 0,
          status: 'waiting-accept',
          isAesEncrypted: state.isAesEncrypted,
          isSwarm: Boolean(msg.swarmId),
          previewDataUrl: msg.previewDataUrl,
        });
        break;
      }

      case 'file-accept': {
        const out = this.outgoing.get(msg.transferId);
        if (!out) return;

        if (out.swarmGroupId) {
          const swarm = this.swarms.get(out.swarmGroupId);
          if (swarm) {
            if (!swarm.acceptedPeerIds.includes(out.peerId)) {
              swarm.acceptedPeerIds.push(out.peerId);
            }
            if (!swarm.isStreaming) {
              swarm.isStreaming = true;
              swarm.startedAt = Date.now();
              window.setTimeout(() => {
                void this.streamSwarmChunks(swarm);
              }, 300);
            }
            return;
          }
        }

        out.startedAt = Date.now();
        await this.streamFileChunks(out);
        break;
      }

      case 'file-decline': {
        const out = this.outgoing.get(msg.transferId);
        if (!out) return;
        this.callbacks.onTransferUpdate({
          transferId: out.transferId,
          peerId: out.peerId,
          peerName: this.callbacks.getPeerName(out.peerId),
          itemKind: 'file',
          direction: 'send',
          fileName: out.file.name,
          fileSize: out.file.size,
          mimeType: out.file.type || 'application/octet-stream',
          progress: 0,
          bytesTransferred: 0,
          speedBps: 0,
          status: 'declined',
          isAesEncrypted: out.isAesEncrypted,
          previewDataUrl: out.previewDataUrl,
        });
        this.outgoing.delete(msg.transferId);
        break;
      }

      case 'file-cancel': {
        this.cancelledIds.add(msg.transferId);
        const out = this.outgoing.get(msg.transferId);
        if (out) {
          this.callbacks.onTransferUpdate({
            transferId: out.transferId,
            peerId: out.peerId,
            peerName: this.callbacks.getPeerName(out.peerId),
            itemKind: 'file',
            direction: 'send',
            fileName: out.file.name,
            fileSize: out.file.size,
            mimeType: out.file.type || 'application/octet-stream',
            progress: 0,
            bytesTransferred: 0,
            speedBps: 0,
            status: 'cancelled',
            isAesEncrypted: out.isAesEncrypted,
            previewDataUrl: out.previewDataUrl,
          });
          this.outgoing.delete(msg.transferId);
        }

        const inc = this.incoming.get(msg.transferId);
        if (inc) {
          if (inc.stallTimer !== undefined) {
            window.clearInterval(inc.stallTimer);
          }
          void inc.opfsWriter?.abort();
          if (inc.swarmId) {
            this.swarmToIncomingId.delete(inc.swarmId);
          }
          this.callbacks.onTransferUpdate({
            transferId: inc.transferId,
            peerId: inc.peerId,
            peerName: this.callbacks.getPeerName(inc.peerId),
            itemKind: 'file',
            direction: 'receive',
            fileName: inc.name,
            fileSize: inc.size,
            mimeType: inc.mimeType,
            progress: 0,
            bytesTransferred: inc.receivedBytes,
            speedBps: 0,
            status: 'cancelled',
            isAesEncrypted: inc.isAesEncrypted,
            previewDataUrl: inc.previewDataUrl,
          });
          this.incoming.delete(msg.transferId);
        }
        break;
      }

      case 'swarm-chunk-request': {
        const out = this.outgoing.get(msg.transferId);
        if (!out?.swarmGroupId) return;
        const swarm = this.swarms.get(out.swarmGroupId);
        const channel = this.channels.get(peerId);
        if (!swarm || !channel || channel.readyState !== 'open') return;

        for (const chunkIndex of msg.missingIndices) {
          if (chunkIndex < 0 || chunkIndex >= swarm.totalChunks) continue;
          const start = chunkIndex * swarm.chunkSize;
          const end = Math.min(start + swarm.chunkSize, swarm.file.size);
          const rawSlice = new Uint8Array(
            await swarm.file.slice(start, end).arrayBuffer(),
          );
          const payload = swarm.aesKey
            ? await encryptChunk(swarm.aesKey, rawSlice)
            : rawSlice;
          channel.send(this.encodeFrame(swarm.swarmId, chunkIndex, payload));
        }
        break;
      }

      case 'file-complete': {
        const inc = this.incoming.get(msg.transferId);
        if (inc && !inc.isCompleted && inc.size === 0) {
          await this.finalizeIncomingTransfer(inc);
        }
        break;
      }
    }
  }

  /** Encrypted with a key this page does not hold: refuse it rather than save ciphertext. */
  private rejectUnreadableOffer(peerId: string, msg: FileOfferControl): void {
    const channel = this.channels.get(peerId);
    if (channel && channel.readyState === 'open') {
      const declineMsg: FileDeclineControl = {
        kind: 'file-decline',
        transferId: msg.transferId,
      };
      channel.send(JSON.stringify(declineMsg));
    }
    this.callbacks.onTransferUpdate({
      transferId: msg.transferId,
      peerId,
      peerName: this.callbacks.getPeerName(peerId),
      itemKind: 'file',
      direction: 'receive',
      fileName: msg.name,
      fileSize: msg.size,
      mimeType: msg.mimeType,
      progress: 0,
      bytesTransferred: 0,
      speedBps: 0,
      status: 'error',
      isAesEncrypted: true,
      errorMessage:
        'Encrypted with a pairing key this device does not have. Join the key, then ask for the file again.',
    });
  }

  /** A chunk would not decrypt (a different key): drop the whole file. */
  private failIncoming(inc: IncomingTransferState): void {
    if (inc.isCompleted) return;
    inc.isCompleted = true;
    if (inc.stallTimer !== undefined) {
      window.clearInterval(inc.stallTimer);
    }
    const channel = this.channels.get(inc.peerId);
    if (channel && channel.readyState === 'open') {
      const cancelMsg: FileCancelControl = {
        kind: 'file-cancel',
        transferId: inc.transferId,
      };
      channel.send(JSON.stringify(cancelMsg));
    }
    void inc.opfsWriter?.abort();
    if (inc.swarmId) {
      this.swarmToIncomingId.delete(inc.swarmId);
    }
    this.incoming.delete(inc.transferId);
    this.callbacks.onTransferUpdate({
      transferId: inc.transferId,
      peerId: inc.peerId,
      peerName: this.callbacks.getPeerName(inc.peerId),
      itemKind: 'file',
      direction: 'receive',
      fileName: inc.name,
      fileSize: inc.size,
      mimeType: inc.mimeType,
      progress: 0,
      bytesTransferred: 0,
      speedBps: 0,
      status: 'error',
      isAesEncrypted: true,
      errorMessage:
        'Could not decrypt the file: the pairing keys do not match.',
    });
  }

  private getEffectiveChunkSize(peerId: string): number {
    const pc = this.connections.get(peerId);
    const maxSctp = pc?.sctp?.maxMessageSize;
    if (!maxSctp || maxSctp <= FRAME_OVERHEAD_BYTES) {
      return DEFAULT_CHUNK_SIZE;
    }
    const capped = Math.min(maxSctp - FRAME_OVERHEAD_BYTES, MAX_CHUNK_SIZE);
    return Math.max(DEFAULT_CHUNK_SIZE, capped);
  }

  private encodeFrame(
    id: string,
    chunkIndex: number,
    payload: Uint8Array,
  ): ArrayBuffer {
    const encoder = new TextEncoder();
    const idBytes = encoder.encode(id);
    const frame = new Uint8Array(FRAME_HEADER_LEN + payload.length);
    frame.set(idBytes, 0);
    const view = new DataView(frame.buffer);
    view.setUint32(TRANSFER_ID_LEN, chunkIndex, false);
    frame.set(payload, FRAME_HEADER_LEN);
    return frame.buffer;
  }

  private emitProgressThrottled(item: FileTransferItem): void {
    const now = Date.now();
    const prev = this.lastProgressEmit.get(item.transferId) ?? 0;
    if (item.progress < 100 && now - prev < PROGRESS_THROTTLE_MS) {
      return;
    }
    this.lastProgressEmit.set(item.transferId, now);
    this.callbacks.onTransferUpdate(item);
  }

  private async streamSwarmChunks(swarm: SwarmGroupState): Promise<void> {
    const encoder = new TextEncoder();
    const swarmIdBytes = encoder.encode(swarm.swarmId);

    for (let chunkIndex = 0; chunkIndex < swarm.totalChunks; chunkIndex += 1) {
      const activePeers = swarm.acceptedPeerIds.filter((pid) => {
        const tid = swarm.memberTransferIds.get(pid);
        return tid ? !this.cancelledIds.has(tid) : false;
      });
      if (activePeers.length === 0) break;

      const targetPeerId = activePeers[chunkIndex % activePeers.length];
      const channel = this.channels.get(targetPeerId);
      if (!channel || channel.readyState !== 'open') continue;

      if (channel.bufferedAmount > BUFFER_HIGH_WATER) {
        await this.waitForBufferDrain(channel);
      }

      const start = chunkIndex * swarm.chunkSize;
      const end = Math.min(start + swarm.chunkSize, swarm.file.size);
      const rawSlice = new Uint8Array(
        await swarm.file.slice(start, end).arrayBuffer(),
      );
      const payload = swarm.aesKey
        ? await encryptChunk(swarm.aesKey, rawSlice)
        : rawSlice;

      const frame = new Uint8Array(FRAME_HEADER_LEN + payload.length);
      frame.set(swarmIdBytes, 0);
      new DataView(frame.buffer).setUint32(TRANSFER_ID_LEN, chunkIndex, false);
      frame.set(payload, FRAME_HEADER_LEN);
      channel.send(frame.buffer);

      const progress = Math.round(((chunkIndex + 1) / swarm.totalChunks) * 100);
      for (const peerId of activePeers) {
        const tid = swarm.memberTransferIds.get(peerId);
        if (!tid) continue;
        this.emitProgressThrottled({
          transferId: tid,
          peerId,
          peerName: this.callbacks.getPeerName(peerId),
          itemKind: 'file',
          direction: 'send',
          fileName: swarm.file.name,
          fileSize: swarm.file.size,
          mimeType: swarm.file.type || 'application/octet-stream',
          progress,
          bytesTransferred: end,
          speedBps: this.computeSpeed(end, swarm.startedAt),
          status: 'transferring',
          isAesEncrypted: swarm.isAesEncrypted,
          isSwarm: true,
          previewDataUrl: swarm.previewDataUrl,
        });
      }
    }

    for (const [peerId, tid] of swarm.memberTransferIds.entries()) {
      if (this.cancelledIds.has(tid)) continue;
      if (!swarm.acceptedPeerIds.includes(peerId)) continue;
      this.callbacks.onTransferUpdate({
        transferId: tid,
        peerId,
        peerName: this.callbacks.getPeerName(peerId),
        itemKind: 'file',
        direction: 'send',
        fileName: swarm.file.name,
        fileSize: swarm.file.size,
        mimeType: swarm.file.type || 'application/octet-stream',
        progress: 100,
        bytesTransferred: swarm.file.size,
        speedBps: this.computeSpeed(swarm.file.size, swarm.startedAt),
        status: 'completed',
        isAesEncrypted: swarm.isAesEncrypted,
        isSwarm: true,
        previewDataUrl: swarm.previewDataUrl,
      });
      this.outgoing.delete(tid);
    }

    window.setTimeout(() => {
      this.swarms.delete(swarm.swarmId);
    }, 60_000);
  }

  private async streamFileChunks(state: OutgoingTransferState): Promise<void> {
    const channel = this.channels.get(state.peerId);
    if (!channel || channel.readyState !== 'open') return;

    const route = await this.inspectConnectionRoute(state.peerId);
    let offset = 0;
    let chunkIndex = 0;

    while (offset < state.file.size) {
      if (this.cancelledIds.has(state.transferId)) {
        return;
      }

      if (channel.bufferedAmount > BUFFER_HIGH_WATER) {
        await this.waitForBufferDrain(channel);
      }

      const sliceEnd = Math.min(offset + state.chunkSize, state.file.size);
      const rawSlice = new Uint8Array(
        await state.file.slice(offset, sliceEnd).arrayBuffer(),
      );
      const payload = state.aesKey
        ? await encryptChunk(state.aesKey, rawSlice)
        : rawSlice;

      const frameBuffer = this.encodeFrame(
        state.transferId,
        chunkIndex,
        payload,
      );
      channel.send(frameBuffer);

      offset = sliceEnd;
      chunkIndex += 1;

      const progress =
        state.file.size === 0
          ? 100
          : Math.round((offset / state.file.size) * 100);

      this.emitProgressThrottled({
        transferId: state.transferId,
        peerId: state.peerId,
        peerName: this.callbacks.getPeerName(state.peerId),
        itemKind: 'file',
        direction: 'send',
        fileName: state.file.name,
        fileSize: state.file.size,
        mimeType: state.file.type || 'application/octet-stream',
        progress,
        bytesTransferred: offset,
        speedBps: this.computeSpeed(offset, state.startedAt),
        status: 'transferring',
        isAesEncrypted: state.isAesEncrypted,
        connectionRoute: route,
        previewDataUrl: state.previewDataUrl,
      });
    }

    if (this.cancelledIds.has(state.transferId)) {
      return;
    }

    const completeMsg: FileCompleteControl = {
      kind: 'file-complete',
      transferId: state.transferId,
    };
    channel.send(JSON.stringify(completeMsg));

    this.callbacks.onTransferUpdate({
      transferId: state.transferId,
      peerId: state.peerId,
      peerName: this.callbacks.getPeerName(state.peerId),
      itemKind: 'file',
      direction: 'send',
      fileName: state.file.name,
      fileSize: state.file.size,
      mimeType: state.file.type || 'application/octet-stream',
      progress: 100,
      bytesTransferred: state.file.size,
      speedBps: this.computeSpeed(state.file.size, state.startedAt),
      status: 'completed',
      isAesEncrypted: state.isAesEncrypted,
      connectionRoute: route,
      previewDataUrl: state.previewDataUrl,
    });

    this.outgoing.delete(state.transferId);
  }

  private async handleBinaryChunk(
    fromPeerId: string,
    buffer: ArrayBuffer,
  ): Promise<void> {
    if (buffer.byteLength <= FRAME_HEADER_LEN) return;
    const view = new Uint8Array(buffer);
    const decoder = new TextDecoder();
    const frameId = decoder.decode(view.slice(0, TRANSFER_ID_LEN));
    const chunkIndex = new DataView(buffer).getUint32(TRANSFER_ID_LEN, false);

    const directIncoming = this.incoming.get(frameId);
    const mappedSwarmIncomingId = this.swarmToIncomingId.get(frameId);
    const inc =
      directIncoming ??
      (mappedSwarmIncomingId ? this.incoming.get(mappedSwarmIncomingId) : undefined);

    if (!inc || !inc.accepted || inc.isCompleted) return;
    if (this.cancelledIds.has(inc.transferId)) return;
    if (inc.receivedIndices.has(chunkIndex)) return;

    inc.receivedIndices.add(chunkIndex);
    inc.lastChunkAt = Date.now();
    const rawPayload = view.slice(FRAME_HEADER_LEN);

    // If this chunk arrived directly from the original sender in Swarm mode, relay to peer swarm members
    if (
      inc.swarmId &&
      frameId === inc.swarmId &&
      fromPeerId === inc.peerId &&
      inc.swarmPeers.length > 0
    ) {
      for (const swarmPeerId of inc.swarmPeers) {
        const peerChannel = this.channels.get(swarmPeerId);
        if (peerChannel && peerChannel.readyState === 'open') {
          peerChannel.send(buffer);
        }
      }
    }

    let plainBytes: Uint8Array = rawPayload;
    if (inc.aesKey) {
      try {
        plainBytes = await decryptChunk(inc.aesKey, rawPayload);
      } catch {
        this.failIncoming(inc);
        return;
      }
    }

    if (inc.opfsWriter) {
      await inc.opfsWriter.writeAt(chunkIndex * inc.chunkSize, plainBytes);
    } else {
      inc.receivedChunks[chunkIndex] = plainBytes;
    }
    inc.receivedBytes += plainBytes.byteLength;

    const progress =
      inc.size === 0
        ? 100
        : Math.min(99, Math.round((inc.receivedIndices.size / inc.totalChunks) * 100));

    this.emitProgressThrottled({
      transferId: inc.transferId,
      peerId: inc.peerId,
      peerName: this.callbacks.getPeerName(inc.peerId),
      itemKind: 'file',
      direction: 'receive',
      fileName: inc.name,
      fileSize: inc.size,
      mimeType: inc.mimeType,
      progress,
      bytesTransferred: inc.receivedBytes,
      speedBps: this.computeSpeed(inc.receivedBytes, inc.startedAt),
      status: 'transferring',
      isAesEncrypted: inc.isAesEncrypted,
      isSwarm: Boolean(inc.swarmId),
      connectionRoute: this.peerRoutes.get(inc.peerId),
      previewDataUrl: inc.previewDataUrl,
    });

    if (inc.receivedIndices.size >= inc.totalChunks) {
      await this.finalizeIncomingTransfer(inc);
    }
  }

  private async finalizeIncomingTransfer(
    inc: IncomingTransferState,
  ): Promise<void> {
    if (inc.isCompleted) return;
    inc.isCompleted = true;
    if (inc.stallTimer !== undefined) {
      window.clearInterval(inc.stallTimer);
    }

    let downloadUrl: string;
    if (inc.opfsWriter) {
      const diskFile = await inc.opfsWriter.finalize(inc.mimeType, inc.name);
      downloadUrl = URL.createObjectURL(diskFile);
    } else {
      const blobParts = inc.receivedChunks
        .filter((chunk): chunk is Uint8Array => Boolean(chunk))
        .map((chunk) => chunk.buffer as ArrayBuffer);
      const blob = new Blob(blobParts, { type: inc.mimeType });
      downloadUrl = URL.createObjectURL(blob);
    }

    if (inc.swarmId) {
      this.swarmToIncomingId.delete(inc.swarmId);
    }

    this.callbacks.onTransferUpdate({
      transferId: inc.transferId,
      peerId: inc.peerId,
      peerName: this.callbacks.getPeerName(inc.peerId),
      itemKind: 'file',
      direction: 'receive',
      fileName: inc.name,
      fileSize: inc.size,
      mimeType: inc.mimeType,
      progress: 100,
      bytesTransferred: inc.size,
      speedBps: this.computeSpeed(inc.size, inc.startedAt),
      status: 'completed',
      isAesEncrypted: inc.isAesEncrypted,
      isSwarm: Boolean(inc.swarmId),
      connectionRoute: this.peerRoutes.get(inc.peerId),
      previewDataUrl: inc.previewDataUrl,
      downloadUrl,
    });
    this.incoming.delete(inc.transferId);
  }

  private waitForBufferDrain(channel: RTCDataChannel): Promise<void> {
    return new Promise((resolve) => {
      const onLow = (): void => {
        channel.removeEventListener('bufferedamountlow', onLow);
        resolve();
      };
      channel.bufferedAmountLowThreshold = BUFFER_HIGH_WATER / 2;
      channel.addEventListener('bufferedamountlow', onLow);
    });
  }

  private computeSpeed(bytes: number, startedAt: number): number {
    const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
    return Math.round(bytes / elapsedSec);
  }
}
