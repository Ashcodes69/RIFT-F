export function sanitizeFileName(raw: string): string {
  let cleared = raw.replace(/[/\\<>:"|?*\x00-\x1f\x7f]/g, "");
  cleared = cleared.replace(/^[\s.]+|[\s.]+$/g, "");
  if (cleared.length === 0) return "file";

  if (cleared.length > 255) {
    const donIndex = cleared.lastIndexOf(".");
    if (donIndex > 0) {
      const ext = cleared.slice(donIndex);
      if (ext.length <= 20) {
        cleared = cleared.slice(0, 255 - ext.length) + ext;
      } else {
        cleared = cleared.slice(0, 255);
      }
    } else {
      cleared = cleared.slice(0, 255);
    }
  }
  return cleared;
}
