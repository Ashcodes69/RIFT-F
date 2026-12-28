"use client";
import { useEffect, useRef, useState } from "react";
import { RiftPeer } from "@/core/webrtc/peer";
import { TransferManager } from "@/core/transfer/manager";

type DownloadItem = { name: string; size: number; url: string };

export default function TransferTest({ peer }: { peer: RiftPeer }) {
  const managerRef = useRef<TransferManager | null>(null);
  const [status, setStatus] = useState("Ready");
  const [download, setDownload] = useState<DownloadItem | null>(null);

  useEffect(() => {
    const manager = new TransferManager(peer);
    managerRef.current = manager;

    manager.onProgress((p) => {
      const pct = Math.round((p.transferred / p.total) * 100);
      setStatus(`Transferring... ${pct}%`);
    });

    manager.onDone((file) => {
      setDownload((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return {
          name: file.name,
          size: file.size,
          url: URL.createObjectURL(file.blob),
        };
      });
      setStatus(`Received: ${file.name}`);
    });

    manager.onError((msg) => setStatus(`Error: ${msg}`));

    return () => {
      manager.destroy();
    };
  }, [peer]);

  // Revoke object URL on unmount
  useEffect(() => {
    return () => {
      if (download) URL.revokeObjectURL(download.url);
    };
  }, [download]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !managerRef.current) return;

    setStatus(`Sending ${file.name}...`);
    try {
      await managerRef.current.sendFile(file);
      setStatus(`Sent ${file.name}!`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Send failed");
    }
  }

  return (
    <div>
      <input type="file" onChange={handleFileChange} />
      <p>{status}</p>
      {download && (
        <a href={download.url} download={download.name}>
          Download {download.name} ({download.size} bytes)
        </a>
      )}
    </div>
  );
}
