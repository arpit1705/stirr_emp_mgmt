// Trusted operations boundary.
//
// These operations must NOT be trusted to arbitrary client callers in
// production. Today they run locally; the plan is to lift each of them into a
// Supabase Edge Function / Postgres RPC without changing the call sites.
//
// Responsibilities:
// - Server-authoritative time (never trust a client-supplied timestamp).
// - Idempotency keys for punches.
// - Image metadata stripping + size validation (<= 5 MB).
// - Single-use, short-lived evidence tokens.
// - Opaque local password obfuscation (placeholder for real hashing).

import { v4 as uuid } from "uuid";
import { nowIso } from "./domain/time";

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024; // 5 MB

/** Server-authoritative "now". The only sanctioned time source for events. */
export function serverNow(): string {
  return nowIso();
}

/** Generate a fresh idempotency key (used when the UI doesn't supply one). */
export function newIdempotencyKey(): string {
  return uuid();
}

/** Generate an opaque token string. */
export function newToken(): string {
  return uuid().replace(/-/g, "") + uuid().replace(/-/g, "");
}

/** Local-only password obfuscation. Replace with real hashing server-side. */
export function hashPassword(password: string): string {
  // Simple non-cryptographic obfuscation; adequate only for a local mock.
  let h = 0;
  const salted = `cafe::${password}`;
  for (let i = 0; i < salted.length; i++) {
    h = (Math.imul(31, h) + salted.charCodeAt(i)) | 0;
  }
  return `h${(h >>> 0).toString(16)}:${salted.length}`;
}

export function verifyPassword(password: string, hash: string | null | undefined): boolean {
  if (!hash) return false;
  return hashPassword(password) === hash;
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
