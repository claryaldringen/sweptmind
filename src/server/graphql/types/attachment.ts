import { builder } from "../builder";
import { AttachmentRef } from "./refs";

export const AttachmentType = AttachmentRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    taskId: t.exposeString("taskId"),
    fileName: t.exposeString("fileName"),
    fileSize: t.exposeInt("fileSize"),
    mimeType: t.exposeString("mimeType"),
    createdAt: t.field({
      type: "String",
      resolve: (a) => a.createdAt.toISOString(),
    }),
  }),
});

// Mutation: delete attachment
builder.mutationField("deleteAttachment", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      id: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      await ctx.services.attachment.deleteAttachment(args.id, ctx.userId!);
      return true;
    },
  }),
);

// Query: where to download the attachment from (authenticated route, not the file itself)
builder.queryField("attachmentDownloadUrl", (t) =>
  t.field({
    type: "String",
    authScopes: { authenticated: true },
    args: {
      id: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      return ctx.services.attachment.getDownloadUrl(args.id, ctx.userId!);
    },
  }),
);
