/**
 * Host bridge for native apps that run LocalDrop in a hidden web view (today: Vela on macOS).
 *
 * It is active only when BOTH are true:
 *   1. the page was opened with `?embed=vela`, and
 *   2. the native host installed a WebKit message handler named `localdropHost`.
 * Normal browser visitors never meet either condition, so nothing here runs for them.
 *
 * Events go up through `window.webkit.messageHandlers.localdropHost.postMessage(...)`.
 * Commands come down through `window.__localdropHost.call(name, payload)`, which the host
 * runs with WKWebView's `callAsyncJavaScript` (that call counts as a user gesture, so the
 * hidden file input below may be clicked from it).
 */

import type { LinkController, LinkHostEvent } from '@/lib/link-controller';
import { removeOpfsFile } from '@/lib/opfs';
import type { FileTransferItem, PeerTransferManager } from '@/lib/webrtc';
import type { ClientMessage, PeerDevice } from '@/types/signaling';

export const EMBED_PARAM = 'embed';
export const EMBED_VELA = 'vela';

interface WebKitMessageHandler {
  postMessage: (message: unknown) => unknown;
}

interface WindowWithWebKit extends Window {
  webkit?: { messageHandlers?: Record<string, WebKitMessageHandler | undefined> };
  __localdropHost?: HostCommandApi;
}

/** Shape of a file the host can hand over chunk by chunk when the file-input route is not available. */
interface HostFileDescriptor {
  token: string;
  name: string;
  size: number;
  type: string;
}

interface HostCommandApi {
  call: (name: string, payload?: Record<string, unknown>) => Promise<unknown>;
}

export interface HostBridgeDeps {
  /** One entry per device: what the host is shown. */
  getPeers: () => PeerDevice[];
  /** Every connection: the host may still hold one that no longer represents its device. */
  getConnections: () => PeerDevice[];
  getManager: () => PeerTransferManager | null;
  getActiveKey: () => string | null;
  /** Forget the pairing key locally too, so later same-Wi-Fi sends are not encrypted with a key the receiver lacks. */
  clearActiveKey: () => void;
  sendWs: (msg: ClientMessage) => void;
  rename: (name: string) => void;
  getDeviceName: () => string;
  getLinkController: () => LinkController | null;
  isLinked: () => boolean;
}

export interface HostBridge {
  emit: (event: HostEvent) => void;
  /** Call from `upsertTransfer`: forwards a trimmed copy and saves finished downloads. */
  reportTransfer: (item: FileTransferItem) => void;
  dispose: () => void;
}

export type HostEvent =
  /** `keySessions`: the page rejoins its pairing key by itself after a reconnect. */
  | { type: 'ready'; name: string; linked: boolean; keySessions: true }
  | LinkHostEvent
  | { type: 'connection'; status: 'connected' | 'disconnected' }
  | { type: 'peers'; peers: PeerDevice[] }
  | { type: 'key-created'; key: string; expiresAt: number; link: string }
  | { type: 'key-joined'; key: string }
  | { type: 'key-left' }
  | { type: 'key-error'; message: string }
  | { type: 'files-picked'; count: number; requestId: string }
  | { type: 'send-error'; message: string; requestId?: string }
  | { type: 'call-declined'; peerName: string };

const HANDLER_NAME = 'localdropHost';
/** At most this many progress events per transfer per second reach the host. */
const PROGRESS_EVENTS_PER_SECOND = 4;
/** Chunk size for the fallback route (base64 grows it by a third). */
const FALLBACK_CHUNK_BYTES = 512 * 1024;

function getHandler(): WebKitMessageHandler | null {
  if (typeof window === 'undefined') return null;
  const handler = (window as WindowWithWebKit).webkit?.messageHandlers?.[HANDLER_NAME];
  return handler && typeof handler.postMessage === 'function' ? handler : null;
}

/** True when the page runs inside Vela's hidden web view. Safe to call during render on the client. */
export function isVelaEmbed(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get(EMBED_PARAM) === EMBED_VELA && getHandler() !== null;
}

/**
 * Reconnect delay for the signaling socket while embedded: 2.5 s, 5 s, 10 s ... up to 60 s.
 * The normal web page keeps its fixed 2.5 s retry.
 */
export function embedReconnectDelay(attempt: number): number {
  const base = 2500;
  const capped = Math.min(attempt, 5);
  return Math.min(60_000, base * 2 ** capped);
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function trimTransfer(item: FileTransferItem): Record<string, unknown> {
  // Never send blob URLs or data-URL previews to the host: they are large and only useful in this page.
  return {
    transferId: item.transferId,
    peerId: item.peerId,
    peerName: item.peerName,
    itemKind: item.itemKind,
    direction: item.direction,
    fileName: item.fileName,
    fileSize: item.fileSize,
    mimeType: item.mimeType,
    progress: item.progress,
    bytesTransferred: item.bytesTransferred,
    speedBps: item.speedBps,
    status: item.status,
    isAesEncrypted: item.isAesEncrypted,
    connectionRoute: item.connectionRoute ?? 'unknown',
    textContent: item.direction === 'receive' ? item.textContent : undefined,
    errorMessage: item.errorMessage,
  };
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function installHostBridge(deps: HostBridgeDeps): HostBridge | null {
  const handler = getHandler();
  if (!handler || !isVelaEmbed()) return null;

  const win = window as WindowWithWebKit;
  const lastProgressAt = new Map<string, number>();
  /** Transfer id by blob URL, of files handed to the host. */
  const savedTransfers = new Map<string, string>();
  let disposed = false;

  function post(message: Record<string, unknown>): unknown {
    if (disposed) return undefined;
    try {
      return handler?.postMessage(message);
    } catch {
      return undefined;
    }
  }

  function emit(event: HostEvent): void {
    post({ ...event });
  }

  function saveDownload(item: FileTransferItem): void {
    if (!item.downloadUrl || savedTransfers.has(item.downloadUrl)) return;
    savedTransfers.set(item.downloadUrl, item.transferId);
    // The host turns this into a WKDownload and writes it to ~/Downloads/LocalDrop.
    const anchor = document.createElement('a');
    anchor.href = item.downloadUrl;
    anchor.download = item.fileName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  function reportTransfer(item: FileTransferItem): void {
    if (item.status === 'transferring') {
      const now = Date.now();
      const last = lastProgressAt.get(item.transferId) ?? 0;
      if (now - last < 1000 / PROGRESS_EVENTS_PER_SECOND && item.progress < 100) return;
      lastProgressAt.set(item.transferId, now);
    } else {
      lastProgressAt.delete(item.transferId);
    }

    post({ type: 'transfer', item: trimTransfer(item) });

    if (
      item.itemKind === 'file' &&
      item.direction === 'receive' &&
      item.status === 'completed'
    ) {
      saveDownload(item);
    }
  }

  /** Never rerouted: the host tracks its batch by the id it sent to. */
  function validPeerIds(raw: unknown): string[] {
    const connected = new Set(deps.getConnections().map((peer) => peer.id));
    return Array.from(new Set(strings(raw).filter((id) => connected.has(id))));
  }

  async function sendFiles(peerIds: string[], files: File[], requestId: string): Promise<void> {
    const manager = deps.getManager();
    if (!manager) throw new Error('LocalDrop is still starting.');
    emit({ type: 'files-picked', count: files.length, requestId });
    if (files.length === 0) return;
    try {
      await manager.sendFilesToPeers(peerIds, files);
    } catch (error) {
      emit({
        type: 'send-error',
        requestId,
        message: error instanceof Error ? error.message : 'Failed to send files.',
      });
    }
  }

  /**
   * Main route: a hidden <input type=file>. The host answers WebKit's open panel with the files the
   * user dropped on the notch, so the page gets real disk-backed File objects (nothing is copied into memory).
   * The click must happen synchronously inside the host's call, which is why nothing is awaited before it.
   */
  function pickFiles(peerIds: string[], requestId: string): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.style.display = 'none';
    let settled = false;
    const finish = (files: File[]): void => {
      if (settled) return;
      settled = true;
      input.remove();
      void sendFiles(peerIds, files, requestId);
    };
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  }

  /**
   * Fallback route: the host serves each file in chunks through the message handler's reply.
   * The whole file ends up in memory, so the host only offers this for smaller files.
   */
  async function readHostFiles(
    peerIds: string[],
    descriptors: HostFileDescriptor[],
    requestId: string,
  ): Promise<void> {
    const files: File[] = [];
    for (const desc of descriptors) {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (let offset = 0; offset < desc.size; offset += FALLBACK_CHUNK_BYTES) {
        const reply = await Promise.resolve(
          post({
            type: 'read-chunk',
            token: desc.token,
            offset,
            length: Math.min(FALLBACK_CHUNK_BYTES, desc.size - offset),
          }),
        );
        if (typeof reply !== 'string') {
          throw new Error(`Could not read ${desc.name} from the Mac.`);
        }
        parts.push(base64ToBytes(reply));
      }
      files.push(new File(parts, desc.name, { type: desc.type || 'application/octet-stream' }));
    }
    await sendFiles(peerIds, files, requestId);
  }

  async function call(name: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    const manager = deps.getManager();
    const transferId = typeof payload.transferId === 'string' ? payload.transferId : '';
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';

    switch (name) {
      case 'pickFiles': {
        const ids = validPeerIds(payload.peerIds);
        if (ids.length === 0) throw new Error('That device is no longer available.');
        pickFiles(ids, requestId);
        return true;
      }
      case 'readHostFiles': {
        const ids = validPeerIds(payload.peerIds);
        if (ids.length === 0) throw new Error('That device is no longer available.');
        const raw = Array.isArray(payload.files) ? payload.files : [];
        const descriptors: HostFileDescriptor[] = raw
          .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === 'object')
          .map((f) => ({
            token: String(f.token ?? ''),
            name: String(f.name ?? 'file'),
            size: Number(f.size ?? 0),
            type: String(f.type ?? ''),
          }))
          .filter((f) => f.token && Number.isFinite(f.size) && f.size >= 0);
        await readHostFiles(ids, descriptors, requestId);
        return true;
      }
      case 'accept':
        manager?.acceptIncomingTransfer(transferId);
        return true;
      case 'decline':
        manager?.declineIncomingTransfer(transferId);
        return true;
      case 'cancel':
        manager?.cancelTransfer(transferId);
        return true;
      case 'releaseSaved': {
        // The host has the file on disk now: drop this page's own copy.
        const url = typeof payload.url === 'string' ? payload.url : '';
        const savedId = savedTransfers.get(url);
        if (!savedId) return false;
        URL.revokeObjectURL(url);
        await removeOpfsFile(savedId);
        return true;
      }
      case 'sendText': {
        const ids = validPeerIds(payload.peerIds);
        const text = typeof payload.text === 'string' ? payload.text : '';
        if (!manager || ids.length === 0 || !text.trim()) return false;
        await manager.sendTextToPeers(ids, text);
        return true;
      }
      case 'createKey':
        deps.sendWs({ type: 'create-key' });
        return true;
      case 'joinKey': {
        const key = typeof payload.key === 'string' ? payload.key : '';
        if (key) deps.sendWs({ type: 'join-key', key });
        return Boolean(key);
      }
      case 'leaveKey':
        deps.clearActiveKey();
        deps.sendWs({ type: 'leave-key' });
        emit({ type: 'key-left' });
        return true;
      case 'rename': {
        const next = typeof payload.name === 'string' ? payload.name.trim().slice(0, 40) : '';
        if (next) deps.rename(next);
        return deps.getDeviceName();
      }
      case 'createLink':
        deps.getLinkController()?.createLink();
        return true;
      case 'approveLink':
        deps.getLinkController()?.approve(requestId);
        return true;
      case 'declineLink':
        deps.getLinkController()?.decline(requestId);
        return true;
      case 'cancelLink':
        deps.getLinkController()?.cancel();
        return true;
      case 'unlink':
        return deps.getLinkController()?.unlink() ?? false;
      case 'active':
        deps.sendWs({ type: 'active' });
        return true;
      case 'state':
        return {
          name: deps.getDeviceName(),
          key: deps.getActiveKey(),
          linked: deps.isLinked(),
          peers: deps.getPeers(),
        };
      default:
        throw new Error(`Unknown command: ${name}`);
    }
  }

  win.__localdropHost = { call };
  document.documentElement.classList.add('embed-vela');

  return {
    emit,
    reportTransfer,
    dispose: () => {
      disposed = true;
      if (win.__localdropHost?.call === call) delete win.__localdropHost;
    },
  };
}
