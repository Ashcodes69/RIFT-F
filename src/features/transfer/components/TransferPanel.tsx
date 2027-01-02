"use client";
import { RiftPeer } from "@/core/webrtc/peer";
import { useTransfers } from "@/features/transfer/useTransfers";
import { useWakeLock } from "../useWakeLock";
import { useEffect } from "react";

export default function TransferPanel({ peer }: { peer: RiftPeer }) {
  const { transfers, enqueue, notice, accept, reject, cancel, saveFile } =
    useTransfers(peer);
  const hasActiveTransfer = transfers.some(
    (t) =>
      t.status === "queued" ||
      t.status === "offered" ||
      t.status === "transferring",
  );

  const hasUnsavedFile = transfers.some(
    (t) =>
      t.direction === "receive" && (t.status === "done" && Boolean(t.blob)),
  );

  const shouldWarnBeforeUnload = hasActiveTransfer || hasUnsavedFile;

  useWakeLock(hasActiveTransfer);

  useEffect(() => {
    if (!shouldWarnBeforeUnload) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [shouldWarnBeforeUnload]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files?.length) {
      enqueue(e.target.files);
    }
    e.target.value = "";
  }
  return (
    <div>
      <input type="file" multiple onChange={handleFileChange} />

      {notice && <p>{notice}</p>}

      <ul>
        {transfers.map((item) => {
          const pct =
            item.size > 0
              ? Math.round((item.transferred / item.size) * 100)
              : 100;
          return (
            <li key={item.fileId}>
              <div>
                {item.name} ({item.size}) -{" "}
                {item.direction === "send" ? "Sending" : "Receiving"} -{" "}
                {item.status}
              </div>

              {item.direction === "receive" && item.status === "offered" && (
                <div>
                  <button type="button" onClick={() => accept(item.fileId)}>
                    Accept
                  </button>
                  <button type="button" onClick={() => reject(item.fileId)}>
                    Reject
                  </button>
                </div>
              )}

              {item.status === "transferring" && (
                <div>
                  <progress value={item.transferred} max={item.size} />
                  <span>{pct}%</span>
                  <button
                    type="button"
                    onClick={() => cancel(item.fileId, item.direction)}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {item.direction === "send" && item.status === "offered" && (
                <div>
                  <span>Waiting for acceptance...</span>
                  <button
                    type="button"
                    onClick={() => cancel(item.fileId, item.direction)}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {item.direction === "send" && item.status === "queued" && (
                <div>
                  <span>Queued</span>
                  <button onClick={() => cancel(item.fileId, item.direction)}>
                    Cancel
                  </button>
                </div>
              )}

              {item.direction === "receive" &&
                item.status === "done" &&
                item.blob && (
                  <button type="button" onClick={() => saveFile(item.fileId)}>
                    Save
                  </button>
                )}

              {item.status === "error" && <div>{item.error}</div>}

              {item.direction === "receive" &&
                item.status === "done" &&
                item.saved && <span>Saved</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
