import { FileSink } from "@/core/storage/sink";

export class MemorySink implements FileSink {
  private chunks: ArrayBuffer[] = [];
  private mimeType: string;

  constructor(mimeType: string) {
    this.mimeType = mimeType;
  }
  write(chunk: ArrayBuffer): Promise<void> | void {
    this.chunks.push(chunk)
  }

  finish(): Promise<Blob | null> | Blob | null {
    const blob = new Blob(this.chunks, {type: this.mimeType})
    this.chunks = []
    return blob
  }

  abort(): Promise<void> | null {
    this.chunks = []
    return null
  }
}
