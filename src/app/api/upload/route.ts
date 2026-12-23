import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { services } from "@/infrastructure/container";
import {
  AttachmentError,
  MAX_ATTACHMENT_SIZE,
  type AttachmentErrorCode,
} from "@/domain/services/attachment.service";
import { BodyTooLargeError, readBodyWithLimit } from "@/lib/http-body";

/** Room for the multipart boundaries, headers and the taskId field around the file */
const MULTIPART_OVERHEAD = 64 * 1024;
const MAX_BODY_SIZE = MAX_ATTACHMENT_SIZE + MULTIPART_OVERHEAD;

const ERROR_STATUS: Record<AttachmentErrorCode, number> = {
  TASK_NOT_FOUND: 404,
  ATTACHMENT_NOT_FOUND: 404,
  PREMIUM_REQUIRED: 403,
  FILE_TYPE_NOT_ALLOWED: 415,
  FILE_EMPTY: 400,
  FILE_TOO_LARGE: 413,
  STORAGE_FULL: 413,
};

function errorResponse(code: string, message: string, status: number) {
  return NextResponse.json({ error: message, code }, { status });
}

const tooLarge = () => errorResponse("FILE_TOO_LARGE", "File size exceeds 10 MB", 413);

/**
 * Upload of a task attachment: multipart with `file` and `taskId`. One operation — the file
 * is checked, written and recorded here; the response is the new attachment.
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return errorResponse("UNAUTHORIZED", "Unauthorized", 401);
  }

  // Refuse an oversized upload before reading any of it…
  const declaredLength = req.headers.get("content-length");
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (!Number.isFinite(length) || length < 0) {
      return errorResponse("BAD_REQUEST", "Invalid Content-Length", 400);
    }
    if (length > MAX_BODY_SIZE) return tooLarge();
  }

  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return errorResponse("BAD_REQUEST", "Expected multipart/form-data", 400);
  }

  // …and stop reading once it outgrows the limit, whatever the header claimed
  let formData: FormData;
  try {
    const body = await readBodyWithLimit(req.body, MAX_BODY_SIZE);
    formData = await new Response(body, { headers: { "content-type": contentType } }).formData();
  } catch (error) {
    if (error instanceof BodyTooLargeError) return tooLarge();
    return errorResponse("BAD_REQUEST", "Invalid form data", 400);
  }

  const file = formData.get("file");
  const taskId = formData.get("taskId");
  if (!(file instanceof File) || typeof taskId !== "string" || !taskId) {
    return errorResponse("BAD_REQUEST", "Missing file or taskId", 400);
  }
  if (file.size > MAX_ATTACHMENT_SIZE) return tooLarge();

  try {
    const attachment = await services.attachment.upload(session.user.id, {
      taskId,
      fileName: file.name,
      declaredMimeType: file.type,
      data: Buffer.from(await file.arrayBuffer()),
    });

    return NextResponse.json({
      attachment: {
        id: attachment.id,
        taskId: attachment.taskId,
        fileName: attachment.fileName,
        fileSize: attachment.fileSize,
        mimeType: attachment.mimeType,
        createdAt: attachment.createdAt.toISOString(),
      },
    });
  } catch (error) {
    if (error instanceof AttachmentError) {
      return errorResponse(error.code, error.message, ERROR_STATUS[error.code]);
    }
    console.error("[upload] attachment not saved:", error);
    return errorResponse("UPLOAD_FAILED", "Upload failed", 500);
  }
}
