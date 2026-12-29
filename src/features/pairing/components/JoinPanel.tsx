"use client";
import { useState, useEffect, startTransition } from "react";
import Link from "next/link";
import { useJoinerPairing } from "@/features/pairing/useJoinerPairing";
import TransferPanel from "@/features/transfer/components/TransferPanel";

export default function JoinPanel() {
  const { state, join, leave } = useJoinerPairing();

  const [deviceName, setDeviceName] = useState("");
  useEffect(() => {
    startTransition(() => {
      setDeviceName(`Device ${Math.floor(1000 + Math.random() * 9000)}`);
    });
  }, []);

  switch (state.status) {
    case "loading":
      return null;
    case "no_link":
      return (
        <div>
          <p>Scan a RIFT QR Code to join</p>
          <Link href="/">Go Home</Link>
        </div>
      );
    case "ready":
      return (
        <div>
          <input
            type="text"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            maxLength={32}
          />
          <button
            disabled={deviceName.trim().length === 0}
            onClick={() => join(deviceName.trim())}
          >
            Join
          </button>
        </div>
      );
    case "connecting":
      return (
        <div>
          <p>Connecting...</p>
        </div>
      );
    case "pending":
      return (
        <div>
          <p>Waiting for approval, Check that this code matches:</p>
          <h1>{state.code}</h1>
          <button onClick={() => leave()}>Cancel</button>
        </div>
      );
    case "paired":
      return (
        <div>
          <p>Connecting securely...</p>
          <button onClick={() => leave()}>Cancel</button>
        </div>
      );

    case "connected":
      return (
        <div>
          <p>Connected</p>
          <TransferPanel peer={state.peer} />
          <button onClick={() => leave()}>Cancel</button>
        </div>
      );
    case "ended":
      return (
        <div>
          <p>{state.reason}</p>
          <Link href="/">Go Home</Link>
        </div>
      );
  }
}
