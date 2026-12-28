export interface FileSink {
  write(chunk: ArrayBuffer): Promise<void> | void;
  finish(): Promise<Blob | null> | Blob | null;
  abort(): Promise<void> | null;
}
