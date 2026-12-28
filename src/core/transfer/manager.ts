import { RiftPeer } from "@/core/webrtc/peer";
import { TransferMessage } from "@/core/types/transfer";
import { FileSink } from "@/core/storage/sink";
import { MemorySink } from "@/core/storage/memory-sink";
import { generateId } from "@/core/utils/id";

const CHUNK_SIZE = 16 * 1024;
const MAX_BUFFERED_AMOUNT = 1024 * 1024;

export type TransferProgress = {
  fileId: string;
  transferred: number;
  total: number;
};
export type IncomingTransfer = {
  fileId: string;
  name: string;
  size: number;
  receivedBytes: number;
  sink: FileSink;
};
export type ReceivedFile = {
  fileId: string;
  name: string;
  size: number;
  blob: Blob;
};

export class TransferManager {
  private peer: RiftPeer;
  private unsubscribeMessage: () => void;

  private acceptResolver: ((accepted: boolean) => void) | null = null;
  private receivedResolver: (() => void) | null = null;

  private incoming: IncomingTransfer | null = null;
  private progressHandlers = new Set<(p: TransferProgress) => void>();
  private doneHandlers = new Set<(file: ReceivedFile) => void>();
  private errorHandlers = new Set<(msg: string) => void>();

  constructor(peer: RiftPeer) {
    this.peer = peer;

    this.unsubscribeMessage = peer.onMessage((data) => {
      if (typeof data === "string") {
        try {
          const msg = JSON.parse(data);
          this.handleControl(msg);
        } catch {}
      } else if (data instanceof ArrayBuffer) {
        this.handleBinary(data);
      }
    });
  }

  private async handleControl(msg: TransferMessage) {
    if (msg.type === "FILE_OFFER") {
      this.incoming = {
        fileId: msg.payload.fileId,
        name: msg.payload.name,
        size: msg.payload.size,
        receivedBytes: 0,
        sink: new MemorySink(msg.payload.mimeType),
      };

      this.peer.sendControl({
        v: 1,
        type: "FILE_ACCEPT",
        payload: { fileId: msg.payload.fileId },
      });
    } else if (msg.type === "FILE_COMPLETE") {
      if (!this.incoming || this.incoming.fileId !== msg.payload.fileId) {
        return;
      }
      if (this.incoming.receivedBytes !== this.incoming.size) {
        this.incoming.sink.abort();
        this.peer.sendControl({
          v: 1,
          type: "FILE_ERROR",
          payload: {
            fileId: msg.payload.fileId,
            message: "Size mismatch",
          },
        });

        this.incoming = null;
        this.errorHandlers.forEach((handler) => handler("Size mismatch"));
        return;
      }
      const blob = await this.incoming.sink.finish();
      this.peer.sendControl({
        v: 1,
        type: "FILE_RECEIVED",
        payload: { fileId: msg.payload.fileId },
      });

      if (blob !== null) {
        const receivedFile: ReceivedFile = {
          fileId: this.incoming.fileId,
          name: this.incoming.name,
          size: this.incoming.size,
          blob,
        };
        this.doneHandlers.forEach((handler) => handler(receivedFile));
      }
      this.incoming = null;
    } else if (msg.type === "FILE_ACCEPT") {
      this.acceptResolver?.(true);
      this.acceptResolver = null;
    } else if (msg.type === "FILE_REJECT") {
      this.acceptResolver?.(false);
      this.acceptResolver = null;
    } else if (msg.type === "FILE_RECEIVED") {
      this.receivedResolver?.();
      this.receivedResolver = null;
    }
  }

  private handleBinary(chunk: ArrayBuffer): void {
    if (!this.incoming) return;

    this.incoming.receivedBytes += chunk.byteLength;
    if (this.incoming.receivedBytes > this.incoming.size) {
      const { fileId } = this.incoming;
      this.incoming.sink.abort();
      this.peer.sendControl({
        v: 1,
        type: "FILE_ERROR",
        payload: { fileId, message: "Received bytes exceed file size" },
      });
      this.incoming = null;
      return;
    }

    this.incoming.sink.write(chunk);

    const progress: TransferProgress = {
      fileId: this.incoming.fileId,
      transferred: this.incoming.receivedBytes,
      total: this.incoming.size,
    };
    this.progressHandlers.forEach((handler) => handler(progress));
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

  async sendFile(file: File): Promise<void> {
    const fileId = generateId();
    this.peer.sendControl({
      v: 1,
      type: "FILE_OFFER",
      payload: {
        fileId: fileId,
        name: file.name,
        size: file.size,
        mimeType: file.type || "application/octet-stream",
      },
    });

    const accepted = await new Promise<boolean>((resolve) => {
      this.acceptResolver = resolve;
    });

    if (!accepted) {
      throw new Error("File rejected");
    }

    for (let ofFset = 0; ofFset < file.size; ofFset += CHUNK_SIZE) {
      if (this.peer.getBufferedAmount() > MAX_BUFFERED_AMOUNT) {
        await this.peer.waitForDrain();
      }

      const buffer = await file
        .slice(ofFset, ofFset + CHUNK_SIZE)
        .arrayBuffer();
      this.peer.sendBinary(buffer);

      this.progressHandlers.forEach((handler) =>
        handler({
          fileId: fileId,
          transferred: ofFset + buffer.byteLength,
          total: file.size,
        }),
      );
    }
    
    this.peer.sendControl({
      v: 1,
      type: "FILE_COMPLETE",
      payload: { fileId: fileId },
    });

    await new Promise<void>((resolve) => {
      this.receivedResolver = resolve;
    });
  }

  onError(handler: (msg: string) => void): () => void {
    this.errorHandlers.add(handler);
    return () => {
      this.errorHandlers.delete(handler);
    };
  }

  destroy(): void {
    this.unsubscribeMessage();
    this.incoming?.sink.abort();
  }
}
