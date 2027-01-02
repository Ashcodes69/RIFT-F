import { useState, useEffect, useRef } from "react";
import { SIGNALING_URL } from "@/core/config";
import { SignalingClient } from "@/core/signaling/client";
import { ErrorCode } from "@/core/types/protocol";
import { RiftPeer } from "@/core/webrtc/peer";

const DISCONNECT_TIMEOUT_MS = 15_000;

export type JoinerState =
  | { status: "loading" }
  | { status: "no_link" }
  | { status: "ready"; sessionId: string; joinToken: string }
  | { status: "connecting" }
  | { status: "pending"; code: string }
  | { status: "paired"; iceServers: RTCIceServer[] }
  | { status: "connected"; peer: RiftPeer }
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
  const peerRef = useRef<RiftPeer | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectedRef = useRef(false);
  const disconnectTimeRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function clearDisconnectTimer() {
    if (disconnectTimeRef.current !== null) {
      clearTimeout(disconnectTimeRef.current);
      disconnectTimeRef.current = null;
    }
  }
  function clearConnectTimeout() {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }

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
      clearConnectTimeout();
      clearDisconnectTimer();
      peerRef.current?.close();
    };
  }, []);

  async function join(deviceName: string) {
    if (state.status !== "ready") return;

    const { sessionId, joinToken } = state;

    clientRef.current?.close();
    clearConnectTimeout();
    clearDisconnectTimer();
    peerRef.current?.close();
    peerRef.current = null;
    connectedRef.current = false;

    setState({ status: "connecting" });

    const client = new SignalingClient(SIGNALING_URL);
    clientRef.current = client;

    client.onMessage((msg) => {
      if (clientRef.current !== client) return;

      switch (msg.type) {
        case "JOIN_PENDING":
          setState({ status: "pending", code: msg.payload.code });
          break;
        case "PEER_JOINED": {
          if (peerRef.current) return;
          setState({ status: "paired", iceServers: msg.payload.iceServers });
          const peer = new RiftPeer("joiner", msg.payload.iceServers, client);
          peerRef.current = peer;

          timeoutRef.current = setTimeout(() => {
            if (peerRef.current !== peer) return;
            peer.close();
            client.close();
            setState({ status: "ended", reason: "Couldn't connect directly" });
          }, 20_000);

          peer.onOpen(() => {
            if (peerRef.current !== peer) return;
            connectedRef.current = true;
            clearDisconnectTimer();
            clearConnectTimeout();
            setState({ status: "connected", peer });
            client.close();
          });

          peer.onStateChange((connState) => {
            if (peerRef.current !== peer) return;
            if (connState === "connected") {
              clearDisconnectTimer();
            } else if (connState === "disconnected") {
              if (disconnectTimeRef.current === null) {
                disconnectTimeRef.current = setTimeout(() => {
                  disconnectTimeRef.current = null;
                  connectedRef.current = false;
                  peer.close();
                  peerRef.current = null;
                  setState({
                    status: "ended",
                    reason: "The other device left",
                  });
                }, DISCONNECT_TIMEOUT_MS);
              }
            } else if (connState === "failed") {
              clearConnectTimeout();
              clearDisconnectTimer();
              connectedRef.current = false;
              peer.close();
              client.close();
              setState({
                status: "ended",
                reason: "Connection failed",
              });
            }
          });

          peer.onClose(() => {
            if (peerRef.current !== peer) return;
            clearConnectTimeout();
            clearDisconnectTimer();
            const wasConnected = connectedRef.current;
            connectedRef.current = false;
            setState((prev) =>
              prev.status === "ended"
                ? prev
                : {
                    status: "ended",
                    reason: wasConnected
                      ? "The other device left"
                      : "Connection closed",
                  },
            );
          });
          break;
        }
        case "JOIN_REJECTED":
          setState({ status: "ended", reason: "The other device said no." });
          client.close();
          break;
        case "PEER_LEFT":
          if (msg.payload.reason === "disconnected" && peerRef.current) {
            break;
          }
          clearConnectTimeout();
          clearDisconnectTimer();
          peerRef.current?.close();
          client.close();
          setState({ status: "ended", reason: "Other device left" });
          break;
        case "SESSION_EXPIRED":
          clearConnectTimeout();
          clearDisconnectTimer();
          peerRef.current?.close();
          peerRef.current = null;
          client.close();
          setState({ status: "ended", reason: "Session expired" });

          break;
        case "ERROR":
          clearConnectTimeout();
          clearDisconnectTimer();
          peerRef.current?.close();
          peerRef.current = null;
          client.close();
          setState({
            status: "ended",
            reason: friendlyError(msg.payload.code),
          });
          break;
      }
    });

    client.onClose(() => {
      if (connectedRef.current) return;
      if (clientRef.current !== client) return;

      setState((prev) =>
        prev.status === "connected" || prev.status === "ended"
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
    clearConnectTimeout();
    clearDisconnectTimer();
    peerRef.current?.close();
    clientRef.current?.close();
    connectedRef.current = false;
    setState({ status: "ended", reason: "You left the session" });
  }

  return { state, join, leave };
}
