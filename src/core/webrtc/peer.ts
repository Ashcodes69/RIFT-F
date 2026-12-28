import { SignalingClient } from "@/core/signaling/client";
import { ServerMessage } from "@/core/types/protocol";

const BUFFER_LOW_THRESHOLD = 256 * 1024;

export type PeerRole = "creator" | "joiner";

export class RiftPeer {
  private role: PeerRole;
  private signaling: SignalingClient;
  private pc: RTCPeerConnection;
  private channel: RTCDataChannel | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private remoteDescriptionSet = false;
  private closed = false;
  private unsubscribeSignaling: () => void;

  private openHandlers = new Set<() => void>();
  private closeHandlers = new Set<() => void>();
  private stateHandlers = new Set<(state: RTCPeerConnectionState) => void>();
  private messageHandlers = new Set<(data: string | ArrayBuffer) => void>();

  private queue: Promise<void> = Promise.resolve();

  constructor(
    role: PeerRole,
    iceServers: RTCIceServer[],
    signaling: SignalingClient,
  ) {
    this.role = role;
    this.signaling = signaling;
    this.pc = new RTCPeerConnection({ iceServers });

    this.pc.onicecandidate = (event) => {
      try {
        this.signaling.send("ICE_CANDIDATE", {
          candidate: event.candidate ? event.candidate.toJSON() : null,
        });
      } catch {}
    };

    this.pc.onconnectionstatechange = () => {
      for (const handler of this.stateHandlers) {
        handler(this.pc.connectionState);
      }
    };

    if (role === "joiner") {
      this.pc.ondatachannel = (event) => {
        this.setupChannel(event.channel);
      };
    }

    this.unsubscribeSignaling = this.signaling.onMessage((msg) => {
      this.queue = this.queue.then(() => this.handleSignalingMessage(msg));
    });
  }

  private setupChannel(channel: RTCDataChannel): void {
    this.channel = channel;

    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = BUFFER_LOW_THRESHOLD;

    channel.onopen = () => {
      for (const handler of this.openHandlers) {
        handler();
      }
    };
    channel.onclose = () => {
      for (const handler of this.closeHandlers) {
        handler();
      }
    };
    channel.onmessage = (event) => {
      for (const handler of this.messageHandlers) {
        handler(event.data);
      }
    };
  }

  async start(): Promise<void> {
    if (this.role !== "creator") return;

    const channel = this.pc.createDataChannel("rift-files");
    this.setupChannel(channel);

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);

    if (offer.sdp) {
      this.signaling.send("OFFER", { sdp: offer.sdp });
    }
  }

  private async handleSignalingMessage(msg: ServerMessage) {
    if (this.closed) return;
    try {
      switch (msg.type) {
        case "OFFER":
          if (this.role !== "joiner" || this.pc.signalingState !== "stable")
            return;

          await this.pc.setRemoteDescription({
            type: "offer",
            sdp: msg.payload.sdp,
          });
          this.remoteDescriptionSet = true;

          await this.flushCandidate();

          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);

          if (answer.sdp) {
            this.signaling.send("ANSWER", { sdp: answer.sdp });
          }
          break;

        case "ANSWER":
          if (
            this.role !== "creator" ||
            this.pc.signalingState !== "have-local-offer"
          )
            return;

          await this.pc.setRemoteDescription({
            type: "answer",
            sdp: msg.payload.sdp,
          });
          this.remoteDescriptionSet = true;

          await this.flushCandidate();
          break;

        case "ICE_CANDIDATE":
          const { candidate } = msg.payload;
          if (!candidate) return;

          if (!this.remoteDescriptionSet) {
            this.pendingCandidates.push(candidate);
          } else {
            try {
              await this.pc.addIceCandidate(candidate);
            } catch {}
          }
          break;
      }
    } catch (err) {
      console.error("WebRTC signaling error", err);
    }
  }

  private async flushCandidate() {
    const queued = this.pendingCandidates;
    this.pendingCandidates = [];

    for (const candidate of queued) {
      try {
        await this.pc.addIceCandidate(candidate);
      } catch {}
    }
  }

  sendText(text: string): void {
    if (!this.channel || this.channel.readyState !== "open") {
      throw new Error("Data Channel is not opened");
    }
    this.channel.send(text);
  }

  onOpen(handler: () => void): () => void {
    this.openHandlers.add(handler);
    return () => {
      this.openHandlers.delete(handler);
    };
  }
  onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler);
    return () => {
      this.closeHandlers.delete(handler);
    };
  }
  onStateChange(handler: (state: RTCPeerConnectionState) => void): () => void {
    this.stateHandlers.add(handler);
    return () => {
      this.stateHandlers.delete(handler);
    };
  }
  onMessage(handler: (data: string | ArrayBuffer) => void): () => void {
    this.messageHandlers.add(handler);
    return () => {
      this.messageHandlers.delete(handler);
    };
  }

  isOpen(): boolean {
    return this.channel?.readyState === "open";
  }

  sendControl(msg: object): void {
    if (!this.channel || this.channel.readyState !== "open") {
      throw new Error("DataChannel is not active");
    }
    this.channel.send(JSON.stringify(msg));
  }

  sendBinary(buffer: ArrayBuffer): void {
    if (!this.channel || this.channel.readyState !== "open") {
      throw new Error("DataChannel is not active");
    }
    this.channel.send(buffer);
  }

  getBufferedAmount(): number {
    return this.channel?.bufferedAmount ?? 0;
  }

  waitForDrain(): Promise<void> {
    const channel = this.channel;
    if (!channel || channel.readyState !== "open") {
      return Promise.reject(new Error("Data channel is not open"));
    }

    if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        channel?.removeEventListener("bufferedamountlow", onLow);
        channel?.removeEventListener("close", onClose);
      };

      const onLow = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new Error("DataChannel closed while draining"));
      };

      channel?.addEventListener("bufferedamountlow", onLow);
      channel?.addEventListener("close", onClose);
    });
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;

    this.unsubscribeSignaling();
    this.channel?.close();
    this.channel = null;
    this.pc.close();
  }
}
