'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowDownToLine,
  Gamepad2,
  KeyRound,
  Link2,
  MessageSquareText,
  Moon,
  Send,
  Smartphone,
  Sun,
  Video,
  X,
} from 'lucide-react';
import { IncomingCallBanner } from '@/components/IncomingCallBanner';
import { IncomingOfferSheet } from '@/components/IncomingOfferSheet';
import { KeyPairingPanel } from '@/components/KeyPairingPanel';
import { LinkApprovalSheet } from '@/components/LinkApprovalSheet';
import { LinkBrowserPanel } from '@/components/LinkBrowserPanel';
import { QrCodeBox } from '@/components/QrCodeBox';
import { RadarStage } from '@/components/RadarStage';
import { ReadyToSendPanel } from '@/components/ReadyToSendPanel';
import { TransferList } from '@/components/TransferList';
import { TransferMiniGame } from '@/components/TransferMiniGame';
import { VideoCallModal } from '@/components/VideoCallModal';
import {
  detectDeviceModelHint,
  detectDeviceProfile,
  DEVICE_LINKED_KEY,
  DEVICE_NAME_STORAGE_KEY,
  DEVICE_SECRET_KEY,
  getOrCreateDeviceSecret,
  isDeviceLinked,
  saveDeviceName,
  type LocalDeviceProfile,
} from '@/lib/device';
import {
  EMPTY_ROSTER,
  getGroupKey,
  groupPeers,
  isKeyConnection,
  isDeviceConnection,
  resolveSelection,
  updateRoster,
  type Roster,
} from '@/lib/device-groups';
import {
  embedReconnectDelay,
  installHostBridge,
  isVelaEmbed,
  type HostBridge,
} from '@/lib/host-bridge';
import { parseLinkHash } from '@/lib/link-code';
import {
  createLinkController,
  INITIAL_LINK_SNAPSHOT,
  type LinkController,
  type LinkSnapshot,
} from '@/lib/link-controller';
import { cleanupStaleOpfsFiles } from '@/lib/opfs';
import {
  isTrustedPeer,
  loadTrustedDeviceIds,
  saveTrustedDeviceIds,
  TRUSTED_STORAGE_KEY,
} from '@/lib/trusted';
import {
  createVideoCallController,
  type VideoCallController,
  type VideoCallSnapshot,
} from '@/lib/video-call';
import { PeerTransferManager, type FileTransferItem } from '@/lib/webrtc';
import type {
  ClientMessage,
  PeerDevice,
  ServerMessage,
} from '@/types/signaling';

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';
type ThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'localdrop_theme';
const TAB_CLIENT_ID_KEY = 'localdrop_tab_client_id';
/** The server's close code for a socket whose tab client id was taken by a newer one. */
const REPLACED_CLOSE_CODE = 4001;

function createTabClientId(): string {
  const created =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    window.sessionStorage.setItem(TAB_CLIENT_ID_KEY, created);
  } catch {
    // Storage is blocked: the id lasts until the next registration.
  }
  return created;
}

function getOrCreateTabClientId(): string {
  try {
    const existing = window.sessionStorage.getItem(TAB_CLIENT_ID_KEY);
    if (existing) return existing;
  } catch {
    // Fall through to a fresh id.
  }
  return createTabClientId();
}

const SSR_SAFE_PROFILE: LocalDeviceProfile = {
  name: 'My Device',
  deviceKind: 'desktop',
  os: '',
  browser: '',
};

/** Embed mode never changes while the page is open, so there is nothing to subscribe to. */
function subscribeNever(): () => void {
  return () => undefined;
}

function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const parsed = JSON.parse(raw) as ServerMessage;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export default function HomePage() {
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>('connecting');
  const [deviceProfile, setDeviceProfile] =
    useState<LocalDeviceProfile>(SSR_SAFE_PROFILE);
  const [roster, setRoster] = useState<Roster>(EMPTY_ROSTER);
  /** One entry per device; `roster.connections` has one per tab. */
  const peers = useMemo(() => groupPeers(roster), [roster]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [selectedLanIndex, setSelectedLanIndex] = useState(0);
  const [pageOrigin, setPageOrigin] = useState('');
  const [isLocalhost, setIsLocalhost] = useState(false);

  const [showPhoneQr, setShowPhoneQr] = useState(false);
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [showLinkPanel, setShowLinkPanel] = useState(false);
  const [link, setLink] = useState<LinkSnapshot>(INITIAL_LINK_SNAPSHOT);
  const [showMiniGame, setShowMiniGame] = useState(false);
  const [showTextPanel, setShowTextPanel] = useState(false);
  const [pendingCallLinkKey, setPendingCallLinkKey] = useState<string | null>(
    null,
  );
  const [callState, setCallState] = useState<VideoCallSnapshot | null>(null);
  const [theme, setTheme] = useState<ThemeMode>('dark');

  const [draftText, setDraftText] = useState('');
  const [stagedFiles, setStagedFiles] = useState<File[]>([]);
  const [isMultiSelect, setIsMultiSelect] = useState(false);
  /** Group keys, not connection ids: the connection behind a device can change. */
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [trustedIds, setTrustedIds] = useState<string[]>([]);
  const [transfers, setTransfers] = useState<FileTransferItem[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  /** Running inside Vela's hidden web view (`?embed=vela`): no visible UI, the host draws its own. */
  const isEmbed = useSyncExternalStore(
    subscribeNever,
    isVelaEmbed,
    () => false, // server render and hydration: the normal page
  );

  const socketRef = useRef<WebSocket | null>(null);
  const rosterRef = useRef<Roster>(EMPTY_ROSTER);
  const trustedIdsRef = useRef<string[]>([]);
  const activeKeyRef = useRef<string | null>(null);
  const profileRef = useRef<LocalDeviceProfile>(SSR_SAFE_PROFILE);
  const managerRef = useRef<PeerTransferManager | null>(null);
  const callControllerRef = useRef<VideoCallController | null>(null);
  const bridgeRef = useRef<HostBridge | null>(null);
  const linkRef = useRef<LinkController | null>(null);
  /** A transfer or call that registering again would cut off. */
  const isBusyRef = useRef(false);
  const syncIdentityRef = useRef<() => void>(() => undefined);
  const reportedTransferIdsRef = useRef<Set<string>>(new Set());

  const sendWsMessage = useCallback((msg: ClientMessage): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(msg));
    return true;
  }, []);

  const upsertTransfer = useCallback(
    (updated: FileTransferItem) => {
      bridgeRef.current?.reportTransfer(updated);
      if (
        updated.direction === 'send' &&
        updated.status === 'completed' &&
        !reportedTransferIdsRef.current.has(updated.transferId)
      ) {
        reportedTransferIdsRef.current.add(updated.transferId);
        sendWsMessage({ type: 'metric', event: 'transfer-completed' });
      }
      if (
        updated.itemKind === 'file' &&
        updated.direction === 'receive' &&
        updated.status === 'waiting-accept'
      ) {
        const senderPeer = rosterRef.current.connections.find(
          (p) => p.id === updated.peerId,
        );
        if (senderPeer && isTrustedPeer(senderPeer, trustedIdsRef.current)) {
          window.setTimeout(() => {
            managerRef.current?.acceptIncomingTransfer(updated.transferId);
          }, 0);
        }
      }

      setTransfers((prev) => {
        const idx = prev.findIndex(
          (item) => item.transferId === updated.transferId,
        );
        if (idx === -1) {
          return [updated, ...prev];
        }
        const next = [...prev];
        next[idx] = updated;
        return next;
      });
    },
    [sendWsMessage],
  );

  useEffect(() => {
    const embedded = isVelaEmbed();
    const detected = detectDeviceProfile();
    // WKWebView's user agent does not say Safari, so name the host instead of "Browser".
    profileRef.current = embedded ? { ...detected, browser: 'Vela' } : detected;

    const manager = new PeerTransferManager({
      sendSignal: (payload) => sendWsMessage(payload),
      getPeerName: (peerId) => {
        const match = rosterRef.current.connections.find(
          (p) => p.id === peerId,
        );
        return match ? match.name : 'Peer Device';
      },
      getPairingPassphrase: () => activeKeyRef.current,
      isKeyPeer: (peerId) =>
        isKeyConnection(rosterRef.current.connections, peerId),
      onTransferUpdate: upsertTransfer,
    });
    managerRef.current = manager;

    const linkController = createLinkController({
      send: sendWsMessage,
      emit: (event) => bridgeRef.current?.emit(event),
      onIdentityChange: () => syncIdentityRef.current(),
      onChange: (snapshot) => {
        setLink(snapshot);
        if (snapshot.view.step === 'confirm') {
          setShowLinkPanel(true);
          setShowPhoneQr(false);
          setShowKeyPanel(false);
          setShowTextPanel(false);
          setShowMiniGame(false);
        }
      },
    });
    linkRef.current = linkController;

    const callController = createVideoCallController({
      sendSignal: (payload) => sendWsMessage(payload),
      sendCallControl: (payload) => sendWsMessage(payload),
      getPeerName: (peerId) => {
        const match = rosterRef.current.connections.find(
          (p) => p.id === peerId,
        );
        return match ? match.name : 'Peer Device';
      },
      onStateChange: (snapshot) => {
        setCallState(snapshot);
        // Calls are not part of Vela's notch yet: decline politely instead of ringing a hidden page.
        if (
          embedded &&
          snapshot.phase === 'ringing-incoming' &&
          snapshot.incoming
        ) {
          const peerName = snapshot.incoming.peerName;
          window.setTimeout(() => {
            callControllerRef.current?.declineIncomingCall();
            bridgeRef.current?.emit({ type: 'call-declined', peerName });
          }, 0);
        }
      },
    });
    callControllerRef.current = callController;

    if (embedded) {
      bridgeRef.current = installHostBridge({
        getPeers: () => groupPeers(rosterRef.current),
        getConnections: () => rosterRef.current.connections,
        getManager: () => managerRef.current,
        getActiveKey: () => activeKeyRef.current,
        clearActiveKey: () => {
          activeKeyRef.current = null;
          setActiveKey(null);
          setKeyError(null);
        },
        sendWs: (msg) => sendWsMessage(msg),
        getLinkController: () => linkRef.current,
        isLinked: isDeviceLinked,
        getDeviceName: () => profileRef.current.name,
        rename: (name) => {
          saveDeviceName(name);
          const updated = { ...profileRef.current, name };
          profileRef.current = updated;
          setDeviceProfile(updated);
          sendWsMessage({ type: 'rename', name, model: updated.model });
        },
      });
    }
    const showName = (name: string): void => {
      if (name === profileRef.current.name) return;
      const updated = { ...profileRef.current, name };
      profileRef.current = updated;
      setDeviceProfile(updated);
    };
    const applyConnections = (connections: PeerDevice[]): void => {
      rosterRef.current = updateRoster(rosterRef.current, connections);
      setRoster(rosterRef.current);
      bridgeRef.current?.emit({
        type: 'peers',
        peers: groupPeers(rosterRef.current),
      });
    };

    const announceActive = (): void => {
      if (document.visibilityState === 'visible') {
        sendWsMessage({ type: 'active' });
      }
    };
    window.addEventListener('focus', announceActive);
    document.addEventListener('visibilitychange', announceActive);

    // Another tab changed something. Nothing is written or sent back, so tabs cannot loop:
    // the server passes a rename on to every connection of the device.
    const handleStorage = (event: StorageEvent): void => {
      if (event.key === TRUSTED_STORAGE_KEY) {
        trustedIdsRef.current = loadTrustedDeviceIds();
        setTrustedIds(trustedIdsRef.current);
        return;
      }
      if (event.key === DEVICE_SECRET_KEY) {
        syncIdentityRef.current();
      } else if (event.key === DEVICE_LINKED_KEY) {
        linkController.refresh();
      } else if (event.key === DEVICE_NAME_STORAGE_KEY) {
        // Removed by an unlink: the profile falls back to this browser's codename.
        showName(detectDeviceProfile().name);
      }
    };
    window.addEventListener('storage', handleStorage);

    // An invite only ever opens the confirm step. Vela hosts links and never joins one.
    const handleLinkHash = (): void => {
      const code = parseLinkHash(window.location.hash);
      if (code === null || embedded) return;
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
      setShowLinkPanel(true);
      linkController.askToJoin(code);
    };
    window.addEventListener('hashchange', handleLinkHash);
    handleLinkHash();

    if (!embedded && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    void cleanupStaleOpfsFiles();

    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (savedTheme === 'light') {
      document.documentElement.classList.add('light');
      document.documentElement.classList.remove('dark');
    }

    let reconnectTimer: number | null = null;
    let isUnmounted = false;
    let reconnectAttempt = 0;
    let waitingForOnline = false;
    let hasRegistered = false;
    let registeredSecret: string | null = null;
    /** A `?key=` link is joined until the server has answered once. */
    let isUrlKeyAnswered = false;
    /** True while the join-key sent after a reconnect has no answer. */
    let isRejoiningKey = false;
    const handleOnline = (): void => {
      if (!waitingForOnline || isUnmounted) return;
      waitingForOnline = false;
      window.removeEventListener('online', handleOnline);
      connect();
    };

    function connect(): void {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        reconnectAttempt = 0;
        setConnectionStatus('connected');
        bridgeRef.current?.emit({ type: 'connection', status: 'connected' });
        bridgeRef.current?.emit({
          type: 'ready',
          name: profileRef.current.name,
          linked: isDeviceLinked(),
          keySessions: true,
        });
        linkController.refresh();
        setDeviceProfile(profileRef.current);
        setTheme(
          window.localStorage.getItem(THEME_STORAGE_KEY) === 'light'
            ? 'light'
            : 'dark',
        );
        setPageOrigin(window.location.origin);
        setIsLocalhost(
          window.location.hostname === 'localhost' ||
            window.location.hostname === '127.0.0.1',
        );
        const storedTrusted = loadTrustedDeviceIds();
        trustedIdsRef.current = storedTrusted;
        setTrustedIds(storedTrusted);
        ws.send(
          JSON.stringify({
            type: 'register',
            clientId: getOrCreateTabClientId(),
            deviceSecret: (registeredSecret = getOrCreateDeviceSecret()),
            // Vela reconnecting by itself must not take over from a browser tab in use.
            background:
              (embedded && hasRegistered) ||
              document.visibilityState === 'hidden',
            linked: isDeviceLinked(),
            name: profileRef.current.name,
            deviceKind: profileRef.current.deviceKind,
            os: profileRef.current.os,
            browser: profileRef.current.browser,
            model: profileRef.current.model,
          } satisfies ClientMessage),
        );
        hasRegistered = true;

        void detectDeviceModelHint().then((model) => {
          if (!model || isUnmounted) return;
          const updated: LocalDeviceProfile = {
            ...profileRef.current,
            model,
          };
          profileRef.current = updated;
          setDeviceProfile(updated);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'rename',
                model,
              } satisfies ClientMessage),
            );
          }
        });

        const urlParams = new URLSearchParams(window.location.search);
        const keyFromUrl = urlParams.get('key');
        const isCallInvite = urlParams.get('call') === '1';
        // The key in use survives a reconnect: the server keeps its room until it expires.
        isRejoiningKey = activeKeyRef.current !== null;
        if (activeKeyRef.current) {
          ws.send(
            JSON.stringify({
              type: 'join-key',
              key: activeKeyRef.current,
            } satisfies ClientMessage),
          );
        } else if (keyFromUrl && !isUrlKeyAnswered) {
          if (isCallInvite) {
            setPendingCallLinkKey(keyFromUrl);
          } else {
            setShowKeyPanel(true);
          }
          ws.send(
            JSON.stringify({
              type: 'join-key',
              key: keyFromUrl,
            } satisfies ClientMessage),
          );
        }

        const sharedParts = [
          urlParams.get('title'),
          urlParams.get('text'),
          urlParams.get('url'),
        ].filter((part): part is string => Boolean(part && part.trim()));
        if (sharedParts.length > 0) {
          setDraftText(sharedParts.join('\n'));
          setShowTextPanel(true);
        }
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        const msg = parseServerMessage(event.data);
        if (!msg) return;

        switch (msg.type) {
          case 'registered': {
            setLanUrls(msg.lanUrls);
            manager.updateIceServers(msg.iceServers);
            callController.updateIceServers(msg.iceServers);
            break;
          }
          case 'peers': {
            applyConnections(msg.peers);
            break;
          }
          case 'peer-joined': {
            const { connections } = rosterRef.current;
            const exists = connections.some((item) => item.id === msg.peer.id);
            applyConnections(
              exists
                ? connections.map((item) =>
                    item.id === msg.peer.id ? msg.peer : item,
                  )
                : [...connections, msg.peer],
            );
            break;
          }
          case 'peer-left': {
            applyConnections(
              rosterRef.current.connections.filter(
                (item) => item.id !== msg.peerId,
              ),
            );
            manager.closePeer(msg.peerId);
            callController.handlePeerLeft(msg.peerId);
            break;
          }
          case 'key-created': {
            isUrlKeyAnswered = true;
            isRejoiningKey = false;
            activeKeyRef.current = msg.key;
            setActiveKey(msg.key);
            setKeyError(null);
            bridgeRef.current?.emit({
              type: 'key-created',
              key: msg.key,
              expiresAt: msg.expiresAt,
              link: `${window.location.origin}/?key=${encodeURIComponent(msg.key)}`,
            });
            break;
          }
          case 'key-joined': {
            isUrlKeyAnswered = true;
            isRejoiningKey = false;
            activeKeyRef.current = msg.key;
            setActiveKey(msg.key);
            setKeyError(null);
            bridgeRef.current?.emit({ type: 'key-joined', key: msg.key });
            applyConnections(msg.peers);
            break;
          }
          case 'key-error': {
            isUrlKeyAnswered = true;
            // A wrong code typed while a key is active leaves that key alone.
            if (msg.ended || isRejoiningKey) {
              isRejoiningKey = false;
              activeKeyRef.current = null;
              setActiveKey(null);
            }
            setKeyError(msg.message);
            bridgeRef.current?.emit({ type: 'key-error', message: msg.message });
            break;
          }
          case 'signal': {
            if (msg.channel === 'call') {
              void callController.handleSignal(msg);
            } else {
              void manager.handleSignal(msg);
            }
            break;
          }
          case 'call-control': {
            void callController.handleCallControl(msg);
            break;
          }
          case 'link-created':
          case 'link-request':
          case 'link-pending':
          case 'link-approved':
          case 'link-done':
          case 'link-ended':
          case 'link-error': {
            linkController.handleMessage(msg);
            break;
          }
          case 'device-renamed': {
            // Unlinked but still busy under the old identity: that name is no longer ours.
            if (getOrCreateDeviceSecret() !== registeredSecret) break;
            try {
              saveDeviceName(msg.name);
            } catch {
              // Storage is blocked: the name lasts as long as this page.
            }
            showName(msg.name);
            break;
          }
        }
      };

      ws.onclose = (event) => {
        setConnectionStatus('disconnected');
        bridgeRef.current?.emit({ type: 'connection', status: 'disconnected' });
        if (isUnmounted) return;
        linkController.handleDisconnect();
        // A duplicated tab copied this tab's id: take a new one, or the two evict each other forever.
        if (event.code === REPLACED_CLOSE_CODE) createTabClientId();
        if (!embedded) {
          reconnectTimer = window.setTimeout(connect, 2500);
          return;
        }
        // Embedded: back off (2.5 s up to 60 s) and wait quietly while the Mac is offline.
        if (!navigator.onLine) {
          waitingForOnline = true;
          window.addEventListener('online', handleOnline);
          return;
        }
        reconnectTimer = window.setTimeout(
          connect,
          embedReconnectDelay(reconnectAttempt),
        );
        reconnectAttempt += 1;
      };
    }

    // Linking or unlinking (here or in another tab) changed the secret: register under it now.
    syncIdentityRef.current = (): void => {
      if (isUnmounted || registeredSecret === null) return;
      if (getOrCreateDeviceSecret() === registeredSecret) return;
      // Shown at once, even if registering again has to wait.
      showName(detectDeviceProfile().name);
      if (isBusyRef.current) return;
      const previous = socketRef.current;
      // Disconnected: the pending reconnect reads the new secret.
      if (previous?.readyState !== WebSocket.OPEN) return;
      previous.onopen = previous.onmessage = previous.onclose = null;
      linkController.handleDisconnect();
      manager.closeAll();
      // The pairing key was for the old identity: leave it, or the server would keep it open.
      if (activeKeyRef.current) {
        previous.send(
          JSON.stringify({ type: 'leave-key' } satisfies ClientMessage),
        );
        activeKeyRef.current = null;
        setActiveKey(null);
        bridgeRef.current?.emit({ type: 'key-left' });
      }
      previous.close();
      applyConnections([]);
      connect();
    };

    connect();

    return () => {
      isUnmounted = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', announceActive);
      document.removeEventListener('visibilitychange', announceActive);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('hashchange', handleLinkHash);
      syncIdentityRef.current = () => undefined;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      bridgeRef.current?.dispose();
      bridgeRef.current = null;
      manager.closeAll();
      callController.destroy();
      socketRef.current?.close();
    };
  }, [sendWsMessage, upsertTransfer]);

  const effectiveSelectedIds = resolveSelection(
    peers,
    selectedKeys,
    isMultiSelect,
  );
  /** A chosen device left. Nothing is sent until it returns or another is picked. */
  const isSelectionGone =
    selectedKeys.length > 0 && effectiveSelectedIds.length === 0;

  const hasActiveTransfer = transfers.some(
    (item) => item.status === 'transferring',
  );
  /** A transfer to a device that already left can never finish, so it does not count. */
  const isBusy =
    Boolean(callState && callState.phase !== 'idle') ||
    transfers.some(
      (item) =>
        (item.status === 'transferring' || item.status === 'waiting-accept') &&
        roster.connections.some((peer) => peer.id === item.peerId),
    );
  useEffect(() => {
    isBusyRef.current = isBusy;
    if (!isBusy) syncIdentityRef.current();
  }, [isBusy]);
  const pendingIncomingOffers = transfers.filter(
    (item) =>
      item.itemKind === 'file' &&
      item.direction === 'receive' &&
      item.status === 'waiting-accept',
  );
  const visibleTransfers = transfers.filter(
    (item) =>
      !(
        item.itemKind === 'file' &&
        item.direction === 'receive' &&
        item.status === 'waiting-accept'
      ),
  );
  const activeLanUrl = lanUrls[selectedLanIndex] ?? lanUrls[0] ?? '';
  const phoneQrUrl = isLocalhost && activeLanUrl ? activeLanUrl : pageOrigin;

  function handleToggleTheme(): void {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    document.documentElement.classList.toggle('light', next === 'light');
    document.documentElement.classList.toggle('dark', next === 'dark');
  }

  function handleRenameSelf(name: string): void {
    saveDeviceName(name);
    const updated = { ...deviceProfile, name };
    profileRef.current = updated;
    setDeviceProfile(updated);
    sendWsMessage({ type: 'rename', name });
  }

  function handleSelectPeer(key: string): void {
    if (isMultiSelect) {
      setSelectedKeys((prev) =>
        prev.includes(key)
          ? prev.filter((item) => item !== key)
          : [...prev, key],
      );
      return;
    }
    setSelectedKeys([key]);
  }

  function handleToggleTrustPeer(peer: PeerDevice): void {
    const { deviceId } = peer;
    if (!deviceId) return;
    const next = trustedIdsRef.current.includes(deviceId)
      ? trustedIdsRef.current.filter((item) => item !== deviceId)
      : [...trustedIdsRef.current, deviceId];
    trustedIdsRef.current = next;
    setTrustedIds(next);
    saveTrustedDeviceIds(next);
  }

  function handleAddFiles(files: File[]): void {
    setStagedFiles((prev) => [...prev, ...files]);
  }

  function handleRemoveFile(index: number): void {
    setStagedFiles((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function sendFilesToTargets(
    targetIds: string[],
    files: File[],
  ): Promise<void> {
    if (!managerRef.current || targetIds.length === 0 || files.length === 0) {
      return;
    }
    setSendError(null);
    try {
      await managerRef.current.sendFilesToPeers(targetIds, files);
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : 'Failed to send files.',
      );
    }
  }

  async function handleSendToSelected(): Promise<void> {
    if (effectiveSelectedIds.length === 0 || stagedFiles.length === 0) return;
    const filesToSend = [...stagedFiles];
    setStagedFiles([]);
    await sendFilesToTargets(effectiveSelectedIds, filesToSend);
  }

  async function handleSendToAll(): Promise<void> {
    if (peers.length === 0 || stagedFiles.length === 0) return;
    const filesToSend = [...stagedFiles];
    setStagedFiles([]);
    await sendFilesToTargets(
      peers.map((peer) => peer.id),
      filesToSend,
    );
  }

  async function handleDropFilesOnPeer(
    key: string,
    files: File[],
  ): Promise<void> {
    setSelectedKeys([key]);
    // Read the ref: unpacking a dropped folder takes a while and the device may have changed tabs.
    const target = groupPeers(rosterRef.current).find(
      (peer) => getGroupKey(peer) === key,
    );
    if (!target) {
      setSendError('That device is no longer available.');
      return;
    }
    await sendFilesToTargets([target.id], files);
  }

  async function handleSendText(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (isSelectionGone) return;
    const targetIds =
      effectiveSelectedIds.length > 0
        ? effectiveSelectedIds
        : peers.map((peer) => peer.id);
    if (!draftText.trim() || targetIds.length === 0 || !managerRef.current) {
      return;
    }

    setSendError(null);
    try {
      await managerRef.current.sendTextToPeers(targetIds, draftText);
      setDraftText('');
      setShowTextPanel(false);
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : 'Failed to send text.',
      );
    }
  }

  function handleOpenVideoCall(): void {
    setShowPhoneQr(false);
    setShowKeyPanel(false);
    setShowLinkPanel(false);
    setShowTextPanel(false);
    setShowMiniGame(false);
    setPendingCallLinkKey(null);
    if (!activeKeyRef.current) {
      sendWsMessage({ type: 'create-key' });
    }
    void callControllerRef.current?.openStudio('balanced');
  }

  function handleCreateKey(): void {
    setKeyError(null);
    sendWsMessage({ type: 'create-key' });
  }

  function handleJoinKey(key: string): void {
    setKeyError(null);
    sendWsMessage({ type: 'join-key', key });
  }

  function handleClearFinishedTransfers(): void {
    setTransfers((prev) => {
      const remaining: FileTransferItem[] = [];
      for (const item of prev) {
        const isFinished =
          item.status === 'completed' ||
          item.status === 'declined' ||
          item.status === 'cancelled' ||
          item.status === 'error';
        if (isFinished) {
          if (item.downloadUrl) {
            URL.revokeObjectURL(item.downloadUrl);
          }
        } else {
          remaining.push(item);
        }
      }
      return remaining;
    });
  }

  function handleLeaveKey(): void {
    activeKeyRef.current = null;
    setActiveKey(null);
    setKeyError(null);
    sendWsMessage({ type: 'leave-key' });
  }

  function getActiveProgressForPeer(peer: PeerDevice): number | undefined {
    const active = transfers.find(
      (t) =>
        t.status === 'transferring' &&
        isDeviceConnection(roster.connections, peer, t.peerId),
    );
    return active?.progress;
  }

  const statusText =
    connectionStatus !== 'connected'
      ? 'RECONNECTING'
      : peers.length === 0
        ? 'SCANNING WI-FI'
        : `${peers.length} ${peers.length === 1 ? 'DEVICE' : 'DEVICES'} NEARBY`;

  if (isEmbed) {
    // Vela draws the UI natively; rendering nothing here keeps the radar, mini game and animations off (no CPU while idle).
    return <div aria-hidden="true" />;
  }

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-x-hidden text-[var(--text-primary)]">
      {/* Studio Header */}
      <header className="relative z-20 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8 sm:py-6">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-blue-600 text-white shadow-sm">
            <ArrowDownToLine className="h-[18px] w-[18px]" strokeWidth={2.4} />
          </div>
          <span className="font-display text-[19px] font-semibold tracking-tight text-[var(--text-primary)]">
            LocalDrop
          </span>
          <span className="hidden h-[26px] items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-[11px] tracking-wider text-[var(--text-muted)] sm:inline-flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connectionStatus === 'connected'
                  ? 'bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.8)]'
                  : 'animate-pulse bg-amber-400'
              }`}
            />
            {statusText}
          </span>
        </div>

        <nav aria-label="Actions" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={
              theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
            }
            title={
              theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
            }
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] sm:h-10 sm:w-10"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-blue-600" />
            )}
          </button>

          {phoneQrUrl ? (
            <button
              type="button"
              onClick={() => {
                setShowPhoneQr((prev) => !prev);
                setShowKeyPanel(false);
                setShowLinkPanel(false);
                setShowTextPanel(false);
                setShowMiniGame(false);
              }}
              aria-label="Pair phone"
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors sm:h-10 sm:px-4 sm:text-sm ${
                showPhoneQr
                  ? 'border-blue-500/50 bg-blue-500/15 text-blue-500'
                  : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Pair phone</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={handleOpenVideoCall}
            aria-label="Start video call"
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors sm:h-10 sm:px-4 sm:text-sm ${
              callState && callState.phase !== 'idle'
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-500'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Video className="h-3.5 w-3.5 text-emerald-500" />
            <span className="hidden sm:inline">Call</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowTextPanel((prev) => !prev);
              setShowPhoneQr(false);
              setShowKeyPanel(false);
              setShowLinkPanel(false);
              setShowMiniGame(false);
            }}
            aria-label="Send text"
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors sm:h-10 sm:px-4 sm:text-sm ${
              showTextPanel
                ? 'border-blue-500/50 bg-blue-500/15 text-blue-500'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Text</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowMiniGame((prev) => !prev);
              setShowPhoneQr(false);
              setShowKeyPanel(false);
              setShowLinkPanel(false);
              setShowTextPanel(false);
            }}
            aria-label="Play mini-game"
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors sm:h-10 sm:px-4 sm:text-sm ${
              showMiniGame
                ? 'border-blue-500/50 bg-blue-500/15 text-blue-500'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Gamepad2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Play</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowLinkPanel((prev) => !prev);
              setShowKeyPanel(false);
              setShowPhoneQr(false);
              setShowMiniGame(false);
              setShowTextPanel(false);
            }}
            aria-label="Link browsers"
            aria-expanded={showLinkPanel}
            title="Link browsers"
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors sm:h-10 sm:px-4 sm:text-sm ${
              showLinkPanel
                ? 'border-blue-500/50 bg-blue-500/15 text-blue-500'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Link browsers</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowKeyPanel((prev) => !prev);
              setShowLinkPanel(false);
              setShowPhoneQr(false);
              setShowMiniGame(false);
              setShowTextPanel(false);
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors sm:h-10 sm:px-4 sm:text-sm ${
              showKeyPanel || activeKey
                ? 'border-blue-500/50 bg-blue-500/15 text-blue-500'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{activeKey ? activeKey : 'Remote key'}</span>
          </button>
        </nav>
      </header>

      {/* Optional Top Drawers (Phone QR, Text Share, Remote Key) */}
      {showPhoneQr || showTextPanel || showKeyPanel || showLinkPanel ? (
        <div className="relative z-20 mx-auto w-full max-w-2xl px-4 pb-2 sm:px-8">
          {showPhoneQr && phoneQrUrl ? (
            <div className="animate-float-in flex flex-col items-center justify-between gap-4 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface-solid)] p-5 shadow-sm sm:flex-row">
              <div className="space-y-2 text-center sm:text-left">
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Open on your phone or tablet
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  {isLocalhost
                    ? 'Make sure your phone is on the same Wi-Fi, then scan or visit:'
                    : 'Scan with your phone camera to open this session:'}
                </p>
                <p className="break-all font-mono text-xs font-medium text-blue-500 sm:text-sm">
                  {phoneQrUrl}
                </p>
                {isLocalhost && lanUrls.length > 1 ? (
                  <div className="flex flex-wrap justify-center gap-1.5 pt-1 sm:justify-start">
                    {lanUrls.map((url, idx) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => setSelectedLanIndex(idx)}
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] transition-colors ${
                          idx === selectedLanIndex
                            ? 'bg-blue-500/20 text-blue-500 ring-1 ring-blue-500/40'
                            : 'bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {url.replace(/^https?:\/\//, '')}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPhoneQr(false)}
                  aria-label="Close QR"
                  className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)] ring-1 ring-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <QrCodeBox value={phoneQrUrl} size={124} />
              </div>
            </div>
          ) : null}

          {showTextPanel ? (
            <form
              onSubmit={(event) => void handleSendText(event)}
              className="animate-float-in rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-surface-solid)] p-5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-base font-semibold text-[var(--text-primary)]">
                  <MessageSquareText className="h-4 w-4 text-blue-500" />
                  Send text or link
                </h2>
                <button
                  type="button"
                  onClick={() => setShowTextPanel(false)}
                  aria-label="Close text panel"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <textarea
                rows={3}
                value={draftText}
                onChange={(event) => setDraftText(event.target.value)}
                placeholder="Paste a link, password, or note to beam to connected devices..."
                className="mt-3 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none"
              />
              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="text-xs text-[var(--text-muted)]">
                  {isSelectionGone
                    ? 'Selected device left. Pick another.'
                    : peers.length === 0
                    ? 'No devices connected yet'
                    : effectiveSelectedIds.length > 0
                      ? `Sending to ${effectiveSelectedIds.length} selected device(s)`
                      : `Sending to all ${peers.length} device(s)`}
                </span>
                <button
                  type="submit"
                  disabled={
                    !draftText.trim() || peers.length === 0 || isSelectionGone
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </div>
            </form>
          ) : null}

          {showLinkPanel ? (
            <LinkBrowserPanel
              link={link}
              isBusy={isBusy}
              isConnected={connectionStatus === 'connected'}
              onCreate={() => linkRef.current?.createLink()}
              onEnterCode={(code) => linkRef.current?.askToJoin(code)}
              onConfirm={() => linkRef.current?.confirmJoin()}
              onCancel={() => linkRef.current?.cancel()}
              onUnlink={() => linkRef.current?.unlink()}
              onClose={() => setShowLinkPanel(false)}
            />
          ) : null}

          {showKeyPanel ? (
            <KeyPairingPanel
              activeKey={activeKey}
              keyError={keyError}
              onCreateKey={handleCreateKey}
              onJoinKey={handleJoinKey}
              onLeaveKey={handleLeaveKey}
            />
          ) : null}
        </div>
      ) : null}

      {/* Main Split Stage: Orbiting Radar (Left) + Action Deck (Right) */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-8 px-4 py-4 sm:px-8 lg:flex-row lg:items-center lg:gap-14 lg:py-8">
        <RadarStage
          deviceProfile={deviceProfile}
          peers={peers}
          selectedPeerIds={effectiveSelectedIds}
          isMultiSelect={isMultiSelect}
          trustedIds={trustedIds}
          getActiveProgress={getActiveProgressForPeer}
          onSelectPeer={handleSelectPeer}
          onToggleTrust={handleToggleTrustPeer}
          onDropFilesOnPeer={(key, files) =>
            void handleDropFilesOnPeer(key, files)
          }
          onRenameSelf={handleRenameSelf}
        />

        <aside className="flex w-full max-w-md flex-col gap-4 lg:w-[400px] lg:shrink-0">
          {visibleTransfers.length > 0 ? (
            <TransferList
              transfers={visibleTransfers}
              onAccept={(id) => managerRef.current?.acceptIncomingTransfer(id)}
              onDecline={(id) => managerRef.current?.declineIncomingTransfer(id)}
              onCancel={(id) => managerRef.current?.cancelTransfer(id)}
              onAcceptAll={(ids) => managerRef.current?.acceptManyIncoming(ids)}
              onDeclineAll={(ids) =>
                managerRef.current?.declineManyIncoming(ids)
              }
              onClearFinished={handleClearFinishedTransfers}
              onOpenMiniGame={() => setShowMiniGame(true)}
            />
          ) : null}

          {showMiniGame ? (
            <TransferMiniGame
              isTransferring={hasActiveTransfer}
              onClose={() => setShowMiniGame(false)}
            />
          ) : null}

          <ReadyToSendPanel
            stagedFiles={stagedFiles}
            peers={peers}
            selectedPeerIds={effectiveSelectedIds}
            isMultiSelect={isMultiSelect}
            onAddFiles={handleAddFiles}
            onRemoveFile={handleRemoveFile}
            onToggleMultiSelect={() => {
              setIsMultiSelect((prev) => !prev);
              setSelectedKeys([]);
            }}
            onSendToSelected={() => void handleSendToSelected()}
            onSendToAll={() => void handleSendToAll()}
          />

          {sendError ? (
            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              {sendError}
            </div>
          ) : null}

          {callState?.notice ? (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs text-blue-400">
              <span>{callState.notice}</span>
              <button
                type="button"
                onClick={() => callControllerRef.current?.clearNotice()}
                aria-label="Dismiss call notice"
                className="shrink-0 rounded-full p-0.5 hover:bg-blue-500/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </aside>
      </main>

      {/* Outside the drawer, so a request is seen even when the panel is closed. */}
      {link.view.step === 'request' ? (
        <LinkApprovalSheet
          request={link.view}
          onApprove={(requestId) => {
            linkRef.current?.approve(requestId);
            // Show the outcome even if the panel was closed.
            setShowLinkPanel(true);
            setShowPhoneQr(false);
            setShowKeyPanel(false);
            setShowTextPanel(false);
            setShowMiniGame(false);
          }}
          onDecline={(requestId) => linkRef.current?.decline(requestId)}
        />
      ) : null}

      {/* Floating AirDrop-style Incoming Offer Sheet (hidden during active call; shown inside call UI instead) */}
      {!callState || callState.phase !== 'active' ? (
        <IncomingOfferSheet
          offers={pendingIncomingOffers}
          onAccept={(id) => managerRef.current?.acceptIncomingTransfer(id)}
          onDecline={(id) => managerRef.current?.declineIncomingTransfer(id)}
          onAcceptAll={(ids) => managerRef.current?.acceptManyIncoming(ids)}
          onDeclineAll={(ids) => managerRef.current?.declineManyIncoming(ids)}
        />
      ) : null}

      {/* Floating Incoming Call OR 1-Tap Invite Link Join Prompt */}
      {callState &&
      callState.phase === 'ringing-incoming' &&
      callState.incoming ? (
        <IncomingCallBanner
          title={callState.incoming.peerName}
          subtitle={`Incoming P2P ${callState.incoming.mode === 'audio' ? 'audio' : 'video'} call`}
          mode={callState.incoming.mode}
          onAccept={(quality) => {
            setPendingCallLinkKey(null);
            void callControllerRef.current?.acceptIncomingCall(
              quality,
              rosterRef.current.connections.map((p) => p.id),
            );
          }}
          onDecline={() => callControllerRef.current?.declineIncomingCall()}
        />
      ) : pendingCallLinkKey && (!callState || callState.phase === 'idle') ? (
        <IncomingCallBanner
          title={`Join Video Call (${pendingCallLinkKey})`}
          subtitle={
            peers.length > 0
              ? `${peers.length} ${peers.length === 1 ? 'person' : 'people'} ready in room · E2E encrypted`
              : 'Connecting to call room · E2E encrypted'
          }
          mode="video"
          isLinkJoin
          onAccept={(quality) => {
            setPendingCallLinkKey(null);
            void callControllerRef.current?.joinRoomCall(
              rosterRef.current.connections.map((p) => p.id),
              quality,
            );
          }}
          onDecline={() => setPendingCallLinkKey(null)}
        />
      ) : null}

      {/* Fullscreen P2P Video Call Studio (1-on-1 & 4-Way Group Grid) */}
      {callState && callState.phase === 'active' ? (
        <VideoCallModal
          call={callState}
          availablePeers={peers.filter(
            (peer) =>
              !callState.participants.some((part) =>
                isDeviceConnection(roster.connections, peer, part.peerId),
              ),
          )}
          activeKey={activeKey}
          transfers={transfers}
          onRingPeer={(peerId) => callControllerRef.current?.ringPeer(peerId)}
          onRemoveParticipant={(peerId) =>
            callControllerRef.current?.removeParticipant(peerId)
          }
          onToggleRemoteMute={(peerId) =>
            callControllerRef.current?.toggleRemoteMute(peerId)
          }
          onToggleMute={() => callControllerRef.current?.toggleMute()}
          onToggleCamera={() =>
            void callControllerRef.current?.toggleCamera()
          }
          onSwitchCamera={() =>
            void callControllerRef.current?.switchCamera()
          }
          onSetQuality={(preset) =>
            void callControllerRef.current?.setQuality(preset)
          }
          onToggleScreenShare={() =>
            void callControllerRef.current?.toggleScreenShare()
          }
          onToggleVoiceIsolation={() =>
            void callControllerRef.current?.toggleVoiceIsolation()
          }
          onSendFiles={async (peerIds, files) => {
            if (!managerRef.current) return;
            await managerRef.current.sendFilesToPeers(peerIds, files);
          }}
          onSendText={async (peerIds, text) => {
            if (!managerRef.current) return;
            await managerRef.current.sendTextToPeers(peerIds, text);
          }}
          onAcceptFile={(id) => managerRef.current?.acceptIncomingTransfer(id)}
          onDeclineFile={(id) => managerRef.current?.declineIncomingTransfer(id)}
          onAcceptAllFiles={(ids) => managerRef.current?.acceptManyIncoming(ids)}
          onCancelTransfer={(id) => managerRef.current?.cancelTransfer(id)}
          onEndCall={() => callControllerRef.current?.endCall(true)}
        />
      ) : null}

      {/* Quiet Footer */}
      <footer className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-center px-4 py-4 font-mono text-[11px] text-[var(--text-muted)]">
        Direct P2P encrypted transfer · 0 bytes stored on server
      </footer>
    </div>
  );
}
