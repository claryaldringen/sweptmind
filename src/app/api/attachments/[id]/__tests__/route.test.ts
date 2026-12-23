import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { auth, download } = vi.hoisted(() => ({ auth: vi.fn(), download: vi.fn() }));

vi.mock("@/lib/auth", () => ({ auth }));
vi.mock("@/infrastructure/container", () => ({ services: { attachment: { download } } }));

import { GET } from "../route";
import { AttachmentError } from "@/domain/services/attachment.service";

function get(id = "att-1") {
  return GET(new NextRequest(`http://localhost/api/attachments/${id}`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/attachments/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.mockResolvedValue({ user: { id: "user-1" } });
  });

  it("odmitne neprihlaseneho", async () => {
    auth.mockResolvedValue(null);

    const res = await get();

    expect(res.status).toBe(401);
    expect(download).not.toHaveBeenCalled();
  });

  it("vyda soubor vzdy jako prilohu s bezpecnymi hlavickami", async () => {
    download.mockResolvedValue({
      kind: "file",
      fileName: "Žádost.pdf",
      contentType: "application/pdf",
      size: 5,
      stream: new Response("obsah").body,
    });

    const res = await get();

    expect(download).toHaveBeenCalledWith("att-1", "user-1");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Length")).toBe("5");
    expect(res.headers.get("Content-Disposition")).toBe(
      "attachment; filename=\"__dost.pdf\"; filename*=UTF-8''%C5%BD%C3%A1dost.pdf",
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toMatch(/^sandbox/);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await res.text()).toBe("obsah");
  });

  it("cizi i chybejici priloha je 404", async () => {
    download.mockRejectedValue(new AttachmentError("TASK_NOT_FOUND"));
    expect((await get()).status).toBe(404);

    download.mockRejectedValue(new AttachmentError("ATTACHMENT_NOT_FOUND"));
    expect((await get()).status).toBe(404);
  });

  it("starou prilohu presmeruje", async () => {
    const url = "https://abc.public.blob.vercel-storage.com/a.jpg";
    download.mockResolvedValue({ kind: "redirect", url });

    const res = await get();

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(url);
  });
});
