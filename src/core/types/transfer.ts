export type FileOfferMessage = {
  v: 1;
  type: "FILE_OFFER";
  payload: {
    fileId: string;
    name: string;
    size: number;
    mimeType: string;
  };
};

export type FileAcceptMessage = {
  v: 1;
  type: "FILE_ACCEPT";
  payload: {
    fileId: string;
  };
};

export type FileRejectMessage = {
  v: 1;
  type: "FILE_REJECT";
  payload: {
    fileId: string;
  };
};

export type FileCompleteMessage = {
  v: 1;
  type: "FILE_COMPLETE";
  payload: {
    fileId: string;
  };
};

export type FileReceivedMessage = {
  v: 1;
  type: "FILE_RECEIVED";
  payload: {
    fileId: string;
  };
};

export type FileCancelMessage = {
  v: 1;
  type: "FILE_CANCEL";
  payload: {
    fileId: string;
  };
};

export type FileErrorMessage = {
  v: 1;
  type: "FILE_ERROR";
  payload: {
    fileId: string;
    message: string;
  };
};

export type TransferMessage =
  | FileOfferMessage
  | FileAcceptMessage
  | FileRejectMessage
  | FileCompleteMessage
  | FileReceivedMessage
  | FileCancelMessage
  | FileErrorMessage;