import { useState, useEffect, useRef } from "react";
import { SIGNALING_URL } from "@/core/config/index";
import { SignalingClient } from "@/core/signaling/client";
import { RiftPeer } from "@/core/webrtc/peer";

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

export function useCreatorPairing() {
  const [state, setState] = useState<CreatorState>({ status: "idle" });
  const clientRef = useRef<SignalingClient | null>(null);
  const peerRef = useRef<RiftPeer | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      peerRef.current?.close();
    };
  }, []);

  async function start() {
    peerRef.current?.close();
    peerRef.current = null;
    clearConnectTimeout();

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

        case "PEER_JOINED":
          if (peerRef.current) return;
          setState({
            status: "paired",
            iceServers: msg.payload.iceServers,
          });

          const peer = new RiftPeer("creator", msg.payload.iceServers, client);
          peerRef.current = peer;

          timeoutRef.current = setTimeout(() => {
            if (peerRef.current! !== peer) return;
            peer.close();
            client.close();
            setState({ status: "ended", reason: "Couldn't connect directly" });
          }, 20_000);

          peer.onOpen(() => {
            if (peerRef.current !== peer) return;
            clearConnectTimeout();
            setState({ status: "connected", peer });
          });

          peer.onStateChange((connState) => {
            if (peerRef.current !== peer) return;
            if (connState == "failed") {
              clearConnectTimeout();
              peer.close();
              client.close();
              setState({
                status: "ended",
                reason: "Couldn't connect directly",
              });
            }
          });

          peer.onClose(() => {
            if (peerRef.current !== peer) return;

            clearConnectTimeout();
            setState((prev) =>
              prev.status === "ended"
                ? prev
                : { status: "ended", reason: "Connection closed" },
            );
          });

          void peer.start();
          break;

        case "PEER_LEFT":
          if (
            msg.payload.reason === "disconnected" &&
            peerRef.current?.isOpen()
          ) {
            break;
          }
          clearConnectTimeout();
          peerRef.current?.close();
          client.close();
          setState({ status: "ended", reason: "Other device left" });
          break;

        case "SESSION_EXPIRED":
          setState({
            status: "ended",
            reason: "Session expired",
          });
          break;

        case "ERROR":
          setState({
            status: "ended",
            reason: msg.payload.message,
          });
          break;
      }
    });

    client.onClose(() => {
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
    peerRef.current?.close();
    clientRef.current?.close();
    setState({ status: "ended", reason: "Session cancelled" });
  }

  return { start, respond, cancel, state, clientRef };
}
