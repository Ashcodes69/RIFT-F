const url = process.env.NEXT_PUBLIC_SIGNALING_URL;

if (!url) {
  throw new Error("Missing NEXT_PUBLIC_SIGNALING_URL");
}

export const SIGNALING_URL: string = url;

export const MAX_FILE_SIZE = 400 * 1024 * 1024;
