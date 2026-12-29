import { RiftPeer } from "@/core/webrtc/peer";
import { TransferMessage } from "@/core/types/transfer";
import { FileSink } from "@/core/storage/sink";
import { MemorySink } from "@/core/storage/memory-sink";
import { generateId } from "@/core/utils/id";
import { MAX_FILE_SIZE } from "@/core/config/index";
import { parseTransferMessage } from "@/core/transfer/parse";

const CHUNK_SIZE = 16 * 1024;
const READ_BLOCK_SIZE = 1024 * 1024;
const MAX_BUFFERED_AMOUNT = 1024 * 1024;
const ACCEPT_TIMEOUT_MS = 60_000;
const PROGRESS_INTERVAL_MS = 100;

export type TransferProgress = {
  fileId: string;
  direction: "send" | "receive";
  transferred: number;
  total: number;
};
export type IncomingOffer = {
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
};
export type ReceivedFile = {
  fileId: string;
  name: string;
  size: number;
  blob: Blob;
};

type OutgoingTransfer = {
  fileId: string;
  state: "offered" | "sending" | "waiting_received";
  aborted: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  resolveAccept: (() => void) | null;
  resolveReceived: (() => void) | null;
  reject: (err: Error) => void;
};

type IncomingTransfer = {
  fileId: string;
  name: string;
  size: number;
  mimeType: string;
  state: "offered" | "receiving";
  receivedBytes: number;
  sink: FileSink | null;
  timer: ReturnType<typeof setTimeout> | null;
  lastProgressAt: number;
};

export class TransferManager {
  private peer: RiftPeer;
  private unsubscribeMessage: () => void;
  private unsubscribeClose: () => void;

  private incoming: IncomingTransfer | null = null;
  private outgoing: OutgoingTransfer | null = null;

  private incomingOfferHandler = new Set<(offer: IncomingOffer) => void>();
  private progressHandlers = new Set<(p: TransferProgress) => void>();
  private doneHandlers = new Set<(file: ReceivedFile) => void>();
  private errorHandlers = new Set<(fileId: string, msg: string) => void>();

  constructor(peer: RiftPeer) {
    this.peer = peer;

    this.unsubscribeMessage = peer.onMessage((data) => {
      if (typeof data === "string") {
        const msg = parseTransferMessage(data);
        if (msg) void this.handleControl(msg);
      } else if (data instanceof ArrayBuffer) {
        this.handleBinary(data);
      }
    });

    this.unsubscribeClose = peer.onClose(() => {
      this.failOutgoing("Connection closed");
      this.failIncoming("Connection closed");
    });
  }

  private safeSendControl(msg: TransferMessage): void {
    try {
      this.peer.sendControl(msg);
    } catch {}
  }

  private emitProgress(progress: TransferProgress): void {
    this.progressHandlers.forEach((handler) => handler(progress));
  }

  private failOutgoing(reason: string): void {
    if (!this.outgoing) return;
    const out = this.outgoing;
    this.outgoing = null;

    out.aborted = true;
    if (out.timer) clearTimeout(out.timer);

    out.reject(new Error(reason));
  }

  private failIncoming(reason: string, notify = true): void {
    if (!this.incoming) return;
    const inc = this.incoming;
    this.incoming = null;

    if (inc.timer) clearTimeout(inc.timer);
    inc.sink?.abort();

    if (notify) {
      this.errorHandlers.forEach((handler) => handler(inc.fileId, reason));
    }
  }

  async sendFile(file: File, fileId = generateId()): Promise<void> {
    if (this.outgoing) throw new Error("Another file is being sent");
    if (file.size > MAX_FILE_SIZE) throw new Error("File is too large");

    this.safeSendControl({
      v: 1,
      type: "FILE_OFFER",
      payload: {
        fileId: fileId,
        name: file.name,
        size: file.size,
        mimeType: file.type || "application/octet-stream",
      },
    });

    const out: OutgoingTransfer = {
      fileId,
      state: "offered",
      aborted: false,
      timer: setTimeout(() => {
        this.safeSendControl({
          v: 1,
          type: "FILE_CANCEL",
          payload: { fileId },
        });
        this.failOutgoing("Offer timed out");
      }, ACCEPT_TIMEOUT_MS),
      resolveAccept: null,
      resolveReceived: null,
      reject: () => {},
    };

    this.outgoing = out;

    try {
      await new Promise<void>((resolve, reject) => {
        out.resolveAccept = resolve;
        out.reject = reject;
      });

      if (out.timer) {
        clearTimeout(out.timer);
        out.timer = null;
      }

      out.state = "sending";

      let lastProgressAt = 0;
      for (
        let blockStart = 0;
        blockStart < file.size;
        blockStart += READ_BLOCK_SIZE
      ) {
        if (out.aborted) throw new Error("Transfer cancelled");
        const block = await file
          .slice(blockStart, blockStart + READ_BLOCK_SIZE)
          .arrayBuffer();

        for (let offset = 0; offset < block.byteLength; offset += CHUNK_SIZE) {
          if (out.aborted) throw new Error("Transfer cancelled");
          if (this.peer.getBufferedAmount() > MAX_BUFFERED_AMOUNT) {
            await this.peer.waitForDrain();
            if (out.aborted) throw new Error("Transfer cancelled");
          }

          const chunk = block.slice(offset, offset + CHUNK_SIZE);
          this.peer.sendBinary(chunk);

          const transferred = blockStart + offset + chunk.byteLength;
          const now = Date.now();
          if (
            now - lastProgressAt >= PROGRESS_INTERVAL_MS ||
            transferred === file.size
          ) {
            lastProgressAt = now;
            this.emitProgress({
              fileId,
              direction: "send",
              transferred,
              total: file.size,
            });
          }
        }
      }
      if (out.aborted) throw new Error("Transfer cancelled");

      this.safeSendControl({
        v: 1,
        type: "FILE_COMPLETE",
        payload: { fileId },
      });

      out.state = "waiting_received";

      await new Promise<void>((resolve, reject) => {
        out.resolveReceived = resolve;
        out.reject = reject;
      });
    } finally {
      if (out.timer) {
        clearTimeout(out.timer);
        out.timer = null;
      }
      if (this.outgoing === out) {
        this.outgoing = null;
      }
    }
  }

  cancelOutgoing(fileId: string): void {
    if (!this.outgoing || this.outgoing.fileId !== fileId) return;
    this.safeSendControl({
      v: 1,
      type: "FILE_CANCEL",
      payload: {
        fileId,
      },
    });
    this.failOutgoing("Transfer canceled");
  }

  private async handleControl(msg: TransferMessage) {
    const fileId = msg.payload.fileId;
    if (msg.type === "FILE_OFFER") {
      if (this.incoming || msg.payload.size > MAX_FILE_SIZE) {
        this.safeSendControl({
          v: 1,
          type: "FILE_REJECT",
          payload: { fileId },
        });
        return;
      }
      const incoming = {
        fileId,
        name: msg.payload.name,
        size: msg.payload.size,
        mimeType: msg.payload.mimeType,
        receivedBytes: 0,
        state: "offered" as const,
        sink: null,
        lastProgressAt: 0,
        timer: setTimeout(() => {
          if (this.incoming?.fileId !== fileId) return;
          this.safeSendControl({
            v: 1,
            type: "FILE_REJECT",
            payload: { fileId },
          });
          this.failIncoming("Offer timed out", false);
        }, ACCEPT_TIMEOUT_MS),
      };

      this.incoming = incoming;
      this.incomingOfferHandler.forEach((handler) => {
        handler({
          fileId,
          name: incoming.name,
          size: incoming.size,
          mimeType: incoming.mimeType,
        });
      });
    } else if (msg.type == "FILE_ACCEPT") {
      if (
        this.outgoing?.fileId === fileId &&
        this.outgoing.state === "offered"
      ) {
        this.outgoing.resolveAccept?.();
      }
    } else if (msg.type == "FILE_REJECT") {
      if (this.outgoing?.fileId === fileId) {
        this.failOutgoing("file rejected");
      }
    } else if (msg.type == "FILE_RECEIVED") {
      if (
        this.outgoing?.fileId === fileId &&
        this.outgoing.state === "waiting_received"
      ) {
        this.outgoing.resolveReceived?.();
      }
    } else if (msg.type == "FILE_CANCEL") {
      if (this.outgoing?.fileId === fileId) {
        this.failOutgoing("Cancelled by peer");
      }
      if (this.incoming?.fileId === fileId) {
        this.failIncoming("Cancelled by peer");
      }
    } else if (msg.type == "FILE_ERROR") {
      if (this.outgoing?.fileId === fileId) {
        this.failOutgoing(msg.payload.message);
      }
      if (this.incoming?.fileId === fileId) {
        this.failIncoming(msg.payload.message);
      }
    } else if (msg.type === "FILE_COMPLETE") {
      const incoming = this.incoming;
      if (
        !incoming ||
        incoming.fileId !== fileId ||
        incoming.state !== "receiving"
      ) {
        return;
      }

      if (incoming.receivedBytes !== incoming.size) {
        this.safeSendControl({
          v: 1,
          type: "FILE_ERROR",
          payload: {
            fileId: msg.payload.fileId,
            message: "Size mismatch",
          },
        });

        this.failIncoming("Size mismatch");
        return;
      }
      this.incoming = null;

      const blob = await incoming.sink!.finish();
      if (!blob) {
        this.safeSendControl({
          v: 1,
          type: "FILE_ERROR",
          payload: { fileId, message: "Failed to finalize received file" },
        });
        this.errorHandlers.forEach((handler) =>
          handler(fileId, "Failed to finalize received file"),
        );
        return;
      }

      this.safeSendControl({
        v: 1,
        type: "FILE_RECEIVED",
        payload: { fileId },
      });

      this.doneHandlers.forEach((handler) => {
        handler({
          fileId: incoming.fileId,
          name: incoming.name,
          size: incoming.size,
          blob,
        });
      });
    }
  }

  private handleBinary(chunk: ArrayBuffer): void {
    const incoming = this.incoming;
    if (!incoming || incoming.state !== "receiving" || !incoming.sink) return;

    incoming.receivedBytes += chunk.byteLength;
    if (incoming.receivedBytes > incoming.size) {
      const { fileId } = incoming;
      this.safeSendControl({
        v: 1,
        type: "FILE_ERROR",
        payload: { fileId, message: "Received bytes exceed file size" },
      });
      this.failIncoming("Received bytes exceed file size");
      return;
    }

    incoming.sink.write(chunk);
    const now = Date.now();
    if (
      now - incoming.lastProgressAt > PROGRESS_INTERVAL_MS ||
      incoming.receivedBytes === incoming.size
    ) {
      incoming.lastProgressAt = now;

      const progress: TransferProgress = {
        fileId: incoming.fileId,
        direction: "receive",
        transferred: incoming.receivedBytes,
        total: incoming.size,
      };
      this.progressHandlers.forEach((handler) => handler(progress));
    }
  }

  acceptIncoming(fileId: string): void {
    const incoming = this.incoming;
    if (
      !incoming ||
      incoming.fileId !== fileId ||
      incoming.state !== "offered"
    ) {
      return;
    }
    if (incoming.timer !== null) clearTimeout(incoming.timer);

    incoming.sink = new MemorySink(incoming.mimeType);
    incoming.state = "receiving";
    this.safeSendControl({
      v: 1,
      type: "FILE_ACCEPT",
      payload: { fileId },
    });
  }

  rejectIncoming(fileId: string): void {
    if (
      !this.incoming ||
      this.incoming.fileId !== fileId ||
      this.incoming.state !== "offered"
    ) {
      return;
    }
    this.safeSendControl({
      v: 1,
      type: "FILE_REJECT",
      payload: { fileId },
    });

    this.failIncoming("Rejected", false);
  }

  cancelIncoming(fileId: string): void {
    if (!this.incoming || this.incoming.fileId !== fileId) return;
    this.safeSendControl({
      v: 1,
      type: "FILE_CANCEL",
      payload: { fileId },
    });

    this.failIncoming("Transfer failed", false);
  }

  onDone(handler: (file: ReceivedFile) => void): () => void {
    this.doneHandlers.add(handler);
    return () => {
      this.doneHandlers.delete(handler);
    };
  }

  onProgress(handler: (p: TransferProgress) => void): () => void {
    this.progressHandlers.add(handler);
    return () => {
      this.progressHandlers.delete(handler);
    };
  }

  onIncomingOffer(handler: (offer: IncomingOffer) => void): () => void {
    this.incomingOfferHandler.add(handler);

    return () => {
      this.incomingOfferHandler.delete(handler);
    };
  }

  onError(handler: (fileId: string, msg: string) => void): () => void {
    this.errorHandlers.add(handler);

    return () => {
      this.errorHandlers.delete(handler);
    };
  }

  destroy(): void {
    this.unsubscribeMessage();
    this.unsubscribeClose();
    this.incoming?.sink?.abort();
    this.failOutgoing("Transfer manager destroyed");
    this.failIncoming("Transfer manager destroyed", false);
  }
}
