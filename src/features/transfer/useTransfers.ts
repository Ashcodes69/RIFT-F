import { TransferManager, TransferError } from "@/core/transfer/manager";
import { generateId } from "@/core/utils/id";
import { RiftPeer } from "@/core/webrtc/peer";
import { useEffect, useRef, useState } from "react";
import { SendQueue } from "@/core/transfer/send-queue";
import { MAX_QUEUE_SIZE } from "@/core/transfer/send-queue";

export type TransferStatus =
  | "offered"
  | "transferring"
  | "done"
  | "rejected"
  | "queued"
  | "cancelled"
  | "error";

export type TransferItem = {
  fileId: string;
  name: string;
  size: number;
  direction: "send" | "receive";
  status: TransferStatus;
  transferred: number;
  saved: boolean;
  blob?: Blob;
  error?: string;
};

export function useTransfers(peer: RiftPeer) {
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const managerRef = useRef<TransferManager | null>(null);
  const queueRef = useRef(new SendQueue());
  const runningRef = useRef(false);

  function updateItem(fileId: string, patch: Partial<TransferItem>) {
    setTransfers((prev) =>
      prev.map((item) =>
        item.fileId === fileId ? { ...item, ...patch } : item,
      ),
    );
  }

  function updateActiveItem(fileId: string, patch: Partial<TransferItem>) {
    setTransfers((prev) =>
      prev.map((item) => {
        if (item.fileId !== fileId) return item;
        if (item.status !== "offered" && item.status !== "transferring") {
          return item;
        }
        return { ...item, ...patch };
      }),
    );
  }

  function failQueuedItems(reason: string) {
    const remaining = queueRef.current.clear();
    if (remaining.length === 0) return;

    const remainingSet = new Set(remaining);
    setTransfers((prev) =>
      prev.map((item) =>
        remainingSet.has(item.fileId)
          ? { ...item, status: "error", error: reason }
          : item,
      ),
    );
  }

  useEffect(() => {
    const manager = new TransferManager(peer);
    const queue = queueRef.current;
    managerRef.current = manager;

    manager.onIncomingOffer((offer) =>
      setTransfers((prev) => [
        ...prev,
        {
          fileId: offer.fileId,
          name: offer.name,
          size: offer.size,
          direction: "receive",
          status: "offered",
          transferred: 0,
          saved: false,
        },
      ]),
    );

    manager.onProgress((p) =>
      updateActiveItem(p.fileId, {
        status: "transferring",
        transferred: p.transferred,
      }),
    );

    manager.onDone((file) =>
      updateActiveItem(file.fileId, {
        status: "done",
        transferred: file.size,
        blob: file.blob,
      }),
    );

    manager.onError((fileId, kind, msg) =>
      updateItem(fileId, {
        status: kind,
        error: kind === "error" ? msg : undefined,
      }),
    );

    return () => {
      manager.destroy();
      managerRef.current = null;
      queue.clear();
    };
  }, [peer]);

  function accept(fileId: string) {
    if (managerRef.current?.acceptIncoming(fileId))
      updateItem(fileId, { status: "transferring" });
  }

  function reject(fileId: string) {
    if (managerRef.current?.rejectIncoming(fileId))
      updateItem(fileId, { status: "rejected" });
  }

  function cancel(fileId: string, direction: "send" | "receive") {
    if (queueRef.current.remove(fileId)) {
      updateItem(fileId, { status: "cancelled" });
      return;
    }

    const ok =
      direction === "send"
        ? managerRef.current?.cancelOutgoing(fileId)
        : managerRef.current?.cancelIncoming(fileId);
    if (ok) updateItem(fileId, { status: "cancelled" });
  }

  function saveFile(fileId: string) {
    const item = transfers.find((t) => t.fileId === fileId);
    if (!item?.blob) return;

    const url = URL.createObjectURL(item.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = item.name;
    a.click();

    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);

    updateItem(fileId, { blob: undefined, saved: true });
  }

  function enqueue(fileList: FileList | File[]) {
    const newItems: TransferItem[] = [];
    let skipped = 0;

    for (const file of Array.from(fileList)) {
      const fileId = generateId();
      if (queueRef.current.add(fileId, file)) {
        newItems.push({
          fileId,
          name: file.name,
          size: file.size,
          direction: "send",
          status: "queued",
          transferred: 0,
          saved: false,
        });
      } else {
        skipped++;
      }
    }
    if (skipped > 0) {
      setNotice(
        `Queue limit is ${MAX_QUEUE_SIZE}. Skipped ${skipped} file(s).`,
      );
    } else {
      setNotice(null);
    }

    if (newItems.length > 0) {
      setTransfers((prev) => [...prev, ...newItems]);
    }
    void processQueue();
  }

  async function processQueue() {
    if (runningRef.current) return;
    runningRef.current = true;
    let entry;
    while ((entry = queueRef.current.next()) !== null) {
      const { fileId, file } = entry;
      const manager = managerRef.current;
      if (!manager || !peer.isOpen()) {
        updateItem(fileId, { status: "error", error: "Connection closed" });
        failQueuedItems("Connection closed");
        break;
      }

      updateItem(fileId, { status: "offered" });

      try {
        await manager.sendFile(file, fileId);
        updateItem(fileId, { status: "done", transferred: file.size });
      } catch (err) {
        if (err instanceof TransferError) {
          updateItem(fileId, {
            status: err.kind,
            error: err.kind === "error" ? err.message : undefined,
          });
        } else {
          updateItem(fileId, {
            status: "error",
            error: err instanceof Error ? err.message : "Send Failed",
          });
        }

        if (!peer.isOpen()) {
          failQueuedItems("Connection closed");
          break;
        }
      }
    }
    runningRef.current = false;
  }

  return { transfers, enqueue, notice, accept, reject, cancel, saveFile };
}
