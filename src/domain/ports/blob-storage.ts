export interface BlobContent {
  stream: ReadableStream<Uint8Array>;
  size: number;
}

/**
 * File storage. `save` returns the reference to keep in the database (`/uploads/<path>`);
 * `open` and `delete` take that reference back. A reference that doesn't point into the
 * storage (e.g. an absolute URL of a legacy file) is never touched: `open` returns null and
 * `delete` does nothing.
 */
export interface IBlobStorage {
  save(path: string, data: Buffer): Promise<string>;
  open(url: string): Promise<BlobContent | null>;
  delete(url: string): Promise<void>;
}
