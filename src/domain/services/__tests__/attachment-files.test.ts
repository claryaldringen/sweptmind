import { describe, it, expect } from "vitest";
import {
  buildStoragePath,
  getFileExtension,
  isLegacyRemoteUrl,
  isOwnStoredFile,
  resolveUploadType,
  safeContentType,
  sanitizeFileName,
} from "../attachment-files";

describe("getFileExtension", () => {
  it("returns the lower-cased last extension", () => {
    expect(getFileExtension("Photo.JPG")).toBe("jpg");
    expect(getFileExtension("archive.tar.gz")).toBe("gz");
  });

  it("returns null when there is none or it isn't plain", () => {
    expect(getFileExtension("README")).toBeNull();
    expect(getFileExtension(".gitignore")).toBeNull();
    expect(getFileExtension("file.")).toBeNull();
    expect(getFileExtension("file.p/df")).toBeNull();
    expect(getFileExtension("file.verylongextension")).toBeNull();
  });
});

describe("sanitizeFileName", () => {
  it("keeps an ordinary name, including diacritics and spaces", () => {
    expect(sanitizeFileName("Žádost o dovolenou (2).pdf")).toBe("Žádost o dovolenou (2).pdf");
  });

  it("drops directories and control characters", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("C:\\Users\\me\\file.txt")).toBe("file.txt");
    expect(sanitizeFileName("a\r\nb\u0000.txt")).toBe("ab.txt");
  });

  it("falls back to a placeholder for an unusable name", () => {
    expect(sanitizeFileName("")).toBe("file");
    expect(sanitizeFileName("..")).toBe("file");
    expect(sanitizeFileName("dir/")).toBe("file");
  });

  it("shortens a long name but keeps its extension", () => {
    const result = sanitizeFileName(`${"a".repeat(400)}.pdf`);
    expect(result).toHaveLength(200);
    expect(result.endsWith(".pdf")).toBe(true);
  });
});

describe("resolveUploadType", () => {
  it("takes the stored type from the extension", () => {
    expect(resolveUploadType("photo.JPEG", "image/jpeg")).toEqual({
      extension: "jpeg",
      mimeType: "image/jpeg",
    });
    expect(resolveUploadType("notes.md", "")).toEqual({
      extension: "md",
      mimeType: "text/markdown",
    });
    expect(resolveUploadType("data.csv", "application/vnd.ms-excel")?.mimeType).toBe("text/csv");
    expect(resolveUploadType("a.zip", "application/x-zip-compressed")?.mimeType).toBe(
      "application/zip",
    );
    expect(resolveUploadType("a.txt", "text/plain; charset=utf-8")?.mimeType).toBe("text/plain");
  });

  it("refuses extensions outside the list whatever the declared type", () => {
    expect(resolveUploadType("page.html", "text/plain")).toBeNull();
    expect(resolveUploadType("page.htm", "image/png")).toBeNull();
    expect(resolveUploadType("image.svg", "image/png")).toBeNull();
    expect(resolveUploadType("feed.xml", "text/plain")).toBeNull();
    expect(resolveUploadType("app.js", "")).toBeNull();
    expect(resolveUploadType("noextension", "image/png")).toBeNull();
    expect(resolveUploadType("photo.png.html", "image/png")).toBeNull();
  });

  it("refuses an allowed extension declared as something dangerous or unknown", () => {
    expect(resolveUploadType("photo.png", "text/html")).toBeNull();
    expect(resolveUploadType("photo.png", "IMAGE/SVG+XML")).toBeNull();
    expect(resolveUploadType("photo.png", "application/x-msdownload")).toBeNull();
  });
});

describe("safeContentType", () => {
  it("serves the short safe list under its own type", () => {
    expect(safeContentType("photo.png")).toBe("image/png");
    expect(safeContentType("doc.PDF")).toBe("application/pdf");
    expect(safeContentType("notes.txt")).toBe("text/plain; charset=utf-8");
  });

  it("serves everything else as a plain download", () => {
    for (const name of [
      "page.html",
      "image.svg",
      "feed.xml",
      "app.js",
      "data.csv",
      "x",
      "a.docx",
    ]) {
      expect(safeContentType(name)).toBe("application/octet-stream");
    }
  });
});

describe("buildStoragePath", () => {
  it("uses a random name in the user's task folder", () => {
    const a = buildStoragePath("user-1", "task-1", "pdf");
    const b = buildStoragePath("user-1", "task-1", "pdf");
    expect(a).toMatch(/^attachments\/user-1\/task-1\/[0-9a-f-]{36}\.pdf$/);
    expect(a).not.toBe(b);
  });
});

describe("isOwnStoredFile", () => {
  it("accepts files in the user's folder", () => {
    expect(isOwnStoredFile("/uploads/attachments/user-1/task-1/a.pdf", "user-1")).toBe(true);
    expect(isOwnStoredFile("/uploads/attachments/user-1/task-1/Starý název.pdf", "user-1")).toBe(
      true,
    );
  });

  it("refuses everything else", () => {
    expect(isOwnStoredFile("/uploads/attachments/user-2/task-1/a.pdf", "user-1")).toBe(false);
    expect(isOwnStoredFile("/uploads/attachments/user-10/task-1/a.pdf", "user-1")).toBe(false);
    expect(isOwnStoredFile("/uploads/attachments/user-1/../user-2/a.pdf", "user-1")).toBe(false);
    expect(isOwnStoredFile("/uploads/attachments/user-1/", "user-1")).toBe(false);
    expect(isOwnStoredFile("/uploads/attachments/user-1//a.pdf", "user-1")).toBe(false);
    expect(isOwnStoredFile("/uploads/attachments/user-1/a\\..\\b", "user-1")).toBe(false);
    expect(isOwnStoredFile("/etc/passwd", "user-1")).toBe(false);
    expect(isOwnStoredFile("https://x.public.blob.vercel-storage.com/a", "user-1")).toBe(false);
    expect(isOwnStoredFile("/uploads/attachments//a.pdf", "")).toBe(false);
  });
});

describe("isLegacyRemoteUrl", () => {
  it("recognises Vercel Blob URLs only", () => {
    expect(isLegacyRemoteUrl("https://abc.public.blob.vercel-storage.com/a/b.jpg")).toBe(true);
    expect(isLegacyRemoteUrl("http://abc.public.blob.vercel-storage.com/a.jpg")).toBe(false);
    expect(isLegacyRemoteUrl("https://evil.example.com/a.jpg")).toBe(false);
    expect(isLegacyRemoteUrl("https://blob.vercel-storage.com.evil.example/a.jpg")).toBe(false);
    expect(isLegacyRemoteUrl("/uploads/attachments/u/t/a.jpg")).toBe(false);
    expect(isLegacyRemoteUrl("javascript:alert(1)")).toBe(false);
  });
});
