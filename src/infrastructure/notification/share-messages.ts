import type { ShareNotification } from "@/domain/ports/notification-sender";
import type { Dictionary } from "@/lib/i18n/types";
import { interpolate } from "@/lib/i18n/interpolate";

/** Text of a share/connection push notification in the given dictionary's language. */
export function buildShareMessage(
  notification: ShareNotification,
  dict: Dictionary,
): { title: string; body: string } {
  const t = dict.shareNotifications;
  switch (notification.type) {
    case "task_shared":
      return {
        title: t.taskSharedTitle,
        body: interpolate(t.taskSharedBody, { title: notification.taskTitle }),
      };
    case "shared_field_changed":
      return {
        title: t.taskUpdatedTitle,
        body: interpolate(t.taskUpdatedBody, { title: notification.taskTitle }),
      };
    case "owner_completed":
      return {
        title: t.ownerCompletedTitle,
        body: interpolate(t.ownerCompletedBody, { title: notification.taskTitle }),
      };
    case "owner_deleted":
      return {
        title: t.ownerDeletedTitle,
        body: interpolate(t.ownerDeletedBody, { title: notification.taskTitle }),
      };
    case "invite_accepted":
      return {
        title: t.inviteAcceptedTitle,
        body: interpolate(t.inviteAcceptedBody, {
          name: notification.userName ?? dict.sharing.inviteSomeone,
        }),
      };
  }
}
