import { useState, useEffect, useRef } from "react";
import { SIGNALING_URL } from "@/core/config/index";
import { SignalingClient } from "@/core/signaling/client";
import { RiftPeer } from "@/core/webrtc/peer";
import { ErrorCode } from "@/core/types/protocol";

const DISCONNECT_TIMEOUT_MS = 15_000;

export type CreatorState =
  | { status: "idle" }
  | { status: "connecting" }
  | {
      status: "waiting";
      sessionId: string;
      joinToken: string;
      expiresAt: number;
    }
  | {
      status: "pending";
      requestId: string;
      deviceName: string;
      code: string;
      expiresAt: number;
    }
  | { status: "paired"; iceServers: RTCIceServer[] }
  | { status: "ended"; reason: string }
  | { status: "connected"; peer: RiftPeer };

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

export function useCreatorPairing() {
  const [state, setState] = useState<CreatorState>({ status: "idle" });
  const clientRef = useRef<SignalingClient | null>(null);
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
    return () => {
      clientRef.current?.close();
      clearConnectTimeout();
      clearDisconnectTimer();
      peerRef.current?.close();
    };
  }, []);

  async function start() {
    peerRef.current?.close();
    peerRef.current = null;
    connectedRef.current = false;
    clearConnectTimeout();
    clearDisconnectTimer();

    clientRef.current?.close();
    setState({ status: "connecting" });

    const client = new SignalingClient(SIGNALING_URL);
    clientRef.current = client;

    client.onMessage((msg) => {
      if (clientRef.current !== client) return;
      switch (msg.type) {
        case "SESSION_CREATED":
          setState({
            status: "waiting",
            sessionId: msg.payload.sessionId,
            joinToken: msg.payload.joinToken,
            expiresAt: Date.now() + msg.payload.expiresIn * 1000,
          });
          break;

        case "JOIN_REQUEST":
          setState((prev) => ({
            status: "pending",
            requestId: msg.payload.requestId,
            deviceName: msg.payload.deviceName,
            code: msg.payload.code,
            expiresAt: prev.status === "waiting" ? prev.expiresAt : Date.now(),
          }));
          break;

        case "PEER_JOINED": {
          if (peerRef.current) return;
          setState({
            status: "paired",
            iceServers: msg.payload.iceServers,
          });

          const peer = new RiftPeer("creator", msg.payload.iceServers, client);
          peerRef.current = peer;

          timeoutRef.current = setTimeout(() => {
            if (peerRef.current! === peer) return;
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

          void peer.start();
          break;
        }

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
          setState({
            status: "ended",
            reason: "Session expired",
          });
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
      if (clientRef.current !== client) {
        return;
      }

      setState((prev) =>
        prev.status === "connected" || prev.status === "ended"
          ? prev
          : { status: "ended", reason: "Connection closed" },
      );
    });

    try {
      await client.connect();
      client.send("CREATE_SESSION", {});
    } catch (err) {
      setState({
        status: "ended",
        reason: err instanceof Error ? err.message : "Can't reach server",
      });
    }
  }

  function respond(accepted: boolean) {
    if (state.status !== "pending" || !clientRef.current) {
      return;
    }

    clientRef.current.send("JOIN_RESPONSE", {
      requestId: state.requestId,
      accepted,
    });

    if (!accepted) {
      clientRef.current.close();
      setState({ status: "ended", reason: "Request rejected" });
    }
  }

  function cancel() {
    try {
      clientRef.current?.send("LEAVE_SESSION", {});
    } catch (error) {}
    clearConnectTimeout();
    clearDisconnectTimer();
    peerRef.current?.close();
    clientRef.current?.close();
    connectedRef.current = false;
    setState({ status: "ended", reason: "Session cancelled" });
  }

  return { start, respond, cancel, state, clientRef };
}
