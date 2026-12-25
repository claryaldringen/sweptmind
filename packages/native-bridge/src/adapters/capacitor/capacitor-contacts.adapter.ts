import type { ContactsPort } from "../../ports/contacts.port";
import type { Contact, ContactsPermissionStatus } from "../../types";

/**
 * Name of the native plugin in apps/mobile/android (ContactLookupPlugin, registered in
 * MainActivity). It asks only for READ_CONTACTS and searches on the device — the page gets
 * just the matching contacts.
 */
const PLUGIN_NAME = "ContactLookup";

interface ContactLookupPlugin {
  checkPermissions(): Promise<{ contacts: string }>;
  requestPermissions(): Promise<{ contacts: string }>;
  search(options: { name: string }): Promise<{ contacts: Contact[] }>;
}

interface CapacitorGlobal {
  isPluginAvailable?: (name: string) => boolean;
}

function toStatus(state: string): ContactsPermissionStatus {
  if (state === "granted") return "granted";
  if (state === "denied") return "denied";
  return "prompt";
}

export class CapacitorContactsAdapter implements ContactsPort {
  /**
   * Only when the native plugin is built into the installed app — an older build (or iOS)
   * doesn't have it, every call would fail there and the UI must not offer the feature.
   */
  isSupported(): boolean {
    if (typeof window === "undefined") return false;
    const capacitor = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
    try {
      return capacitor?.isPluginAvailable?.(PLUGIN_NAME) === true;
    } catch {
      return false;
    }
  }

  async checkPermission(): Promise<ContactsPermissionStatus> {
    if (!this.isSupported()) return "denied";
    try {
      const plugin = await this.plugin();
      return toStatus((await plugin.checkPermissions()).contacts);
    } catch {
      return "denied";
    }
  }

  async requestPermission(): Promise<ContactsPermissionStatus> {
    if (!this.isSupported()) return "denied";
    try {
      const plugin = await this.plugin();
      return toStatus((await plugin.requestPermissions()).contacts);
    } catch {
      return "denied";
    }
  }

  async searchByName(name: string): Promise<Contact[]> {
    const query = name.trim();
    if (!query || !this.isSupported()) return [];
    const plugin = await this.plugin();
    const { contacts } = await plugin.search({ name: query });
    return (contacts ?? [])
      .map((c) => ({ name: c.name ?? "", phones: (c.phones ?? []).filter(Boolean) }))
      .filter((c) => c.phones.length > 0);
  }

  private async plugin(): Promise<ContactLookupPlugin> {
    const { registerPlugin } = await import("@capacitor/core");
    return registerPlugin<ContactLookupPlugin>(PLUGIN_NAME);
  }
}
