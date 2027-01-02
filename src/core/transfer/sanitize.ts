const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function sanitizeFileName(raw: string): string {
  let cleaned = raw.replace(/[/\\<>:"|?*\x00-\x1f\x7f]/g, "");
  cleaned = cleaned.replace(/^\s+|[\s.]+$/g, "");
  cleaned = cleaned.replace(/^\.{2,}/, "");
  if (cleaned.length === 0) return "file";
  if (WINDOWS_RESERVED.test(cleaned)) cleaned = `_${cleaned}`;

  if (cleaned.length > 255) {
    const donIndex = cleaned.lastIndexOf(".");
    if (donIndex > 0) {
      const ext = cleaned.slice(donIndex);
      if (ext.length <= 20) {
        cleaned = cleaned.slice(0, 255 - ext.length) + ext;
      } else {
        cleaned = cleaned.slice(0, 255);
      }
    } else {
      cleaned = cleaned.slice(0, 255);
    }
  }
  return cleaned;
}
