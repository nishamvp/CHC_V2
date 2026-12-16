import { randomUUID } from 'node:crypto';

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
