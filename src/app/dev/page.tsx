"use client";

import { useState, useRef, use } from "react";

import { SIGNALING_URL } from "@/core/config";
import { SignalingClient } from "@/core/signaling/client";

export default function DevPage() {
  const clientRef = useRef<SignalingClient | null>(null);
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");

  async function handleCreate() {
    setReply("");
    setError("");

    clientRef.current?.close();

    const client = new SignalingClient(SIGNALING_URL);
    clientRef.current = client;

    client.onMessage((msg) => {
      setReply(JSON.stringify(msg, null, 2));
    });
    client.onClose((event) => {
      console.log("Closed:", event.code, event.reason);
    });

    try {
      await client.connect();
      client.send("CREATE_SESSION", {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    }
  }
  return (
    <main>
      <button onClick={handleCreate}>Create Session</button>
      {error && <p>{error}</p>}
      {reply && <p>{reply}</p>}
    </main>
  );
}
