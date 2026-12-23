import { builder } from "../builder";
import {
  ConnectionInviteRef,
  UserConnectionRef,
  SharedTaskInfoRef,
  IncomingShareInfoRef,
  ShareUserRef,
  SharedTaskSummaryRef,
  ListRef,
} from "./refs";
import {
  createConnectionInviteSchema,
  inviteTokenSchema,
  shareTaskSchema,
  sharingIdSchema,
  sharingTargetListSchema,
} from "@/lib/graphql-validators";

// ── Types ──────────────────────────────────────────────────────────────────

export const ConnectionInviteType = ConnectionInviteRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    token: t.exposeString("token"),
    status: t.exposeString("status"),
    expiresAt: t.string({
      resolve: (invite) => invite.expiresAt.toISOString(),
    }),
    createdAt: t.string({
      resolve: (invite) => invite.createdAt.toISOString(),
    }),
  }),
});

// The other party of a connection or share: public profile only (no settings, premium
// status or account dates – those stay on the full User type, which is the caller's own).
const ShareUserType = ShareUserRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    name: t.exposeString("name", { nullable: true }),
    email: t.exposeString("email", { nullable: true }),
    image: t.exposeString("image", { nullable: true }),
  }),
});

// The other party's copy of a shared task. Deliberately not the Task type: notes, steps,
// tags, attachments and the rest of the copy belong to its owner.
const SharedTaskSummaryType = SharedTaskSummaryRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    title: t.exposeString("title"),
    isCompleted: t.exposeBoolean("isCompleted"),
  }),
});

export const UserConnectionType = UserConnectionRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    connectedUser: t.field({
      type: ShareUserType,
      resolve: (connection) => connection.connectedUser,
    }),
    targetList: t.field({
      type: ListRef,
      nullable: true,
      resolve: async (connection, _args, ctx) => {
        if (!connection.targetListId) return null;
        return ctx.loaders.listById.load(connection.targetListId);
      },
    }),
    sharedTaskCount: t.exposeInt("sharedTaskCount"),
    createdAt: t.string({
      resolve: (connection) => connection.createdAt.toISOString(),
    }),
  }),
});

export const SharedTaskInfoType = SharedTaskInfoRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    sharedWith: t.field({
      type: ShareUserType,
      resolve: (info) => info.user,
    }),
    targetTask: t.field({
      type: SharedTaskSummaryType,
      resolve: (info) => info.task,
    }),
    createdAt: t.string({
      resolve: (info) => info.createdAt.toISOString(),
    }),
  }),
});

export const IncomingShareInfoType = IncomingShareInfoRef.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    owner: t.field({
      type: ShareUserType,
      resolve: (info) => info.user,
    }),
    sourceTask: t.field({
      type: SharedTaskSummaryType,
      resolve: (info) => info.task,
    }),
    createdAt: t.string({
      resolve: (info) => info.createdAt.toISOString(),
    }),
  }),
});

// ── Queries ────────────────────────────────────────────────────────────────

builder.queryField("sharingDefaultListId", (t) =>
  t.string({
    nullable: true,
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => {
      const user = await ctx.services.user.getById(ctx.userId!);
      return user?.sharingDefaultListId ?? null;
    },
  }),
);

builder.queryField("connections", (t) =>
  t.field({
    type: [UserConnectionType],
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => ctx.services.connection.getConnections(ctx.userId!),
  }),
);

builder.queryField("connectionInvites", (t) =>
  t.field({
    type: [ConnectionInviteType],
    authScopes: { authenticated: true },
    resolve: async (_root, _args, ctx) => ctx.services.connection.getInvites(ctx.userId!),
  }),
);

builder.queryField("taskShares", (t) =>
  t.field({
    type: [SharedTaskInfoType],
    authScopes: { authenticated: true },
    args: {
      taskId: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) =>
      ctx.services.taskSharing.getSharedCopies(sharingIdSchema.parse(args.taskId), ctx.userId!),
  }),
);

builder.queryField("taskShareSource", (t) =>
  t.field({
    type: IncomingShareInfoType,
    nullable: true,
    authScopes: { authenticated: true },
    args: {
      taskId: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) =>
      ctx.services.taskSharing.getSharedOriginal(sharingIdSchema.parse(args.taskId), ctx.userId!),
  }),
);

// ── Mutations ──────────────────────────────────────────────────────────────

builder.mutationField("createConnectionInvite", (t) =>
  t.field({
    type: ConnectionInviteType,
    authScopes: { authenticated: true },
    args: {
      taskId: t.arg.string({ required: false }),
    },
    resolve: async (_root, args, ctx) => {
      const input = createConnectionInviteSchema.parse(args);
      return ctx.services.connection.createInvite(ctx.userId!, input.taskId ?? undefined);
    },
  }),
);

builder.mutationField("acceptConnectionInvite", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      token: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      await ctx.services.connection.acceptInvite(inviteTokenSchema.parse(args.token), ctx.userId!);
      return true;
    },
  }),
);

builder.mutationField("cancelConnectionInvite", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      inviteId: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      await ctx.services.connection.cancelInvite(sharingIdSchema.parse(args.inviteId), ctx.userId!);
      return true;
    },
  }),
);

builder.mutationField("disconnect", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      connectedUserId: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      await ctx.services.connection.disconnect(
        ctx.userId!,
        sharingIdSchema.parse(args.connectedUserId),
      );
      return true;
    },
  }),
);

builder.mutationField("updateConnectionTargetList", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      connectionId: t.arg.string({ required: true }),
      listId: t.arg.string({ required: false }),
    },
    resolve: async (_root, args, ctx) => {
      const input = sharingTargetListSchema.parse(args);
      await ctx.services.connection.updateTargetList(
        ctx.userId!,
        input.connectionId,
        input.listId ?? null,
      );
      return true;
    },
  }),
);

builder.mutationField("updateSharingDefaultList", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      listId: t.arg.string({ required: false }),
    },
    resolve: async (_root, args, ctx) => {
      const listId = sharingIdSchema.nullish().parse(args.listId);
      await ctx.services.user.updateSharingDefaultList(ctx.userId!, listId ?? null);
      return true;
    },
  }),
);

builder.mutationField("shareTask", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      taskId: t.arg.string({ required: true }),
      targetUserId: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      const input = shareTaskSchema.parse(args);
      await ctx.services.taskSharing.shareTask(input.taskId, ctx.userId!, input.targetUserId);
      return true;
    },
  }),
);

builder.mutationField("unshareTask", (t) =>
  t.field({
    type: "Boolean",
    authScopes: { authenticated: true },
    args: {
      sharedTaskId: t.arg.string({ required: true }),
    },
    resolve: async (_root, args, ctx) => {
      await ctx.services.taskSharing.unshareTask(
        sharingIdSchema.parse(args.sharedTaskId),
        ctx.userId!,
      );
      return true;
    },
  }),
);
