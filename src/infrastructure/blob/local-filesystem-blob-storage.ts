import { createReadStream } from "fs";
import { mkdir, stat, unlink, writeFile } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import type { BlobContent, IBlobStorage } from "@/domain/ports/blob-storage";

const URL_PREFIX = "/uploads/";

export class LocalFilesystemBlobStorage implements IBlobStorage {
  private readonly basePath: string;

  constructor(basePath: string) {
    this.basePath = path.resolve(basePath);
  }

  /** Absolute path of a file inside the storage root, or null when it would land outside. */
  private resolveInside(relativePath: string): string | null {
    if (!relativePath || relativePath.includes("\0")) return null;
    const resolved = path.resolve(this.basePath, relativePath);
    // With the separator: "/opt/sweptmind-uploads-old/x" must not pass for "/opt/sweptmind-uploads"
    if (!resolved.startsWith(this.basePath + path.sep)) return null;
    return resolved;
  }

  /** Stored references look like "/uploads/attachments/..."; anything else isn't ours. */
  private resolveUrl(url: string): string | null {
    if (!url.startsWith(URL_PREFIX)) return null;
    return this.resolveInside(url.slice(URL_PREFIX.length));
  }

  async save(relativePath: string, data: Buffer): Promise<string> {
    const resolved = this.resolveInside(relativePath);
    if (!resolved) throw new Error("Invalid path");

    await mkdir(path.dirname(resolved), { recursive: true });
    // "wx": never overwrite an existing file
    await writeFile(resolved, data, { flag: "wx" });

    return URL_PREFIX + path.relative(this.basePath, resolved).split(path.sep).join("/");
  }

  async open(url: string): Promise<BlobContent | null> {
    const resolved = this.resolveUrl(url);
    if (!resolved) return null;

    try {
      const info = await stat(resolved);
      if (!info.isFile()) return null;
      const stream = Readable.toWeb(createReadStream(resolved)) as ReadableStream<Uint8Array>;
      return { stream, size: info.size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async delete(url: string): Promise<void> {
    const resolved = this.resolveUrl(url);
    if (!resolved) return;

    try {
      await unlink(resolved);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
}
