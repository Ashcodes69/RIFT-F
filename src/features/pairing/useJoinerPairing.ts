import { useState, useEffect, useRef } from "react";
import { SIGNALING_URL } from "@/core/config";
import { SignalingClient } from "@/core/signaling/client";
import { ErrorCode } from "@/core/types/protocol";

export type JoinerState =
  | { status: "loading" }
  | { status: "no_link" }
  | { status: "ready"; sessionId: string; joinToken: string }
  | { status: "connecting" }
  | { status: "pending"; code: string }
  | { status: "paired"; iceServers: RTCIceServer[] }
  | { status: "ended"; reason: string };

function friendlyError(code: ErrorCode): string {
  switch (code) {
    case "SESSION_NOT_FOUND":
      return "This QR code expired or doesn't exist";
    case "INVALID_TOKEN":
      return "This link isn't valid";
    case "SESSION_FULL":
      return "Someone else already joined";
    case "RATE_LIMITED":
      return "Too many requests. Please try again in a moment";
    default:
      return "Something went wrong";
  }
}

export function useJoinerPairing() {
  const [state, setState] = useState<JoinerState>({ status: "loading" });

  const clientRef = useRef<SignalingClient | null>(null);
  const hasReadHashRef = useRef(false);

  useEffect(() => {
    if (hasReadHashRef.current === true) return;
    hasReadHashRef.current = true;

    const params = new URLSearchParams(window.location.hash.slice(1));
    const sessionId = params.get("s");
    const joinToken = params.get("t");

    if (sessionId && joinToken) {
      window.history.replaceState(null, "", "/join");
      queueMicrotask(() => {
        setState({ status: "ready", sessionId, joinToken });
      });
    } else {
      queueMicrotask(() => {
        setState({ status: "no_link" });
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      clientRef.current?.close();
    };
  }, []);

  async function join(deviceName: string) {
    if (state.status !== "ready") return;

    const { sessionId, joinToken } = state;

    clientRef.current?.close();
    setState({ status: "connecting" });

    const client = new SignalingClient(SIGNALING_URL);
    clientRef.current = client;

    client.onMessage((msg) => {
      if (clientRef.current !== client) return;

      switch (msg.type) {
        case "JOIN_PENDING":
          setState({ status: "pending", code: msg.payload.code });
          break;
        case "PEER_JOINED":
          setState({ status: "paired", iceServers: msg.payload.iceServers });
          break;
        case "JOIN_REJECTED":
          setState({ status: "ended", reason: "The other device said no." });
          client.close();
          break;
        case "PEER_LEFT":
          setState({ status: "ended", reason: "Other device left" });
          client.close();
          break;
        case "SESSION_EXPIRED":
          setState({ status: "ended", reason: "Session expired" });
          client.close();
          break;
        case "ERROR":
          setState({
            status: "ended",
            reason: friendlyError(msg.payload.code),
          });
          client.close();
          break;
      }
    });

    client.onClose(() => {
      if (clientRef.current !== client) return;

      setState((prev) =>
        prev.status === "paired" || prev.status === "ended"
          ? prev
          : { status: "ended", reason: "Connection closed" },
      );
    });

    try {
      await client.connect();
      client.send("JOIN_SESSION", { sessionId, joinToken, deviceName });
    } catch {
      setState({ status: "ended", reason: "Can't reach server" });
    }
  }

  function leave() {
    try {
      clientRef.current?.send("LEAVE_SESSION", {});
    } catch {}

    clientRef.current?.close();
    setState({ status: "ended", reason: "You left the session" });
  }

  return { state, join, leave };
}
