import {
  decryptChunk,
  deriveAesKey,
  encryptChunk,
  generateSaltBase64,
  isWebCryptoAvailable,
} from '@/lib/crypto';
import { generateFilePreview } from '@/lib/preview';
import type {
  ClientSignalPayload,
  IceCandidatePayload,
  ServerSignalMessage,
} from '@/types/signaling';

export type TransferDirection = 'send' | 'receive';

export type TransferStatus =
  | 'waiting-accept'
  | 'transferring'
  | 'completed'
  | 'declined'
  | 'error';

export interface FileTransferItem {
  transferId: string;
  peerId: string;
  peerName: string;
  direction: TransferDirection;
  fileName: string;
  fileSize: number;
  mimeType: string;
  progress: number;
  bytesTransferred: number;
  speedBps: number;
  status: TransferStatus;
  isAesEncrypted: boolean;
  previewDataUrl?: string;
  downloadUrl?: string;
  errorMessage?: string;
}

interface FileOfferControl {
  kind: 'file-offer';
  transferId: string;
  name: string;
  size: number;
  mimeType: string;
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

interface FileCompleteControl {
  kind: 'file-complete';
  transferId: string;
}

type DataChannelControl =
  | FileOfferControl
  | FileAcceptControl
  | FileDeclineControl
  | FileCompleteControl;

interface OutgoingTransferState {
  transferId: string;
  peerId: string;
  file: File;
  aesKey: CryptoKey | null;
  isAesEncrypted: boolean;
  previewDataUrl?: string;
  startedAt: number;
}

interface IncomingTransferState {
  transferId: string;
  peerId: string;
  name: string;
  size: number;
  mimeType: string;
  totalChunks: number;
  receivedChunks: Uint8Array[];
  receivedBytes: number;
  aesKey: CryptoKey | null;
  isAesEncrypted: boolean;
  previewDataUrl?: string;
  startedAt: number;
  accepted: boolean;
}

export interface PeerTransferCallbacks {
  sendSignal: (payload: ClientSignalPayload) => void;
  getPeerName: (peerId: string) => string;
  getPairingPassphrase: () => string | null;
  onTransferUpdate: (item: FileTransferItem) => void;
}

const DEFAULT_CHUNK_SIZE = 65_536;
const MAX_CHUNK_SIZE = 262_144;
const FRAME_OVERHEAD_BYTES = 128;
const BUFFER_HIGH_WATER = 4_194_304;
const TRANSFER_ID_LEN = 36;

const RTC_CONFIG: RTCConfiguration = {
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
  private callbacks: PeerTransferCallbacks;

  constructor(callbacks: PeerTransferCallbacks) {
    this.callbacks = callbacks;
  }

  public async sendFilesToPeers(
    peerIds: string[],
    files: File[],
  ): Promise<void> {
    if (peerIds.length === 0 || files.length === 0) return;
    const results = await Promise.allSettled(
      peerIds.map((peerId) => this.sendFilesToPeer(peerId, files)),
    );
    const firstRejected = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (firstRejected) {
      throw firstRejected.reason instanceof Error
        ? firstRejected.reason
        : new Error('Failed to send files to one or more devices.');
    }
  }

  public async sendFilesToPeer(peerId: string, files: File[]): Promise<void> {
    const channel = await this.ensureChannel(peerId);
    const chunkSize = this.getEffectiveChunkSize(peerId);
    const passphrase = this.callbacks.getPairingPassphrase();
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

    const acceptMsg: FileAcceptControl = {
      kind: 'file-accept',
      transferId,
    };
    channel.send(JSON.stringify(acceptMsg));

    this.callbacks.onTransferUpdate({
      transferId,
      peerId: state.peerId,
      peerName: this.callbacks.getPeerName(state.peerId),
      direction: 'receive',
      fileName: state.name,
      fileSize: state.size,
      mimeType: state.mimeType,
      progress: 0,
      bytesTransferred: 0,
      speedBps: 0,
      status: 'transferring',
      isAesEncrypted: state.isAesEncrypted,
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
      direction: 'receive',
      fileName: state.name,
      fileSize: state.size,
      mimeType: state.mimeType,
      progress: 0,
      bytesTransferred: 0,
      speedBps: 0,
      status: 'declined',
      isAesEncrypted: state.isAesEncrypted,
    });

    this.incoming.delete(transferId);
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
    for (const peerId of Array.from(this.connections.keys())) {
      this.closePeer(peerId);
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

    const pc = new RTCPeerConnection(RTC_CONFIG);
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
        await this.handleBinaryChunk(event.data);
        return;
      }

      if (event.data instanceof Blob) {
        const buffer = await event.data.arrayBuffer();
        await this.handleBinaryChunk(buffer);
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
      case 'file-offer': {
        const passphrase = this.callbacks.getPairingPassphrase();
        let aesKey: CryptoKey | null = null;
        if (msg.isAesEncrypted && passphrase && isWebCryptoAvailable()) {
          aesKey = await deriveAesKey(passphrase, msg.saltBase64);
        }

        const state: IncomingTransferState = {
          transferId: msg.transferId,
          peerId,
          name: msg.name,
          size: msg.size,
          mimeType: msg.mimeType,
          totalChunks: msg.totalChunks,
          receivedChunks: [],
          receivedBytes: 0,
          aesKey,
          isAesEncrypted: Boolean(aesKey),
          previewDataUrl: msg.previewDataUrl,
          startedAt: Date.now(),
          accepted: false,
        };
        this.incoming.set(msg.transferId, state);

        this.callbacks.onTransferUpdate({
          transferId: msg.transferId,
          peerId,
          peerName: this.callbacks.getPeerName(peerId),
          direction: 'receive',
          fileName: msg.name,
          fileSize: msg.size,
          mimeType: msg.mimeType,
          progress: 0,
          bytesTransferred: 0,
          speedBps: 0,
          status: 'waiting-accept',
          isAesEncrypted: state.isAesEncrypted,
          previewDataUrl: msg.previewDataUrl,
        });
        break;
      }

      case 'file-accept': {
        const out = this.outgoing.get(msg.transferId);
        if (out) {
          out.startedAt = Date.now();
          await this.streamFileChunks(out);
        }
        break;
      }

      case 'file-decline': {
        const out = this.outgoing.get(msg.transferId);
        if (!out) return;
        this.callbacks.onTransferUpdate({
          transferId: out.transferId,
          peerId: out.peerId,
          peerName: this.callbacks.getPeerName(out.peerId),
          direction: 'send',
          fileName: out.file.name,
          fileSize: out.file.size,
          mimeType: out.file.type || 'application/octet-stream',
          progress: 0,
          bytesTransferred: 0,
          speedBps: 0,
          status: 'declined',
          isAesEncrypted: out.isAesEncrypted,
        });
        this.outgoing.delete(msg.transferId);
        break;
      }

      case 'file-complete': {
        const inc = this.incoming.get(msg.transferId);
        if (!inc) return;
        const blobParts = inc.receivedChunks.map(
          (chunk) => chunk.buffer as ArrayBuffer,
        );
        const blob = new Blob(blobParts, { type: inc.mimeType });
        const downloadUrl = URL.createObjectURL(blob);

        this.callbacks.onTransferUpdate({
          transferId: inc.transferId,
          peerId: inc.peerId,
          peerName: this.callbacks.getPeerName(inc.peerId),
          direction: 'receive',
          fileName: inc.name,
          fileSize: inc.size,
          mimeType: inc.mimeType,
          progress: 100,
          bytesTransferred: inc.size,
          speedBps: this.computeSpeed(inc.size, inc.startedAt),
          status: 'completed',
          isAesEncrypted: inc.isAesEncrypted,
          previewDataUrl: inc.previewDataUrl,
          downloadUrl,
        });
        this.incoming.delete(msg.transferId);
        break;
      }
    }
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

  private async streamFileChunks(state: OutgoingTransferState): Promise<void> {
    const channel = this.channels.get(state.peerId);
    if (!channel || channel.readyState !== 'open') return;

    const chunkSize = this.getEffectiveChunkSize(state.peerId);
    const encoder = new TextEncoder();
    const idBytes = encoder.encode(state.transferId);
    let offset = 0;

    while (offset < state.file.size) {
      if (channel.bufferedAmount > BUFFER_HIGH_WATER) {
        await this.waitForBufferDrain(channel);
      }

      const sliceEnd = Math.min(offset + chunkSize, state.file.size);
      const rawSlice = new Uint8Array(
        await state.file.slice(offset, sliceEnd).arrayBuffer(),
      );
      const payload = state.aesKey
        ? await encryptChunk(state.aesKey, rawSlice)
        : rawSlice;

      const frame = new Uint8Array(TRANSFER_ID_LEN + payload.length);
      frame.set(idBytes, 0);
      frame.set(payload, TRANSFER_ID_LEN);

      channel.send(frame.buffer);
      offset = sliceEnd;

      const progress =
        state.file.size === 0
          ? 100
          : Math.round((offset / state.file.size) * 100);

      this.callbacks.onTransferUpdate({
        transferId: state.transferId,
        peerId: state.peerId,
        peerName: this.callbacks.getPeerName(state.peerId),
        direction: 'send',
        fileName: state.file.name,
        fileSize: state.file.size,
        mimeType: state.file.type || 'application/octet-stream',
        progress,
        bytesTransferred: offset,
        speedBps: this.computeSpeed(offset, state.startedAt),
        status: 'transferring',
        isAesEncrypted: state.isAesEncrypted,
        previewDataUrl: state.previewDataUrl,
      });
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
      direction: 'send',
      fileName: state.file.name,
      fileSize: state.file.size,
      mimeType: state.file.type || 'application/octet-stream',
      progress: 100,
      bytesTransferred: state.file.size,
      speedBps: this.computeSpeed(state.file.size, state.startedAt),
      status: 'completed',
      isAesEncrypted: state.isAesEncrypted,
      previewDataUrl: state.previewDataUrl,
    });

    this.outgoing.delete(state.transferId);
  }

  private async handleBinaryChunk(buffer: ArrayBuffer): Promise<void> {
    if (buffer.byteLength <= TRANSFER_ID_LEN) return;
    const view = new Uint8Array(buffer);
    const decoder = new TextDecoder();
    const transferId = decoder.decode(view.slice(0, TRANSFER_ID_LEN));
    const inc = this.incoming.get(transferId);
    if (!inc || !inc.accepted) return;

    const rawPayload = view.slice(TRANSFER_ID_LEN);
    const plainBytes = inc.aesKey
      ? await decryptChunk(inc.aesKey, rawPayload)
      : rawPayload;

    inc.receivedChunks.push(plainBytes);
    inc.receivedBytes += plainBytes.byteLength;

    const progress =
      inc.size === 0 ? 100 : Math.min(99, Math.round((inc.receivedBytes / inc.size) * 100));

    this.callbacks.onTransferUpdate({
      transferId: inc.transferId,
      peerId: inc.peerId,
      peerName: this.callbacks.getPeerName(inc.peerId),
      direction: 'receive',
      fileName: inc.name,
      fileSize: inc.size,
      mimeType: inc.mimeType,
      progress,
      bytesTransferred: inc.receivedBytes,
      speedBps: this.computeSpeed(inc.receivedBytes, inc.startedAt),
      status: 'transferring',
      isAesEncrypted: inc.isAesEncrypted,
      previewDataUrl: inc.previewDataUrl,
    });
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
