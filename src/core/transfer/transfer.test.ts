import { describe, it, expect } from "vitest";
import { sanitizeFileName } from "@/core/transfer/sanitize";
import { parseTransferMessage } from "@/core/transfer/parse";

describe("sanitizeFileName", () => {
  it("keeps normal file names unchanged", () => {
    expect(sanitizeFileName("report_2026.pdf")).toBe("report_2026.pdf");
  });

  it("strips path traversal segments", () => {
    expect(sanitizeFileName("../../x")).toBe("x");
    expect(sanitizeFileName("..\\..\\secret.txt")).toBe("secret.txt");
  });

  it("falls back to 'file' for empty, whitespace, or dot-only names", () => {
    expect(sanitizeFileName("")).toBe("file");
    expect(sanitizeFileName("   ")).toBe("file");
    expect(sanitizeFileName("   ...   ")).toBe("file");
    expect(sanitizeFileName("///\\\\\\")).toBe("file");
  });

  it("removes Windows-forbidden and control characters", () => {
    expect(sanitizeFileName('a:b*c?d<e>f|g"h\\i/j\x00\x1f\x7f.txt')).toBe(
      "abcdefghij.txt",
    );
  });

  it("caps length at 255 characters while preserving the extension", () => {
    const longName = "a".repeat(1000) + ".png";
    const result = sanitizeFileName(longName);

    expect(result.length).toBe(255);
    expect(result.endsWith(".png")).toBe(true);
  });

  it("caps length at 255 characters when there is no extension", () => {
    const result = sanitizeFileName("b".repeat(500));
    expect(result.length).toBe(255);
  });
});

describe("parseTransferMessage", () => {
  it("parses a valid FILE_OFFER including 0-byte files", () => {
    const raw = JSON.stringify({
      v: 1,
      type: "FILE_OFFER",
      payload: {
        fileId: "abc-123",
        name: "../../empty.txt",
        size: 0,
        mimeType: "text/plain",
      },
    });

    const msg = parseTransferMessage(raw);
    expect(msg).toEqual({
      v: 1,
      type: "FILE_OFFER",
      payload: {
        fileId: "abc-123",
        name: "empty.txt",
        size: 0,
        mimeType: "text/plain",
      },
    });
  });

  it("caps mimeType at 100 characters", () => {
    const raw = JSON.stringify({
      v: 1,
      type: "FILE_OFFER",
      payload: {
        fileId: "abc-123",
        name: "test.bin",
        size: 10,
        mimeType: "x".repeat(150),
      },
    });

    const msg = parseTransferMessage(raw);
    expect(msg?.type).toBe("FILE_OFFER");
    if (msg?.type === "FILE_OFFER") {
      expect(msg.payload.mimeType.length).toBe(100);
    }
  });

  it("rejects non-integer or negative sizes in FILE_OFFER", () => {
    const floatSize = JSON.stringify({
      v: 1,
      type: "FILE_OFFER",
      payload: {
        fileId: "1",
        name: "a.txt",
        size: 12.5,
        mimeType: "text/plain",
      },
    });
    const negSize = JSON.stringify({
      v: 1,
      type: "FILE_OFFER",
      payload: { fileId: "1", name: "a.txt", size: -1, mimeType: "text/plain" },
    });

    expect(parseTransferMessage(floatSize)).toBeNull();
    expect(parseTransferMessage(negSize)).toBeNull();
  });

  it("rejects empty or over-64-character fileIds", () => {
    const emptyId = JSON.stringify({
      v: 1,
      type: "FILE_ACCEPT",
      payload: { fileId: "" },
    });
    const longId = JSON.stringify({
      v: 1,
      type: "FILE_ACCEPT",
      payload: { fileId: "a".repeat(65) },
    });

    expect(parseTransferMessage(emptyId)).toBeNull();
    expect(parseTransferMessage(longId)).toBeNull();
  });

  it("parses simple fileId-only control messages", () => {
    for (const type of [
      "FILE_ACCEPT",
      "FILE_REJECT",
      "FILE_COMPLETE",
      "FILE_RECEIVED",
      "FILE_CANCEL",
    ] as const) {
      const raw = JSON.stringify({ v: 1, type, payload: { fileId: "id-1" } });
      expect(parseTransferMessage(raw)).toEqual({
        v: 1,
        type,
        payload: { fileId: "id-1" },
      });
    }
  });

  it("truncates FILE_ERROR message to 200 characters", () => {
    const raw = JSON.stringify({
      v: 1,
      type: "FILE_ERROR",
      payload: { fileId: "id-1", message: "e".repeat(300) },
    });

    const msg = parseTransferMessage(raw);
    expect(msg?.type).toBe("FILE_ERROR");
    if (msg?.type === "FILE_ERROR") {
      expect(msg.payload.message.length).toBe(200);
    }
  });

  it("returns null for malformed JSON, wrong version, or unknown type", () => {
    expect(parseTransferMessage("{bad json")).toBeNull();
    expect(parseTransferMessage("{}")).toBeNull();
    expect(
      parseTransferMessage(
        JSON.stringify({ v: 2, type: "FILE_ACCEPT", payload: { fileId: "1" } }),
      ),
    ).toBeNull();
    expect(
      parseTransferMessage(
        JSON.stringify({ v: 1, type: "UNKNOWN", payload: { fileId: "1" } }),
      ),
    ).toBeNull();
  });

  it("preserves dotfiles like .gitignore", () => {
    expect(sanitizeFileName(".gitignore")).toBe(".gitignore");
    expect(sanitizeFileName(".env.local")).toBe(".env.local");
  });

  it("prefixes Windows reserved device names", () => {
    expect(sanitizeFileName("CON")).toBe("_CON");
    expect(sanitizeFileName("nul.txt")).toBe("_nul.txt");
    expect(sanitizeFileName("COM1")).toBe("_COM1");
  });
});
