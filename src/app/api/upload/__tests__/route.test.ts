import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { auth, upload } = vi.hoisted(() => ({ auth: vi.fn(), upload: vi.fn() }));

vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/infrastructure/container", () => ({ services: { attachment: { upload } } }));

import { POST } from "../route";
import { AttachmentError } from "@/domain/services/attachment.service";

const MB = 1024 * 1024;

function multipart(file: File | null, taskId: string | null = "task-1") {
  const form = new FormData();
  if (file) form.append("file", file);
  if (taskId) form.append("taskId", taskId);
  return new NextRequest("http://localhost/api/upload", { method: "POST", body: form });
}

describe("POST /api/upload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.mockResolvedValue({ user: { id: "user-1" } });
    upload.mockResolvedValue({
      id: "att-1",
      taskId: "task-1",
      fileName: "photo.jpg",
      fileSize: 4,
      mimeType: "image/jpeg",
      blobUrl: "/uploads/attachments/user-1/task-1/x.jpg",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
  });

  it("odmitne neprihlaseneho", async () => {
    auth.mockResolvedValue(null);

    const res = await POST(multipart(new File(["data"], "photo.jpg")));

    expect(res.status).toBe(401);
    expect(upload).not.toHaveBeenCalled();
  });

  it("preda soubor sluzbe a vrati prilohu bez cesty k souboru", async () => {
    const res = await POST(multipart(new File(["data"], "photo.jpg", { type: "image/jpeg" })));

    expect(res.status).toBe(200);
    const [userId, input] = upload.mock.calls[0];
    expect(userId).toBe("user-1");
    expect(input).toMatchObject({
      taskId: "task-1",
      fileName: "photo.jpg",
      declaredMimeType: "image/jpeg",
    });
    expect(input.data.toString()).toBe("data");
    expect(await res.json()).toEqual({
      attachment: {
        id: "att-1",
        taskId: "task-1",
        fileName: "photo.jpg",
        fileSize: 4,
        mimeType: "image/jpeg",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });
  });

  it("odmitne podle Content-Length, aniz by cetl telo", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("body must not be read");
      },
    });
    const req = new NextRequest("http://localhost/api/upload", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=x",
        "content-length": String(11 * MB),
      },
      body,
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);

    const res = await POST(req);

    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("FILE_TOO_LARGE");
    expect(upload).not.toHaveBeenCalled();
  });

  it("odmitne prilis velke telo i bez Content-Length", async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += MB;
        controller.enqueue(new Uint8Array(MB));
      },
    });
    const req = new NextRequest("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body,
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);

    const res = await POST(req);

    expect(res.status).toBe(413);
    expect(sent).toBeLessThanOrEqual(13 * MB);
    expect(upload).not.toHaveBeenCalled();
  });

  it("odmitne pozadavek bez souboru nebo ukolu", async () => {
    expect((await POST(multipart(null))).status).toBe(400);
    expect((await POST(multipart(new File(["x"], "a.txt"), null))).status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it("odmitne telo, ktere neni multipart", async () => {
    const req = new NextRequest("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect((await POST(req)).status).toBe(400);
  });

  it.each([
    ["PREMIUM_REQUIRED", 403],
    ["FILE_TYPE_NOT_ALLOWED", 415],
    ["FILE_TOO_LARGE", 413],
    ["STORAGE_FULL", 413],
    ["TASK_NOT_FOUND", 404],
  ] as const)("chybu sluzby %s vrati jako %i s kodem", async (code, status) => {
    upload.mockRejectedValue(new AttachmentError(code));

    const res = await POST(multipart(new File(["data"], "photo.jpg")));

    expect(res.status).toBe(status);
    expect((await res.json()).code).toBe(code);
  });

  it("neznamou chybu neprozradi", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    upload.mockRejectedValue(new Error("ENOSPC: /opt/sweptmind-uploads"));

    const res = await POST(multipart(new File(["data"], "photo.jpg")));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Upload failed", code: "UPLOAD_FAILED" });
    consoleError.mockRestore();
  });
});
