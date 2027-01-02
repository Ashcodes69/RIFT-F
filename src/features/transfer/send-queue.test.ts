import { describe, it, expect } from "vitest";
import { SendQueue, MAX_QUEUE_SIZE } from "@/core/transfer/send-queue";

function fakeFile(name: string): File {
  return { name } as File;
}

describe("SendQueue", () => {
  it("returns files in first-in, first-out order", () => {
    const q = new SendQueue();
    q.add("1", fakeFile("a.txt"));
    q.add("2", fakeFile("b.txt"));
    q.add("3", fakeFile("c.txt"));

    expect(q.next()?.fileId).toBe("1");
    expect(q.next()?.fileId).toBe("2");
    expect(q.next()?.fileId).toBe("3");
    expect(q.next()).toBeNull();
  });

  it("removes only the targeted queued file", () => {
    const q = new SendQueue();
    q.add("1", fakeFile("a.txt"));
    q.add("2", fakeFile("b.txt"));
    q.add("3", fakeFile("c.txt"));

    expect(q.remove("2")).toBe(true);
    expect(q.size).toBe(2);
    expect(q.next()?.fileId).toBe("1");
    expect(q.next()?.fileId).toBe("3");
    expect(q.next()).toBeNull();
  });

  it("does nothing when removing an id that is not queued", () => {
    const q = new SendQueue();
    q.add("1", fakeFile("a.txt"));
    q.add("2", fakeFile("b.txt"));

    expect(q.remove("not-in-queue")).toBe(false);
    expect(q.size).toBe(2);
    expect(q.next()?.fileId).toBe("1");
    expect(q.next()?.fileId).toBe("2");
  });

  it("clear returns every remaining id and empties the queue", () => {
    const q = new SendQueue();
    q.add("1", fakeFile("a.txt"));
    q.add("2", fakeFile("b.txt"));

    const removed = q.clear();
    expect(removed).toEqual(["1", "2"]);
    expect(q.size).toBe(0);
    expect(q.next()).toBeNull();
  });

  it("enforces the 20-file queue limit", () => {
    const q = new SendQueue();
    for (let i = 0; i < MAX_QUEUE_SIZE; i++) {
      expect(q.add(`id-${i}`, fakeFile(`f${i}.txt`))).toBe(true);
    }

    expect(q.add("overflow", fakeFile("extra.txt"))).toBe(false);
    expect(q.size).toBe(MAX_QUEUE_SIZE);

    q.next();
    expect(q.add("after-pop", fakeFile("ok.txt"))).toBe(true);
  });
});
