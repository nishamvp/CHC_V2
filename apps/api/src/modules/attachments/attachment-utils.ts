import { randomUUID } from 'node:crypto';

export const PENDING_WINDOW_MS = 60 * 60 * 1000;
// The server builds every key. Nothing from the client ever goes in it.
export function buildStorageKey(
  organizationId: string,
  requestId: string,
): string {
  return `org/${organizationId}/requests/${requestId}/${randomUUID()}`;
}

// Display name only. Strips paths, control characters and risky symbols.
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"<>|?*:]/g, '')
    .trim()
    .slice(0, 200);
  return cleaned || 'file';
}

export const SIGNATURE_BYTES = 12;

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  buf.length >= offset + bytes.length &&
  bytes.every((b, i) => buf[offset + i] === b);

// Office files are ZIP archives, so the first bytes cannot tell docx from xlsx
const ZIP = [0x50, 0x4b, 0x03, 0x04];

export function matchesSignature(mime: string, head: Buffer): boolean {
  switch (mime) {
    case 'application/pdf':
      return startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    case 'image/jpeg':
      return startsWith(head, [0xff, 0xd8, 0xff]);
    case 'image/png':
      return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/webp':
      return (
        startsWith(head, [0x52, 0x49, 0x46, 0x46]) &&
        startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)
      );
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      return startsWith(head, ZIP);
    default:
      return false;
  }
}
