/** Thrown by readBodyWithLimit when the body turns out longer than allowed */
export class BodyTooLargeError extends Error {
  constructor() {
    super("Request body too large");
    this.name = "BodyTooLargeError";
  }
}

/**
 * Reads a request body into memory, giving up as soon as it grows past the limit — so a
 * request without (or with a false) Content-Length can't make the server buffer more.
 */
export async function readBodyWithLimit(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) return new Uint8Array(0);

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Content-Disposition for a download under the given name. The plain `filename` carries an
 * ASCII stand-in (no quotes, backslashes or control characters that could break out of the
 * header), `filename*` the real name per RFC 5987.
 */
export function attachmentDisposition(fileName: string): string {
  const ascii =
    Array.from(fileName)
      .map((ch) => {
        const code = ch.codePointAt(0)!;
        return code < 0x20 || code > 0x7e || ch === '"' || ch === "\\" || ch === "%" ? "_" : ch;
      })
      .join("") || "file";
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
