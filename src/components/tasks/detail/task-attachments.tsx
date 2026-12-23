"use client";

import { useCallback, useRef, useState } from "react";
import { gql } from "@apollo/client";
import { useApolloClient, useMutation } from "@apollo/client/react";
import { File, FileText, Image, Lock, Paperclip, Trash2, Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";
import type { LucideIcon } from "lucide-react";

// ---------------------------------------------------------------------------
// GraphQL operations
// ---------------------------------------------------------------------------

const DELETE_ATTACHMENT = gql`
  mutation DeleteAttachment($id: String!) {
    deleteAttachment(id: $id)
  }
`;

const NEW_ATTACHMENT_FRAGMENT = gql`
  fragment NewAttachment on TaskAttachment {
    id
    taskId
    fileName
    fileSize
    mimeType
    createdAt
  }
`;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Attachment {
  id: string;
  taskId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  createdAt: string;
}

interface UploadingFile {
  id: string;
  name: string;
  progress: number;
  status: "uploading" | "done" | "error";
  error?: string;
}

interface TaskAttachmentsProps {
  taskId: string;
  attachments: Attachment[];
  isPremium: boolean;
  uploadLabel: string;
  deleteLabel: string;
  downloadLabel: string;
  premiumRequiredLabel: string;
  premiumRequiredDesc: string;
  fileTooLargeLabel: string;
  storageFullLabel: string;
  dragDropHintLabel: string;
  uploadingLabel: string;
  deleteConfirmTitle: string;
  deleteConfirmDesc: string;
  deleteConfirmCancel: string;
  deleteConfirmAction: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileIcon(mimeType: string): LucideIcon {
  if (mimeType.startsWith("image/")) return Image;
  if (mimeType === "application/pdf") return FileText;
  return File;
}

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

/** Upload refused by the server; `code` says why (see /api/upload) */
class UploadError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** The file itself comes from the authenticated route, always as a download */
function downloadHref(attachmentId: string): string {
  return `/api/attachments/${encodeURIComponent(attachmentId)}`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function TaskAttachments({
  taskId,
  attachments,
  isPremium,
  uploadLabel,
  deleteLabel,
  downloadLabel,
  premiumRequiredLabel,
  premiumRequiredDesc,
  fileTooLargeLabel,
  storageFullLabel,
  dragDropHintLabel,
  uploadingLabel,
  deleteConfirmTitle,
  deleteConfirmDesc,
  deleteConfirmCancel,
  deleteConfirmAction,
}: TaskAttachmentsProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingFiles, setUploadingFiles] = useState<UploadingFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const { t } = useTranslations();
  const client = useApolloClient();

  const addToCache = useCallback(
    (attachment: Attachment) => {
      const cache = client.cache;
      cache.modify({
        id: cache.identify({ __typename: "Task", id: taskId }),
        fields: {
          attachments(existing = []) {
            const newRef = cache.writeFragment({
              data: { __typename: "TaskAttachment", ...attachment },
              fragment: NEW_ATTACHMENT_FRAGMENT,
            });
            return [...existing, newRef];
          },
        },
      });
    },
    [client, taskId],
  );

  const [deleteAttachment] = useMutation<{ deleteAttachment: boolean }>(DELETE_ATTACHMENT, {
    update(cache, _result, { variables }) {
      if (!variables?.id) return;
      const attachmentId = variables.id as string;
      cache.modify({
        id: cache.identify({ __typename: "Task", id: taskId }),
        fields: {
          attachments(existing = [], { readField }) {
            return existing.filter(
              (ref: { __ref: string }) => readField("id", ref) !== attachmentId,
            );
          },
        },
      });
      cache.evict({ id: cache.identify({ __typename: "TaskAttachment", id: attachmentId }) });
      cache.gc();
    },
  });

  const updateFileProgress = useCallback((id: string, progress: number) => {
    setUploadingFiles((prev) => prev.map((f) => (f.id === id ? { ...f, progress } : f)));
  }, []);

  const markFileDone = useCallback((id: string) => {
    setUploadingFiles((prev) =>
      prev.map((f) => (f.id === id ? { ...f, status: "done" as const, progress: 100 } : f)),
    );
    // Remove from list after a short delay
    setTimeout(() => {
      setUploadingFiles((prev) => prev.filter((f) => f.id !== id));
    }, 1000);
  }, []);

  const markFileError = useCallback((id: string, errorMessage: string) => {
    setUploadingFiles((prev) =>
      prev.map((f) => (f.id === id ? { ...f, status: "error" as const, error: errorMessage } : f)),
    );
    // Remove from list after a delay so user can see the error
    setTimeout(() => {
      setUploadingFiles((prev) => prev.filter((f) => f.id !== id));
    }, 5000);
  }, []);

  /** One request: the server stores the file and creates the attachment */
  async function uploadFile(id: string, file: globalThis.File) {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("taskId", taskId);

    const attachment = await new Promise<Attachment>((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      xhr.upload.addEventListener("progress", (e) => {
        if (e.lengthComputable) {
          updateFileProgress(id, (e.loaded / e.total) * 100);
        }
      });

      xhr.addEventListener("load", () => {
        try {
          const body = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300 && body.attachment) {
            resolve(body.attachment);
          } else {
            reject(new UploadError(typeof body.code === "string" ? body.code : "UPLOAD_FAILED"));
          }
        } catch {
          // e.g. 413 from the proxy in front of the app
          reject(new UploadError(xhr.status === 413 ? "FILE_TOO_LARGE" : "UPLOAD_FAILED"));
        }
      });

      xhr.addEventListener("error", () => reject(new UploadError("UPLOAD_FAILED")));

      xhr.open("POST", "/api/upload");
      xhr.send(formData);
    });

    addToCache(attachment);
  }

  function uploadErrorMessage(err: unknown): string {
    switch (err instanceof UploadError ? err.code : "") {
      case "FILE_TOO_LARGE":
        return fileTooLargeLabel;
      case "STORAGE_FULL":
        return storageFullLabel;
      case "FILE_TYPE_NOT_ALLOWED":
        return t("premium.fileTypeNotAllowed");
      case "PREMIUM_REQUIRED":
        return premiumRequiredLabel;
      default:
        return t("premium.uploadFailed");
    }
  }

  async function handleFiles(files: globalThis.File[]) {
    setError(null);

    // Filter out files that are too large
    const validFiles: globalThis.File[] = [];
    for (const file of files) {
      if (file.size > MAX_FILE_SIZE) {
        setError(fileTooLargeLabel);
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) return;

    // Add all files to uploading state (own id: two files may share a name)
    const queued = validFiles.map((file) => ({ id: crypto.randomUUID(), file }));
    setUploadingFiles((prev) => [
      ...prev,
      ...queued.map(({ id, file }) => ({
        id,
        name: file.name,
        progress: 0,
        status: "uploading" as const,
      })),
    ]);

    // Upload all files concurrently
    await Promise.all(
      queued.map(async ({ id, file }) => {
        try {
          await uploadFile(id, file);
          markFileDone(id);
        } catch (err) {
          if (err instanceof UploadError && err.code === "STORAGE_FULL") {
            setError(storageFullLabel);
          }
          markFileError(id, uploadErrorMessage(err));
        }
      }),
    );
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    // Copy files BEFORE resetting input (FileList is a live object)
    const files = Array.from(fileList);

    // Reset input so same file can be selected again
    e.target.value = "";

    await handleFiles(files);
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }

  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    await handleFiles(files);
  }

  function handleDelete(attachmentId: string) {
    deleteAttachment({ variables: { id: attachmentId } });
  }

  const isUploading = uploadingFiles.some((f) => f.status === "uploading");

  // Nothing to show for free users with no attachments
  if (!isPremium && attachments.length === 0) return null;

  return (
    <div className="space-y-2">
      {/* Attachment list */}
      {attachments.length > 0 && (
        <div className="space-y-1">
          {attachments.map((attachment) => {
            const Icon = getFileIcon(attachment.mimeType);
            return (
              <div
                key={attachment.id}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm"
              >
                <Icon className="text-muted-foreground h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{attachment.fileName}</span>
                <span className="text-muted-foreground shrink-0 text-xs">
                  {formatFileSize(attachment.fileSize)}
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title={downloadLabel}
                    asChild
                  >
                    <a
                      href={downloadHref(attachment.id)}
                      download={attachment.fileName}
                      aria-label={downloadLabel}
                    >
                      <Download className="h-3 w-3" />
                    </a>
                  </Button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="ghost" size="icon" className="h-6 w-6" title={deleteLabel}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{deleteConfirmTitle}</AlertDialogTitle>
                        <AlertDialogDescription>{deleteConfirmDesc}</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{deleteConfirmCancel}</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          onClick={() => handleDelete(attachment.id)}
                        >
                          {deleteConfirmAction}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Upload area / Premium CTA */}
      {isPremium ? (
        <>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleFileSelect}
          />

          {/* Drag & drop zone */}
          <div
            role="button"
            tabIndex={0}
            aria-label={uploadLabel}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed px-3 py-4 text-center transition-colors",
              isDragOver
                ? "border-primary bg-primary/5 text-primary"
                : "border-muted-foreground/25 text-muted-foreground hover:border-muted-foreground/50",
              isUploading && "pointer-events-none opacity-60",
            )}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            {isUploading ? (
              <Upload className="h-5 w-5 animate-pulse" />
            ) : (
              <Paperclip className="h-5 w-5" />
            )}
            <span className="text-xs">{isUploading ? uploadingLabel : dragDropHintLabel}</span>
          </div>

          {/* Per-file progress bars */}
          {uploadingFiles.length > 0 && (
            <div className="space-y-1.5">
              {uploadingFiles.map((file) => (
                <div key={file.id} className="space-y-0.5 px-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <span
                      className={cn(
                        "ml-2 shrink-0",
                        file.status === "error"
                          ? "text-red-500"
                          : file.status === "done"
                            ? "text-green-600"
                            : "text-muted-foreground",
                      )}
                    >
                      {file.status === "error"
                        ? file.error
                        : file.status === "done"
                          ? "100%"
                          : `${Math.round(file.progress)}%`}
                    </span>
                  </div>
                  <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-300",
                        file.status === "error"
                          ? "bg-red-500"
                          : file.status === "done"
                            ? "bg-green-600"
                            : "bg-primary",
                      )}
                      style={{ width: `${file.progress}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <a
          href="/settings"
          className="text-muted-foreground hover:text-foreground flex items-center gap-2 px-2 py-1 text-xs transition-colors"
        >
          <Lock className="h-3 w-3" />
          {premiumRequiredLabel} &mdash; {premiumRequiredDesc}
        </a>
      )}

      {/* Error message */}
      {error && <p className="px-2 text-xs text-red-500">{error}</p>}
    </div>
  );
}
