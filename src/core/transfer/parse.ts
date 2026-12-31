import { TransferMessage } from "@/core/types/transfer";
import { sanitizeFileName } from "@/core/transfer/sanitize";

export function parseTransferMessage(raw: string): TransferMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof data !== "object" || data === null) return null;

  const obj = data as Record<string, unknown>;
  if (
    obj.v !== 1 ||
    typeof obj.type !== "string" ||
    typeof obj.payload !== "object" ||
    obj.payload === null
  ) {
    return null;
  }

  const payload = obj.payload as Record<string, unknown>;
  if (
    typeof payload.fileId !== "string" ||
    payload.fileId.length === 0 ||
    payload.fileId.length > 64
  ) {
    return null;
  }

  const fileId = payload.fileId;
  switch (obj.type) {
    case "FILE_OFFER": {
      if (
        typeof payload.name !== "string" ||
        typeof payload.size !== "number" ||
        !Number.isInteger(payload.size) ||
        payload.size < 0 ||
        typeof payload.mimeType !== "string"
      ) {
        return null;
      }
      return {
        v: 1,
        type: "FILE_OFFER",
        payload: {
          fileId,
          name: sanitizeFileName(payload.name),
          size: payload.size,
          mimeType: payload.mimeType.slice(0, 100),
        },
      };
    }
    case "FILE_ACCEPT":
    case "FILE_REJECT":
    case "FILE_COMPLETE":
    case "FILE_RECEIVED":
    case "FILE_CANCEL": {
      return {
        v: 1,
        type: obj.type,
        payload: { fileId },
      };
    }
    case "FILE_ERROR": {
      if (typeof payload.message !== "string") return null;
      return {
        v: 1,
        type: "FILE_ERROR",
        payload: {
          fileId,
          message: payload.message.slice(0, 200),
        },
      };
    }
    default: {
      return null;
    }
  }
}
