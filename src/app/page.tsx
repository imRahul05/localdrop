'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Gamepad2,
  KeyRound,
  Laptop,
  MessageSquareText,
  Pencil,
  Send,
  ShieldCheck,
  Smartphone,
  Tablet,
  Users,
  X,
} from 'lucide-react';
import { KeyPairingPanel } from '@/components/KeyPairingPanel';
import { PeerCard } from '@/components/PeerCard';
import { QrCodeBox } from '@/components/QrCodeBox';
import { TransferList } from '@/components/TransferList';
import { TransferMiniGame } from '@/components/TransferMiniGame';
import {
  detectDeviceProfile,
  saveDeviceName,
  type LocalDeviceProfile,
} from '@/lib/device';
import {
  buildTrustedKey,
  loadTrustedKeys,
  saveTrustedKeys,
} from '@/lib/trusted';
import { PeerTransferManager, type FileTransferItem } from '@/lib/webrtc';
import type {
  ClientMessage,
  PeerDevice,
  ServerMessage,
} from '@/types/signaling';

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

const SSR_SAFE_PROFILE: LocalDeviceProfile = {
  name: 'My Device',
  deviceKind: 'desktop',
  os: '',
  browser: '',
};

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
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [peers, setPeers] = useState<PeerDevice[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [selectedLanIndex, setSelectedLanIndex] = useState(0);
  const [pageOrigin, setPageOrigin] = useState('');
  const [isLocalhost, setIsLocalhost] = useState(false);
  const [showPhoneQr, setShowPhoneQr] = useState(false);
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [showMiniGame, setShowMiniGame] = useState(false);
  const [showTextPanel, setShowTextPanel] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [isMultiSelect, setIsMultiSelect] = useState(false);
  const [selectedPeerIds, setSelectedPeerIds] = useState<string[]>([]);
  const [trustedKeys, setTrustedKeys] = useState<string[]>([]);
  const [transfers, setTransfers] = useState<FileTransferItem[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const peersRef = useRef<PeerDevice[]>([]);
  const trustedKeysRef = useRef<string[]>([]);
  const activeKeyRef = useRef<string | null>(null);
  const profileRef = useRef<LocalDeviceProfile>(SSR_SAFE_PROFILE);
  const managerRef = useRef<PeerTransferManager | null>(null);
  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const broadcastTargetsRef = useRef<string[]>([]);

  const sendWsMessage = useCallback((msg: ClientMessage) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(msg));
    }
  }, []);

  const upsertTransfer = useCallback((updated: FileTransferItem) => {
    if (
      updated.itemKind === 'file' &&
      updated.direction === 'receive' &&
      updated.status === 'waiting-accept'
    ) {
      const senderPeer = peersRef.current.find((p) => p.id === updated.peerId);
      if (
        senderPeer &&
        trustedKeysRef.current.includes(buildTrustedKey(senderPeer))
      ) {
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
  }, []);

  useEffect(() => {
    const detected = detectDeviceProfile();
    profileRef.current = detected;

    const manager = new PeerTransferManager({
      sendSignal: (payload) => sendWsMessage(payload),
      getPeerName: (peerId) => {
        const match = peersRef.current.find((p) => p.id === peerId);
        return match ? match.name : 'Peer Device';
      },
      getPairingPassphrase: () => activeKeyRef.current,
      onTransferUpdate: upsertTransfer,
    });
    managerRef.current = manager;

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    let reconnectTimer: number | null = null;
    let isUnmounted = false;

    function connect(): void {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        setConnectionStatus('connected');
        setDeviceProfile(profileRef.current);
        setPageOrigin(window.location.origin);
        setIsLocalhost(
          window.location.hostname === 'localhost' ||
            window.location.hostname === '127.0.0.1',
        );
        const storedTrusted = loadTrustedKeys();
        trustedKeysRef.current = storedTrusted;
        setTrustedKeys(storedTrusted);
        ws.send(
          JSON.stringify({
            type: 'register',
            name: profileRef.current.name,
            deviceKind: profileRef.current.deviceKind,
            os: profileRef.current.os,
            browser: profileRef.current.browser,
          } satisfies ClientMessage),
        );

        const urlParams = new URLSearchParams(window.location.search);
        const keyFromUrl = urlParams.get('key');
        if (keyFromUrl) {
          setShowKeyPanel(true);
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
            break;
          }
          case 'peers': {
            peersRef.current = msg.peers;
            setPeers(msg.peers);
            break;
          }
          case 'key-created': {
            activeKeyRef.current = msg.key;
            setActiveKey(msg.key);
            setKeyError(null);
            break;
          }
          case 'key-joined': {
            activeKeyRef.current = msg.key;
            setActiveKey(msg.key);
            setKeyError(null);
            peersRef.current = msg.peers;
            setPeers(msg.peers);
            break;
          }
          case 'key-error': {
            setKeyError(msg.message);
            break;
          }
          case 'signal': {
            void manager.handleSignal(msg);
            break;
          }
        }
      };

      ws.onclose = () => {
        setConnectionStatus('disconnected');
        if (!isUnmounted) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    }

    connect();

    return () => {
      isUnmounted = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      manager.closeAll();
      socketRef.current?.close();
    };
  }, [sendWsMessage, upsertTransfer]);

  function handleSaveName(): void {
    const trimmed = draftName.trim().slice(0, 40);
    if (trimmed) {
      saveDeviceName(trimmed);
      const updated = { ...deviceProfile, name: trimmed };
      profileRef.current = updated;
      setDeviceProfile(updated);
      sendWsMessage({ type: 'rename', name: trimmed });
    }
    setIsEditingName(false);
  }

  async function handleSendFiles(peerId: string, files: File[]): Promise<void> {
    if (!managerRef.current) return;
    setSendError(null);
    try {
      await managerRef.current.sendFilesToPeer(peerId, files);
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : 'Failed to send files.',
      );
    }
  }

  function handleToggleSelectPeer(peerId: string): void {
    setSelectedPeerIds((prev) =>
      prev.includes(peerId)
        ? prev.filter((id) => id !== peerId)
        : [...prev, peerId],
    );
  }

  function handleToggleTrustPeer(peer: PeerDevice): void {
    const key = buildTrustedKey(peer);
    const next = trustedKeysRef.current.includes(key)
      ? trustedKeysRef.current.filter((item) => item !== key)
      : [...trustedKeysRef.current, key];
    trustedKeysRef.current = next;
    setTrustedKeys(next);
    saveTrustedKeys(next);
  }

  function openMultiFilePicker(targetIds: string[]): void {
    if (targetIds.length === 0) return;
    broadcastTargetsRef.current = targetIds;
    multiInputRef.current?.click();
  }

  async function handleMultiFileChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const selected = event.target.files;
    const targets = broadcastTargetsRef.current;
    event.target.value = '';
    if (!selected || selected.length === 0 || targets.length === 0) return;
    if (!managerRef.current) return;

    setSendError(null);
    try {
      await managerRef.current.sendFilesToPeers(targets, Array.from(selected));
      setIsMultiSelect(false);
      setSelectedPeerIds([]);
    } catch (error) {
      setSendError(
        error instanceof Error
          ? error.message
          : 'Failed to send files to selected devices.',
      );
    }
  }

  async function handleSendText(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    const targetIds =
      validSelectedIds.length > 0
        ? validSelectedIds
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

  function handleCreateKey(): void {
    setKeyError(null);
    sendWsMessage({ type: 'create-key' });
  }

  function handleJoinKey(key: string): void {
    setKeyError(null);
    sendWsMessage({ type: 'join-key', key });
  }

  function handleLeaveKey(): void {
    activeKeyRef.current = null;
    setActiveKey(null);
    setKeyError(null);
    sendWsMessage({ type: 'leave-key' });
  }

  function getActiveProgressForPeer(peerId: string): number | undefined {
    const active = transfers.find(
      (t) => t.peerId === peerId && t.status === 'transferring',
    );
    return active?.progress;
  }

  const validSelectedIds = selectedPeerIds.filter((id) =>
    peers.some((peer) => peer.id === id),
  );
  const hasActiveTransfer = transfers.some(
    (item) => item.status === 'transferring',
  );
  const activeLanUrl = lanUrls[selectedLanIndex] ?? lanUrls[0] ?? '';
  const phoneQrUrl = isLocalhost && activeLanUrl ? activeLanUrl : pageOrigin;
  const SelfIcon =
    deviceProfile.deviceKind === 'mobile'
      ? Smartphone
      : deviceProfile.deviceKind === 'tablet'
        ? Tablet
        : Laptop;

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#090b0e] text-[#f3f5f8]">
      {/* Subtle Ambient Glow */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[540px] w-[540px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/[0.06] blur-[120px]" />

      {/* Minimal Header */}
      <header className="relative z-10 mx-auto flex w-full max-w-4xl items-center justify-between gap-2 px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === 'connected'
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                  : connectionStatus === 'connecting'
                    ? 'animate-pulse bg-amber-400'
                    : 'bg-rose-400'
              }`}
            />
            <span className="text-base font-semibold tracking-tight text-white">
              LocalDrop
            </span>
          </div>
          <span className="hidden items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-0.5 text-[11px] text-[#8b95a5] md:inline-flex">
            <ShieldCheck className="h-3 w-3 text-emerald-400" />
            P2P Encrypted
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
          {phoneQrUrl ? (
            <button
              type="button"
              onClick={() => {
                setShowPhoneQr((prev) => !prev);
                setShowKeyPanel(false);
                setShowTextPanel(false);
                setShowMiniGame(false);
              }}
              aria-label="Phone QR"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors sm:px-3.5 ${
                showPhoneQr
                  ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                  : 'border-white/10 bg-white/[0.05] text-[#f3f5f8] hover:bg-white/[0.1]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Phone QR</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              setShowTextPanel((prev) => !prev);
              setShowPhoneQr(false);
              setShowKeyPanel(false);
              setShowMiniGame(false);
            }}
            aria-label="Send Text"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors sm:px-3.5 ${
              showTextPanel
                ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                : 'border-white/10 bg-white/[0.05] text-[#f3f5f8] hover:bg-white/[0.1]'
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
              setShowTextPanel(false);
            }}
            aria-label="Play Mini-Game"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors sm:px-3.5 ${
              showMiniGame
                ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                : 'border-white/10 bg-white/[0.05] text-[#f3f5f8] hover:bg-white/[0.1]'
            }`}
          >
            <Gamepad2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Play</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowKeyPanel((prev) => !prev);
              setShowPhoneQr(false);
              setShowMiniGame(false);
              setShowTextPanel(false);
            }}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors sm:px-3.5 ${
              showKeyPanel || activeKey
                ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                : 'border-white/10 bg-white/[0.05] text-[#f3f5f8] hover:bg-white/[0.1]'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{activeKey ? activeKey : 'Key'}</span>
          </button>
        </div>
      </header>

      {/* Center Discovery Stage */}
      <main className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center gap-6 px-4 py-4 sm:gap-8 sm:px-6 sm:py-6">
        {/* Optional Drawer: Phone QR */}
        {showPhoneQr && phoneQrUrl ? (
          <div className="animate-float-in flex w-full max-w-xl flex-col items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#12161c] p-5 sm:flex-row">
            <div className="space-y-2 text-center sm:text-left">
              <h2 className="text-sm font-semibold text-white">
                Open on your phone or tablet
              </h2>
              <p className="text-xs text-[#8b95a5]">
                {isLocalhost
                  ? 'Make sure your phone is on the same Wi-Fi, then scan or visit:'
                  : 'Scan with your phone camera to open this session:'}
              </p>
              <p className="break-all font-mono text-xs font-medium text-blue-400 sm:text-sm">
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
                          ? 'bg-blue-500/20 text-blue-300 ring-1 ring-blue-500/40'
                          : 'bg-white/[0.04] text-[#8b95a5] hover:text-white'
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
                className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#1e242d] text-[#8b95a5] ring-1 ring-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <QrCodeBox value={phoneQrUrl} size={124} />
            </div>
          </div>
        ) : null}

        {/* Optional Drawer: Send Text / Link */}
        {showTextPanel ? (
          <form
            onSubmit={(event) => void handleSendText(event)}
            className="animate-float-in w-full max-w-xl rounded-2xl border border-white/10 bg-[#12161c] p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#f3f5f8]">
                <MessageSquareText className="h-4 w-4 text-blue-400" />
                Send text or link
              </h2>
              <button
                type="button"
                onClick={() => setShowTextPanel(false)}
                aria-label="Close text panel"
                className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.06] text-[#8b95a5] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <textarea
              rows={3}
              value={draftText}
              onChange={(event) => setDraftText(event.target.value)}
              placeholder="Paste a link, password, or note to beam to connected devices..."
              className="mt-3 w-full rounded-xl border border-white/10 bg-[#090b0e] p-3 text-sm text-[#f3f5f8] placeholder:text-[#8b95a5]/60 focus:border-blue-500 focus:outline-none"
            />
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-xs text-[#8b95a5]">
                {peers.length === 0
                  ? 'No devices connected yet'
                  : validSelectedIds.length > 0
                    ? `Sending to ${validSelectedIds.length} selected device(s)`
                    : `Sending to all ${peers.length} device(s)`}
              </span>
              <button
                type="submit"
                disabled={!draftText.trim() || peers.length === 0}
                className="inline-flex items-center gap-1.5 rounded-full bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            </div>
          </form>
        ) : null}

        {/* Optional Drawer: Remote Key Pairing */}
        {showKeyPanel ? (
          <div className="w-full max-w-xl">
            <KeyPairingPanel
              activeKey={activeKey}
              keyError={keyError}
              onCreateKey={handleCreateKey}
              onJoinKey={handleJoinKey}
              onLeaveKey={handleLeaveKey}
            />
          </div>
        ) : null}

        {/* Radar Field */}
        <div className="relative flex w-full flex-col items-center justify-center py-6">
          {/* Concentric Radar Rings */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 flex h-[320px] w-[320px] -translate-x-1/2 -translate-y-1/2 items-center justify-center sm:h-[420px] sm:w-[420px]">
            <div className="animate-radar-1 absolute inset-0 rounded-full border border-blue-400/20" />
            <div className="animate-radar-2 absolute inset-0 rounded-full border border-blue-400/20" />
            <div className="animate-radar-3 absolute inset-0 rounded-full border border-blue-400/20" />
            <div className="absolute h-48 w-48 rounded-full border border-white/[0.04] sm:h-60 sm:w-60" />
            <div className="absolute h-72 w-72 rounded-full border border-white/[0.03] sm:h-96 sm:w-96" />
          </div>

          {/* Discovered Peers */}
          {peers.length > 0 ? (
            <div className="relative z-10 mb-6 flex flex-col items-center gap-5">
              <div className="flex flex-wrap items-center justify-center gap-6 sm:gap-10">
                {peers.map((peer) => (
                  <PeerCard
                    key={peer.id}
                    peer={peer}
                    activeProgress={getActiveProgressForPeer(peer.id)}
                    selectionMode={isMultiSelect}
                    isSelected={validSelectedIds.includes(peer.id)}
                    isTrusted={trustedKeys.includes(buildTrustedKey(peer))}
                    onToggleSelect={handleToggleSelectPeer}
                    onToggleTrust={handleToggleTrustPeer}
                    onSendFiles={(id, files) => void handleSendFiles(id, files)}
                  />
                ))}
              </div>

              <input
                ref={multiInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => void handleMultiFileChange(event)}
              />

              {peers.length >= 2 ? (
                <div className="animate-float-in flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMultiSelect((prev) => !prev);
                      setSelectedPeerIds([]);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      isMultiSelect
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-white/10 bg-[#12161c] text-[#f3f5f8] hover:bg-white/[0.08]'
                    }`}
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    {isMultiSelect ? 'Cancel select' : 'Select multiple'}
                  </button>

                  {isMultiSelect && validSelectedIds.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => openMultiFilePicker(validSelectedIds)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send to Selected ({validSelectedIds.length})
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() =>
                      openMultiFilePicker(peers.map((peer) => peer.id))
                    }
                    className="inline-flex items-center gap-1.5 rounded-full bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-400"
                  >
                    <Users className="h-3.5 w-3.5" />
                    Send to All ({peers.length})
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Central Self Node */}
          <div className="relative z-10 flex flex-col items-center gap-3">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-500/15 text-blue-400 ring-1 ring-blue-400/40 shadow-[0_0_40px_rgba(59,130,246,0.2)]">
              <SelfIcon className="h-7 w-7" />
            </div>

            <div className="flex flex-col items-center gap-1">
              {isEditingName ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleSaveName();
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={draftName}
                    onChange={(event) => setDraftName(event.target.value)}
                    maxLength={40}
                    autoFocus
                    className="rounded-full border border-blue-500 bg-[#12161c] px-3 py-1 text-center text-xs font-medium text-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Save device name"
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-500 text-white hover:bg-blue-400"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(deviceProfile.name);
                    setIsEditingName(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium text-[#f3f5f8] transition-colors hover:bg-white/[0.06]"
                >
                  <span>{deviceProfile.name}</span>
                  <Pencil className="h-3 w-3 text-[#8b95a5]" />
                </button>
              )}

              <p className="text-center text-xs text-[#8b95a5]">
                {isMultiSelect
                  ? 'Tap devices to select them, then click Send to Selected'
                  : peers.length > 0
                    ? 'Tap or drop files onto any device above'
                    : 'Waiting for nearby devices on your Wi-Fi'}
              </p>
            </div>
          </div>
        </div>

        {sendError ? (
          <div className="w-full max-w-xl rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {sendError}
          </div>
        ) : null}

        {/* Transfers Dock */}
        <div className="w-full max-w-xl space-y-3">
          {showMiniGame ? (
            <TransferMiniGame
              isTransferring={hasActiveTransfer}
              onClose={() => setShowMiniGame(false)}
            />
          ) : null}

          <TransferList
            transfers={transfers}
            onAccept={(id) => managerRef.current?.acceptIncomingTransfer(id)}
            onDecline={(id) => managerRef.current?.declineIncomingTransfer(id)}
            onCancel={(id) => managerRef.current?.cancelTransfer(id)}
            onAcceptAll={(ids) => managerRef.current?.acceptManyIncoming(ids)}
            onDeclineAll={(ids) => managerRef.current?.declineManyIncoming(ids)}
            onOpenMiniGame={() => setShowMiniGame(true)}
          />
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-10 mx-auto flex w-full max-w-4xl items-center justify-center px-5 py-4 text-[11px] text-[#8b95a5]/70">
        Direct device-to-device transfer. No files touch the server.
      </footer>
    </div>
  );
}
