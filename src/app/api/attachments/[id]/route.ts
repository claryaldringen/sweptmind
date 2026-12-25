import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { services } from "@/infrastructure/container";
import { AttachmentError } from "@/domain/services/attachment.service";
import { attachmentDisposition } from "@/lib/http-body";

/**
 * Download of a task attachment — the only way to a stored file. Only the owner of the task
 * gets it, and always as a download: the file is the user's own content and must never
 * render or run on our origin.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  try {
    const download = await services.attachment.download(id, session.user.id);

    if (download.kind === "redirect") {
      return new NextResponse(null, {
        status: 302,
        headers: {
          Location: download.url,
          "Cache-Control": "private, no-store",
          "Referrer-Policy": "no-referrer",
        },
      });
    }

    return new NextResponse(download.stream, {
      headers: {
        "Content-Type": download.contentType,
        "Content-Length": String(download.size),
        "Content-Disposition": attachmentDisposition(download.fileName),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    // Someone else's attachment looks the same as a missing one
    if (error instanceof AttachmentError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    console.error("[attachments] download failed:", error);
    return NextResponse.json({ error: "Download failed" }, { status: 500 });
  }
}
