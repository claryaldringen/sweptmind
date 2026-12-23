import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync } from "fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import { LocalFilesystemBlobStorage } from "../local-filesystem-blob-storage";

describe("LocalFilesystemBlobStorage", () => {
  let tmp: string;
  let basePath: string;
  let storage: LocalFilesystemBlobStorage;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "sweptmind-blob-"));
    basePath = path.join(tmp, "uploads");
    await mkdir(basePath);
    storage = new LocalFilesystemBlobStorage(basePath);
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  describe("save", () => {
    it("creates the directory, writes the file and returns its reference", async () => {
      const result = await storage.save("attachments/user-1/task-1/photo.jpg", Buffer.from("data"));

      expect(result).toBe("/uploads/attachments/user-1/task-1/photo.jpg");
      const written = await readFile(path.join(basePath, "attachments/user-1/task-1/photo.jpg"));
      expect(written.toString()).toBe("data");
    });

    it("rejects path traversal attempts", async () => {
      const data = Buffer.from("test");
      await expect(storage.save("../etc/passwd", data)).rejects.toThrow("Invalid path");
      await expect(storage.save("attachments/../../etc/passwd", data)).rejects.toThrow(
        "Invalid path",
      );
      await expect(storage.save("/etc/passwd", data)).rejects.toThrow("Invalid path");
      await expect(storage.save("", data)).rejects.toThrow("Invalid path");
    });

    it("rejects a sibling directory that shares the root's prefix", async () => {
      await expect(storage.save("../uploads-old/evil.txt", Buffer.from("x"))).rejects.toThrow(
        "Invalid path",
      );
      expect(existsSync(path.join(tmp, "uploads-old"))).toBe(false);
    });

    it("does not overwrite an existing file", async () => {
      await storage.save("attachments/a.txt", Buffer.from("first"));
      await expect(storage.save("attachments/a.txt", Buffer.from("second"))).rejects.toThrow();
      expect((await readFile(path.join(basePath, "attachments/a.txt"))).toString()).toBe("first");
    });
  });

  describe("open", () => {
    it("returns the content and size of a stored file", async () => {
      const url = await storage.save("attachments/u/t/file.bin", Buffer.from("hello"));

      const blob = await storage.open(url);

      expect(blob?.size).toBe(5);
      expect(await new Response(blob!.stream).text()).toBe("hello");
    });

    it("returns null for a missing file, a directory and a foreign reference", async () => {
      await storage.save("attachments/u/t/file.bin", Buffer.from("hello"));

      expect(await storage.open("/uploads/attachments/u/t/gone.bin")).toBeNull();
      expect(await storage.open("/uploads/attachments/u")).toBeNull();
      expect(await storage.open("https://x.public.blob.vercel-storage.com/a.jpg")).toBeNull();
    });

    it("never reads outside the root", async () => {
      await writeFile(path.join(tmp, "secret.txt"), "secret");
      await mkdir(path.join(tmp, "uploads-old"));
      await writeFile(path.join(tmp, "uploads-old", "secret.txt"), "secret");

      expect(await storage.open("/uploads/../secret.txt")).toBeNull();
      expect(await storage.open("/uploads/../uploads-old/secret.txt")).toBeNull();
      expect(await storage.open(path.join(tmp, "secret.txt"))).toBeNull();
    });
  });

  describe("delete", () => {
    it("deletes a file by its reference", async () => {
      const url = await storage.save("attachments/user-1/task-1/photo.jpg", Buffer.from("x"));

      await storage.delete(url);

      expect(existsSync(path.join(basePath, "attachments/user-1/task-1/photo.jpg"))).toBe(false);
    });

    it("ignores a file that is already gone", async () => {
      await expect(
        storage.delete("/uploads/attachments/user-1/task-1/gone.jpg"),
      ).resolves.toBeUndefined();
    });

    it("never unlinks outside the root", async () => {
      const outside = path.join(tmp, "secret.txt");
      await writeFile(outside, "secret");
      await mkdir(path.join(tmp, "uploads-old"));
      const sibling = path.join(tmp, "uploads-old", "secret.txt");
      await writeFile(sibling, "secret");

      await storage.delete("/uploads/../secret.txt");
      await storage.delete("/uploads/../uploads-old/secret.txt");
      await storage.delete(outside);
      await storage.delete("https://x.public.blob.vercel-storage.com/a.jpg");

      expect(existsSync(outside)).toBe(true);
      expect(existsSync(sibling)).toBe(true);
    });
  });
});
