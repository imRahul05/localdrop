export type DeviceKind = 'desktop' | 'mobile' | 'tablet';

export type RoomScope = 'lan' | 'key';

export type SignalKind = 'offer' | 'answer' | 'ice';

export type SignalChannel = 'data' | 'call';

export type CallControlAction =
  | 'call-ring'
  | 'call-accept'
  | 'call-join'
  | 'call-decline'
  | 'call-end';

export type CallMediaMode = 'video' | 'audio';

export type CallDeclineReason = 'declined' | 'busy' | 'full';

export type UsageMetricEvent = 'transfer-completed';

export interface PeerDevice {
  id: string;
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
  model?: string;
  scope: RoomScope;
  /** Shared by every connection (tab) of one browser; absent for clients that send no device secret. */
  deviceId?: string;
  /**
   * Higher means this connection registered or was focused more recently. Negative for one that
   * registered while hidden and has not overtaken a sibling since: it ranks below all others.
   */
  activeSeq?: number;
}

/** 32 random bytes as unpadded base64url. */
export const DEVICE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface IceCandidatePayload {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment: string | null;
}

export interface RegisterPayload {
  type: 'register';
  clientId?: string;
  /** Only ever sent to the server, which derives `deviceId` from it. */
  deviceSecret?: string;
  /** The page was hidden while registering, so it must not take over from a tab in use. */
  background?: boolean;
  /** This browser is linked, so it takes the name its device already uses. */
  linked?: boolean;
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
  model?: string;
}

export interface RenamePayload {
  type: 'rename';
  /** Absent when only the model is reported, so a stale name is never spread to linked browsers. */
  name?: string;
  model?: string;
}

export interface ActivePayload {
  type: 'active';
}

export interface CreateLinkPayload {
  type: 'create-link';
}

export interface JoinLinkPayload {
  type: 'join-link';
  code: string;
}

export interface ApproveLinkPayload {
  type: 'approve-link';
  requestId: string;
  deviceSecret: string;
}

export interface DeclineLinkPayload {
  type: 'decline-link';
  requestId: string;
}

export interface CancelLinkPayload {
  type: 'cancel-link';
}

export interface CreateKeyPayload {
  type: 'create-key';
}

export interface JoinKeyPayload {
  type: 'join-key';
  key: string;
}

export interface LeaveKeyPayload {
  type: 'leave-key';
}

export interface ClientSignalPayload {
  type: 'signal';
  targetId: string;
  signalKind: SignalKind;
  channel?: SignalChannel;
  sdp?: string;
  candidate?: IceCandidatePayload;
}

export interface ClientCallControlPayload {
  type: 'call-control';
  targetId: string;
  action: CallControlAction;
  mode?: CallMediaMode;
  reason?: CallDeclineReason;
}

export interface ClientMetricPayload {
  type: 'metric';
  event: UsageMetricEvent;
}

export type ClientMessage =
  | RegisterPayload
  | RenamePayload
  | ActivePayload
  | CreateLinkPayload
  | JoinLinkPayload
  | ApproveLinkPayload
  | DeclineLinkPayload
  | CancelLinkPayload
  | CreateKeyPayload
  | JoinKeyPayload
  | LeaveKeyPayload
  | ClientSignalPayload
  | ClientCallControlPayload
  | ClientMetricPayload;

export interface IceServerConfig {
  urls: string;
  username?: string;
  credential?: string;
}

export interface RegisteredMessage {
  type: 'registered';
  peerId: string;
  lanUrls: string[];
  iceServers: IceServerConfig[];
}

export interface PeersListMessage {
  type: 'peers';
  peers: PeerDevice[];
}

export interface KeyCreatedMessage {
  type: 'key-created';
  key: string;
  expiresAt: number;
}

export interface KeyJoinedMessage {
  type: 'key-joined';
  key: string;
  peers: PeerDevice[];
}

export interface KeyErrorMessage {
  type: 'key-error';
  message: string;
  /** The key this client was using is over (not just a failed attempt to join one). */
  ended?: boolean;
}

export interface PeerJoinedMessage {
  type: 'peer-joined';
  peer: PeerDevice;
}

export interface PeerLeftMessage {
  type: 'peer-left';
  peerId: string;
}

export interface ServerSignalMessage {
  type: 'signal';
  fromId: string;
  signalKind: SignalKind;
  channel?: SignalChannel;
  sdp?: string;
  candidate?: IceCandidatePayload;
}

export interface ServerCallControlMessage {
  type: 'call-control';
  fromId: string;
  action: CallControlAction;
  mode?: CallMediaMode;
  reason?: CallDeclineReason;
}

export interface LinkCreatedMessage {
  type: 'link-created';
  code: string;
  expiresAt: number;
}

export interface LinkRequestMessage {
  type: 'link-request';
  requestId: string;
  name: string;
  os: string;
  browser: string;
  /** Shown on both screens so the host approves the right browser. */
  check: number;
}

export interface LinkPendingMessage {
  type: 'link-pending';
  check: number;
  name: string;
  browser: string;
}

/** The only message that carries a secret to a client, sent after the host approved. */
export interface LinkApprovedMessage {
  type: 'link-approved';
  deviceSecret: string;
  name: string;
}

export interface LinkDoneMessage {
  type: 'link-done';
  name: string;
  browser: string;
}

export type LinkEndReason = 'declined' | 'cancelled' | 'expired' | 'left';

export interface LinkEndedMessage {
  type: 'link-ended';
  reason: LinkEndReason;
}

export interface LinkErrorMessage {
  type: 'link-error';
  message: string;
}

export interface DeviceRenamedMessage {
  type: 'device-renamed';
  name: string;
}

export type LinkServerMessage =
  | LinkCreatedMessage
  | LinkRequestMessage
  | LinkPendingMessage
  | LinkApprovedMessage
  | LinkDoneMessage
  | LinkEndedMessage
  | LinkErrorMessage;

export type ServerMessage =
  | LinkServerMessage
  | DeviceRenamedMessage
  | RegisteredMessage
  | PeersListMessage
  | KeyCreatedMessage
  | KeyJoinedMessage
  | KeyErrorMessage
  | PeerJoinedMessage
  | PeerLeftMessage
  | ServerSignalMessage
  | ServerCallControlMessage;
