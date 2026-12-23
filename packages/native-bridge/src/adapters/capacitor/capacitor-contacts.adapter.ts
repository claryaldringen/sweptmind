import type { ContactsPort } from "../../ports/contacts.port";
import type { Contact } from "../../types";

/** Name the @capacitor-community/contacts plugin registers under. */
const PLUGIN_NAME = "Contacts";

interface CapacitorGlobal {
  isPluginAvailable?: (name: string) => boolean;
}

export class CapacitorContactsAdapter implements ContactsPort {
  /**
   * Only when the native side of the contacts plugin is built into this app. It isn't yet
   * (not in apps/mobile, no READ_CONTACTS permission), and without it every call would fail —
   * so the UI must not offer the feature.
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

  async searchByName(name: string): Promise<Contact[]> {
    if (!this.isSupported()) return [];
    const { Contacts } = await import("@capacitor-community/contacts");

    const result = await Contacts.getContacts({
      projection: {
        name: true,
        phones: true,
      },
    });

    const query = name.toLowerCase();
    return result.contacts
      .filter((c) => {
        const displayName = c.name?.display ?? "";
        return displayName.toLowerCase().includes(query);
      })
      .map((c) => ({
        name: c.name?.display ?? "",
        phones: (c.phones ?? []).map((p) => p.number ?? "").filter(Boolean),
      }))
      .filter((c) => c.phones.length > 0);
  }
}
