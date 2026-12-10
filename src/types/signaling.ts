export type DeviceKind = 'desktop' | 'mobile' | 'tablet';

export type RoomScope = 'lan' | 'key';

export type SignalKind = 'offer' | 'answer' | 'ice';

export interface PeerDevice {
  id: string;
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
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
  name: string;
  deviceKind: DeviceKind;
  os: string;
  browser: string;
}

export interface RenamePayload {
  type: 'rename';
  name: string;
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
  sdp?: string;
  candidate?: IceCandidatePayload;
}

export type ClientMessage =
  | RegisterPayload
  | RenamePayload
  | CreateKeyPayload
  | JoinKeyPayload
  | LeaveKeyPayload
  | ClientSignalPayload;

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
  sdp?: string;
  candidate?: IceCandidatePayload;
}

export type ServerMessage =
  | RegisteredMessage
  | PeersListMessage
  | KeyCreatedMessage
  | KeyJoinedMessage
  | KeyErrorMessage
  | PeerJoinedMessage
  | PeerLeftMessage
  | ServerSignalMessage;
