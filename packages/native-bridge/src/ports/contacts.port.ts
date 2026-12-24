import type { Contact, ContactsPermissionStatus } from "../types";

export interface ContactsPort {
  /** The app can look into the phone's contacts at all (the native side is built in). */
  isSupported(): boolean;
  /** Current state of the permission, without asking. */
  checkPermission(): Promise<ContactsPermissionStatus>;
  /** Shows the system permission dialog. Call only after the user asked for the lookup. */
  requestPermission(): Promise<ContactsPermissionStatus>;
  /** Contacts with a phone number matching the name; empty without the permission. */
  searchByName(name: string): Promise<Contact[]>;
}
