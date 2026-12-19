import { useState, useEffect, useRef } from "react";
import { SIGNALING_URL } from "@/core/config/index";
import { SignalingClient } from "@/core/signaling/client";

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
  | { status: "ended"; reason: string };

export function useCreatorPairing() {
  const [state, setState] = useState<CreatorState>({ status: "idle" });
  const clientRef = useRef<SignalingClient | null>(null);

  useEffect(() => {
    return () => {
      clientRef.current?.close();
    };
  }, []);

  async function start() {
    clientRef.current?.close();
    setState({ status: "connecting" });

    const client = new SignalingClient(SIGNALING_URL);
    clientRef.current = client;

    client.onMessage((msg) => {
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
          setState({
            status: "paired",
            iceServers: msg.payload.iceServers,
          });
          break;

        case "PEER_LEFT":
          setState({
            status: "ended",
            reason: "Other device left",
          });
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
        prev.status === "paired" || prev.status === "ended"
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
    clientRef.current?.close();
    setState({ status: "ended", reason: "Session cancelled" });
  }

  return { start, respond, cancel, state, clientRef };
}
