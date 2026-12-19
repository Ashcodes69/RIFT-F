export type Msg<T extends string, P = Record<string, never>> = {
  v: 1;
  type: T;
  payload: P;
};

export type ErrorCode =
  | "BAD_MESSAGE"
  | "UNSUPPORTED_VERSION"
  | "SESSION_NOT_FOUND"
  | "INVALID_TOKEN"
  | "SESSION_FULL"
  | "NOT_ALLOWED"
  | "RATE_LIMITED";

export type CreateSessionMessage = Msg<"CREATE_SESSION">;

export type SessionCreatedMessage = Msg<
  "SESSION_CREATED",
  {
    sessionId: string;
    joinToken: string;
    expiresIn: number;
  }
>;

export type JoinSessionMessage = Msg<
  "JOIN_SESSION",
  {
    sessionId: string;
    joinToken: string;
    deviceName: string;
  }
>;

export type JoinPendingMessage = Msg<
  "JOIN_PENDING",
  {
    code: string;
  }
>;

export type JoinRequestMessage = Msg<
  "JOIN_REQUEST",
  {
    requestId: string;
    deviceName: string;
    code: string;
  }
>;

export type JoinResponseMessage = Msg<
  "JOIN_RESPONSE",
  {
    requestId: string;
    accepted: boolean;
  }
>;

export type JoinRejectedMessage = Msg<"JOIN_REJECTED">;

export type PeerJoinedMessage = Msg<
  "PEER_JOINED",
  {
    role: "creator" | "joiner";
    iceServers: RTCIceServer[];
  }
>;

export type OfferMessage = Msg<
  "OFFER",
  {
    sdp: string;
  }
>;

export type AnswerMessage = Msg<
  "ANSWER",
  {
    sdp: string;
  }
>;

export type IceCandidateMessage = Msg<
  "ICE_CANDIDATE",
  {
    candidate: RTCIceCandidateInit | null;
  }
>;

export type LeaveSessionMessage = Msg<"LEAVE_SESSION">;

export type PeerLeftMessage = Msg<
  "PEER_LEFT",
  {
    reason: "left" | "disconnected";
  }
>;

export type SessionExpiredMessage = Msg<"SESSION_EXPIRED">;

export type ErrorMessage = Msg<
  "ERROR",
  {
    code: ErrorCode;
    message: string;
  }
>;

export type ClientMessage =
  | CreateSessionMessage
  | JoinSessionMessage
  | JoinResponseMessage
  | OfferMessage
  | AnswerMessage
  | IceCandidateMessage
  | LeaveSessionMessage;

export type ServerMessage =
  | SessionCreatedMessage
  | JoinPendingMessage
  | JoinRequestMessage
  | JoinRejectedMessage
  | PeerJoinedMessage
  | OfferMessage
  | AnswerMessage
  | IceCandidateMessage
  | PeerLeftMessage
  | SessionExpiredMessage
  | ErrorMessage;
