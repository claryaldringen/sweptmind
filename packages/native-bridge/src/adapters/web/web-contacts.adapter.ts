import type { ContactsPort } from "../../ports/contacts.port";
import type { Contact, ContactsPermissionStatus } from "../../types";

export class WebContactsAdapter implements ContactsPort {
  isSupported(): boolean {
    return false;
  }

  async checkPermission(): Promise<ContactsPermissionStatus> {
    return "denied";
  }

  async requestPermission(): Promise<ContactsPermissionStatus> {
    return "denied";
  }

  async searchByName(_name: string): Promise<Contact[]> {
    return [];
  }
}
