"use client";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useCreatorPairing } from "@/features/pairing/useCreatorPairing";
import TransferPanel from "@/features/transfer/components/TransferPanel";

function Countdown({ expiresAt }: { expiresAt: number }) {
  const getSecondsLeft = () =>
    Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  const [secondsLeft, setSecondsLeft] = useState(getSecondsLeft);
  useEffect(() => {
    const id = setInterval(() => {
      setSecondsLeft(getSecondsLeft());
    }, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return <p>Expires in {secondsLeft}</p>;
}
export default function CreatorPanel() {
  const { state, start, respond, cancel } = useCreatorPairing();

  switch (state.status) {
    case "idle":
      return <button onClick={start}>Create QR</button>;

    case "connecting":
      return <p>Connecting...</p>;

    case "waiting": {
      const joinUrl = `${window.location.origin}/join#s=${state.sessionId}&t=${state.joinToken}`;
      return (
        <div>
          <QRCodeSVG size={220} value={joinUrl} />
          <Countdown key={state.expiresAt} expiresAt={state.expiresAt} />
          <p>{joinUrl}</p>
          <button onClick={cancel}>Cancel</button>
        </div>
      );
    }

    case "pending":
      return (
        <div>
          <p>{state.deviceName}</p>
          <h1>{state.code}</h1>
          <Countdown key={state.expiresAt} expiresAt={state.expiresAt} />
          <button onClick={() => respond(true)}>Accept</button>
          <button onClick={() => respond(false)}>Reject</button>
        </div>
      );

    case "paired":
      return (
        <div>
          <p>Connecting securely...</p>
          <button onClick={cancel}>Cancel</button>
        </div>
      );
    case "connected":
      return (
        <div>
          <p>Connected</p>
          <TransferPanel peer={state.peer} />
          <button onClick={cancel}>Cancel</button>
        </div>
      );

    case "ended":
      return (
        <div>
          <p>{state.reason}</p>
          <button onClick={start}>Start again</button>
        </div>
      );
  }
}
