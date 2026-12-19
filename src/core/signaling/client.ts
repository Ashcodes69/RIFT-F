import { ClientMessage, ServerMessage } from "@/core/types/protocol";

type MessageHandler = (message: ServerMessage) => void;
type CloseHandler = (event: CloseEvent) => void;

export class SignalingClient {
  private url: string;
  private ws: WebSocket | null = null;
  private messageHandlers = new Set<MessageHandler>();
  private closeHandlers = new Set<CloseHandler>();

  constructor(url: string) {
    this.url = url;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      let opened = false;

      ws.onopen = () => {
        opened = true;
        resolve();
      };

      ws.onerror = () => {
        if (!opened) {
          reject(new Error("WebSocket connection failed."));
        }
      };

      ws.onclose = (event) => {
        if ((this.ws = ws)) {
          this.ws = null;
        }

        if (!opened) {
          reject(new Error("WebSocket closed before opening."));
        }

        for (const handler of this.closeHandlers) {
          handler(event);
        }
      };

      ws.onmessage = (event) => {
        this.handleMessage(event.data);
      };
    });
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== "string") return;

    let data: unknown;
    try {
      data = JSON.parse(raw);

      for (const handler of this.messageHandlers) {
        handler(data as ServerMessage);
      }
    } catch {
      return;
    }
    if (
      typeof data !== "object" ||
      data === null ||
      !("v" in data) ||
      data.v !== 1 ||
      !("type" in data) ||
      typeof data.type !== "string"
    ) {
      return;
    }

    for (const handler of this.messageHandlers) {
      try {
        handler(data as ServerMessage);
      } catch (err) {
        console.error("message handler error: ", err);
      }
    }
  }

  send<T extends ClientMessage["type"]>(
    type: T,
    payload: Extract<ClientMessage, { type: T }>["payload"],
  ): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket is not open.");
    }
    this.ws.send(JSON.stringify({ v: 1, type, payload }));
  }

  onMessage(handler: MessageHandler): () => void {
    this.messageHandlers.add(handler);
    return () => {
      this.messageHandlers.delete(handler);
    };
  }

  onClose(handler: CloseHandler): () => void {
    this.closeHandlers.add(handler);
    return () => {
      this.closeHandlers.delete(handler);
    };
  }

  close(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
