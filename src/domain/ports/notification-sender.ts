/**
 * What happened – the text is composed by the sender in the recipient's language
 * (`users.locale`), so the domain only says which event to announce.
 */
export type ShareNotification =
  | { type: "task_shared"; taskId: string; taskTitle: string }
  | { type: "shared_field_changed"; taskId: string; taskTitle: string }
  | { type: "owner_completed"; taskId: string; taskTitle: string }
  | { type: "owner_deleted"; taskId: string; taskTitle: string }
  | { type: "invite_accepted"; userName: string | null };

export interface INotificationSender {
  send(userId: string, notification: ShareNotification): Promise<void>;
}
