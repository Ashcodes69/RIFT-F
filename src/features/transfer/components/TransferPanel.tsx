"use client";
import { RiftPeer } from "@/core/webrtc/peer";
import { useTransfers } from "@/features/transfer/useTransfers";

export default function TransferPanel({ peer }: { peer: RiftPeer }) {
  const { transfers, sendFile, accept, reject, cancel, saveFile } =
    useTransfers(peer);
  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    void sendFile(file);
    e.target.value = "";
  }
  return (
    <div>
      <input type="file" onChange={handleFileChange} />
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

              {item.direction === "receive" &&
                item.status === "done" &&
                item.blob && (
                  <button type="button" onClick={() => saveFile(item.fileId)}>
                    Save
                  </button>
                )}

              {item.status === "error" && <div>{item.error}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
