export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_MAX_PER_REQUEST = 20;

// MIME type -> allowed filename extensions. No SVG or HTML, ever.
export const ATTACHMENT_ALLOWED_TYPES: Record<string, readonly string[]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    "docx",
  ],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
};

export function isAllowedAttachmentType(
  mime: string,
  filename: string,
): boolean {
  if (!Object.prototype.hasOwnProperty.call(ATTACHMENT_ALLOWED_TYPES, mime)) {
    return false;
  }
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return ATTACHMENT_ALLOWED_TYPES[mime].includes(ext);
}
