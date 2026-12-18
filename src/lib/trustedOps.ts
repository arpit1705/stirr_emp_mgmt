// Client-side helpers for operations whose authoritative checks run in the
// database (see supabase/migrations). Nothing here is trusted by the server:
// - Event times always come from the database clock (now()). serverNow() is a
//   display-only estimate corrected by the offset observed at sign-in.
// - Punch idempotency keys are deduplicated server-side.
// - Images are re-encoded here to strip EXIF/GPS metadata; size (<= 5 MB) and
//   type are enforced again by the storage bucket and app_capture_evidence().

import { DateTime } from "luxon";

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024; // 5 MB

let clockOffsetMs = 0;

/** Record the server clock observed in a response (server instant ISO). */
export function syncServerClock(serverIso: string): void {
  const server = DateTime.fromISO(serverIso).toMillis();
  if (Number.isFinite(server)) clockOffsetMs = server - Date.now();
}

/** Best estimate of the server's "now" (UTC ISO). Display/derivation only. */
export function serverNow(): string {
  return DateTime.fromMillis(Date.now() + clockOffsetMs, { zone: "utc" }).toISO()!;
}

/** Generate a fresh idempotency key for a punch attempt. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export interface SanitizedImage {
  dataUrl: string;
  mimeType: string;
  byteSize: number;
}

/** Rough byte size of a data URL's payload. */
export function dataUrlByteSize(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  // Base64: 4 chars -> 3 bytes, minus padding.
  const padding = (b64.match(/=+$/) || [""])[0].length;
  return Math.floor((b64.length * 3) / 4) - padding;
}

/** Decode a data URL into a Blob for upload. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(",", 2);
  const mime = /data:([^;]+)/.exec(header)?.[1] ?? "application/octet-stream";
  const bin = atob(b64 ?? "");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Re-encode an image to strip embedded metadata (EXIF/GPS), forcing JPEG
 * output. Rejects invalid/oversized images. Runs in the browser via canvas.
 */
export async function sanitizeImage(dataUrl: string): Promise<SanitizedImage> {
  if (dataUrlByteSize(dataUrl) > MAX_EVIDENCE_BYTES) {
    throw new Error("Image exceeds the 5 MB limit.");
  }
  const img = await loadImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not process the image.");
  ctx.drawImage(img, 0, 0);
  // Re-encoding through canvas drops all original metadata.
  const outUrl = canvas.toDataURL("image/jpeg", 0.85);
  const byteSize = dataUrlByteSize(outUrl);
  if (byteSize > MAX_EVIDENCE_BYTES) {
    throw new Error("Image exceeds the 5 MB limit after processing.");
  }
  return { dataUrl: outUrl, mimeType: "image/jpeg", byteSize };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Invalid image file."));
    img.src = src;
  });
}
