export const MAX_QUEUE_SIZE = 20;

export type QueuedFile = {
  fileId: string;
  file: File;
};

export class SendQueue {
  private maxSize: number;
  private order: string[] = [];
  private files = new Map<string, File>();

  constructor(maxSize = MAX_QUEUE_SIZE) {
    this.maxSize = maxSize;
  }

  get size(): number {
    return this.order.length;
  }

  add(fileId: string, file: File): boolean {
    if (this.order.length >= this.maxSize) return false;
    this.order.push(fileId);
    this.files.set(fileId, file);
    return true;
  }

  remove(fileId: string): boolean {
    const idx = this.order.indexOf(fileId);
    if (idx === -1) return false;
    this.order.splice(idx, 1);
    this.files.delete(fileId);
    return true;
  }

  next(): QueuedFile | null {
    const fileId = this.order.shift();
    if (!fileId) return null;
    const file = this.files.get(fileId)!;
    this.files.delete(fileId);
    return { fileId, file };
  }

  clear(): string[] {
    const removed = this.order;
    this.order = [];
    this.files.clear();
    return removed;
  }
}
