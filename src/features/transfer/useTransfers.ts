import { TransferManager, TransferError } from "@/core/transfer/manager";
import { generateId } from "@/core/utils/id";
import { RiftPeer } from "@/core/webrtc/peer";
import { useEffect, useRef, useState } from "react";

export type TransferStatus =
  | "offered"
  | "transferring"
  | "done"
  | "rejected"
  | "cancelled"
  | "error";

export type TransferItem = {
  fileId: string;
  name: string;
  size: number;
  direction: "send" | "receive";
  status: TransferStatus;
  transferred: number;
  blob?: Blob;
  error?: string;
};

export function useTransfers(peer: RiftPeer) {
  const [transfers, setTransfers] = useState<TransferItem[]>([]);

  const managerRef = useRef<TransferManager | null>(null);

  function updateItem(fileId: string, patch: Partial<TransferItem>) {
    setTransfers((prev) =>
      prev.map((item) =>
        item.fileId === fileId ? { ...item, ...patch } : item,
      ),
    );
  }

  useEffect(() => {
    const manager = new TransferManager(peer);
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
        },
      ]),
    );

    manager.onProgress((p) =>
      updateItem(p.fileId, {
        status: "transferring",
        transferred: p.transferred,
      }),
    );

    manager.onDone((file) =>
      updateItem(file.fileId, {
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
    };
  }, [peer]);

  async function sendFile(file: File) {
    const fileId = generateId();
    if (!managerRef.current) {
      setTransfers((prev) => [
        ...prev,
        {
          fileId,
          name: file.name,
          size: file.size,
          direction: "send",
          status: "offered",
          transferred: 0,
        },
      ]);
      return;
    }

    try {
      await managerRef.current?.sendFile(file, fileId);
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
          error: err instanceof Error ? err.message : "Send failed",
        });
      }
    }
  }

  function accept(fileId: string) {
    if (managerRef.current?.acceptIncoming(fileId))
      updateItem(fileId, { status: "transferring" });
  }

  function reject(fileId: string) {
    if (managerRef.current?.rejectIncoming(fileId))
      updateItem(fileId, { status: "rejected" });
  }

  function cancel(fileId: string, direction: "send" | "receive") {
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

    updateItem(fileId, { blob: undefined });
  }

  return { transfers, sendFile, accept, reject, cancel, saveFile };
}
