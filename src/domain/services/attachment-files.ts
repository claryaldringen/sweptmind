/**
 * What may be uploaded as an attachment and how it is handed back. Pure functions — the
 * upload service and the download route share them.
 */

interface FileType {
  /** Type stored with the attachment; derived from the extension, never from the client */
  mime: string;
  /** May be served under its own type; everything else goes out as application/octet-stream */
  inlineSafe?: boolean;
}

/**
 * Allowed extensions. Deliberately without html, svg, xml, js and the like — anything a
 * browser could run on our origin.
 */
const FILE_TYPES: Record<string, FileType> = {
  // images
  jpg: { mime: "image/jpeg", inlineSafe: true },
  jpeg: { mime: "image/jpeg", inlineSafe: true },
  png: { mime: "image/png", inlineSafe: true },
  gif: { mime: "image/gif", inlineSafe: true },
  webp: { mime: "image/webp", inlineSafe: true },
  avif: { mime: "image/avif", inlineSafe: true },
  bmp: { mime: "image/bmp" },
  tif: { mime: "image/tiff" },
  tiff: { mime: "image/tiff" },
  heic: { mime: "image/heic" },
  heif: { mime: "image/heif" },
  // documents
  pdf: { mime: "application/pdf", inlineSafe: true },
  txt: { mime: "text/plain", inlineSafe: true },
  md: { mime: "text/markdown" },
  csv: { mime: "text/csv" },
  rtf: { mime: "application/rtf" },
  doc: { mime: "application/msword" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xls: { mime: "application/vnd.ms-excel" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  ppt: { mime: "application/vnd.ms-powerpoint" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  odt: { mime: "application/vnd.oasis.opendocument.text" },
  ods: { mime: "application/vnd.oasis.opendocument.spreadsheet" },
  odp: { mime: "application/vnd.oasis.opendocument.presentation" },
  // archives
  zip: { mime: "application/zip" },
  gz: { mime: "application/gzip" },
  // video
  mp4: { mime: "video/mp4", inlineSafe: true },
  m4v: { mime: "video/mp4" },
  mov: { mime: "video/quicktime" },
  webm: { mime: "video/webm", inlineSafe: true },
  // audio
  mp3: { mime: "audio/mpeg", inlineSafe: true },
  m4a: { mime: "audio/mp4", inlineSafe: true },
  wav: { mime: "audio/wav", inlineSafe: true },
  ogg: { mime: "audio/ogg", inlineSafe: true },
};

/** Declared types that are refused whatever the extension says */
const BLOCKED_DECLARED_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "text/xml",
  "application/xml",
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
  "application/ecmascript",
  "text/ecmascript",
  "text/css",
]);

const ALLOWED_DECLARED_PREFIXES = [
  "image/",
  "application/pdf",
  "text/",
  "application/rtf",
  "application/msword",
  "application/vnd.openxmlformats",
  "application/vnd.ms-",
  "application/vnd.oasis.opendocument",
  "application/zip",
  "application/x-zip",
  "application/gzip",
  "application/x-gzip",
  "video/",
  "audio/",
];

export const FALLBACK_CONTENT_TYPE = "application/octet-stream";

/** Lower-case extension without the dot, or null when the name has none worth the name */
export function getFileExtension(fileName: string): string | null {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : null;
}

/**
 * The name as shown to the user and offered on download: no directories, no control
 * characters, at most 200 characters. It never becomes part of a path on disk.
 */
export function sanitizeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const cleaned = Array.from(base)
    .filter((ch) => {
      const code = ch.codePointAt(0)!;
      return code >= 0x20 && code !== 0x7f;
    })
    .join("")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return "file";
  if (cleaned.length <= 200) return cleaned;

  const ext = getFileExtension(cleaned);
  return ext ? `${cleaned.slice(0, 199 - ext.length)}.${ext}` : cleaned.slice(0, 200);
}

/**
 * Decides whether a file may be uploaded: the extension has to be on the list, and the type
 * the client declared must not contradict it by being something we refuse outright.
 * Returns the extension and the type to store, or null.
 */
export function resolveUploadType(
  fileName: string,
  declaredMimeType: string | null | undefined,
): { extension: string; mimeType: string } | null {
  const extension = getFileExtension(fileName);
  if (!extension) return null;
  const type = FILE_TYPES[extension];
  if (!type) return null;

  const declared = (declaredMimeType ?? "").split(";")[0].trim().toLowerCase();
  if (declared && declared !== FALLBACK_CONTENT_TYPE) {
    if (BLOCKED_DECLARED_TYPES.has(declared)) return null;
    if (!ALLOWED_DECLARED_PREFIXES.some((prefix) => declared.startsWith(prefix))) return null;
  }

  return { extension, mimeType: type.mime };
}

/**
 * Content-Type for handing a file back. Only by the name's extension — the stored type of
 * older attachments came from the client. Everything outside the short safe list is a
 * plain download.
 */
export function safeContentType(fileName: string): string {
  const extension = getFileExtension(fileName);
  const type = extension ? FILE_TYPES[extension] : undefined;
  if (!type?.inlineSafe) return FALLBACK_CONTENT_TYPE;
  return type.mime === "text/plain" ? "text/plain; charset=utf-8" : type.mime;
}

/** Path inside the storage for a new file: a random name, the extension from the allow-list */
export function buildStoragePath(userId: string, taskId: string, extension: string): string {
  return `attachments/${userId}/${taskId}/${crypto.randomUUID()}.${extension}`;
}

/**
 * Whether a stored reference is a file in the user's own folder. Older rows could carry a
 * reference supplied by the client, so nothing outside this folder is read or deleted on
 * the user's behalf.
 */
export function isOwnStoredFile(blobUrl: string, userId: string): boolean {
  const prefix = `/uploads/attachments/${userId}/`;
  if (!userId || !blobUrl.startsWith(prefix)) return false;
  const rest = blobUrl.slice(prefix.length);
  if (!rest || rest.includes("\\") || rest.includes("\0")) return false;
  return rest.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** Attachments from before the move to our own disk live at Vercel Blob under an https URL */
export function isLegacyRemoteUrl(blobUrl: string): boolean {
  try {
    const url = new URL(blobUrl);
    return url.protocol === "https:" && url.hostname.endsWith(".blob.vercel-storage.com");
  } catch {
    return false;
  }
}
