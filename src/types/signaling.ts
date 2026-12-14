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

export interface PeerDevice {
  id: string;
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
  model?: string;
  scope: RoomScope;
}

export interface IceCandidatePayload {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment: string | null;
}

export interface RegisterPayload {
  type: 'register';
  clientId?: string;
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
  model?: string;
}

export interface RenamePayload {
  type: 'rename';
  name: string;
  model?: string;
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

export type ClientMessage =
  | RegisterPayload
  | RenamePayload
  | CreateKeyPayload
  | JoinKeyPayload
  | LeaveKeyPayload
  | ClientSignalPayload
  | ClientCallControlPayload;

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

export type ServerMessage =
  | RegisteredMessage
  | PeersListMessage
  | KeyCreatedMessage
  | KeyJoinedMessage
  | KeyErrorMessage
  | PeerJoinedMessage
  | PeerLeftMessage
  | ServerSignalMessage
  | ServerCallControlMessage;
