/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, afterEach } from "vitest";

const getContacts = vi.hoisted(() => vi.fn());
vi.mock("@capacitor-community/contacts", () => ({ Contacts: { getContacts } }));

import { CapacitorContactsAdapter } from "../adapters/capacitor/capacitor-contacts.adapter";

function setCapacitor(capacitor: unknown) {
  Object.defineProperty(globalThis, "window", {
    value: { Capacitor: capacitor },
    writable: true,
    configurable: true,
  });
}

describe("CapacitorContactsAdapter", () => {
  afterEach(() => {
    delete (globalThis as any).window;
    vi.clearAllMocks();
  });

  it("is unsupported when the app was built without the contacts plugin", async () => {
    const isPluginAvailable = vi.fn().mockReturnValue(false);
    setCapacitor({ isPluginAvailable });
    const adapter = new CapacitorContactsAdapter();

    expect(adapter.isSupported()).toBe(false);
    expect(isPluginAvailable).toHaveBeenCalledWith("Contacts");
    expect(await adapter.searchByName("Jana")).toEqual([]);
    expect(getContacts).not.toHaveBeenCalled();
  });

  it("is unsupported without the Capacitor runtime", () => {
    expect(new CapacitorContactsAdapter().isSupported()).toBe(false);
    setCapacitor(undefined);
    expect(new CapacitorContactsAdapter().isSupported()).toBe(false);
  });

  it("searches contacts by name when the plugin is available", async () => {
    setCapacitor({ isPluginAvailable: () => true });
    getContacts.mockResolvedValue({
      contacts: [
        { name: { display: "Jana Nováková" }, phones: [{ number: "+420 111" }] },
        { name: { display: "Petr" }, phones: [{ number: "+420 222" }] },
        { name: { display: "Jana bez čísla" }, phones: [] },
      ],
    });
    const adapter = new CapacitorContactsAdapter();

    expect(adapter.isSupported()).toBe(true);
    expect(await adapter.searchByName("jana")).toEqual([
      { name: "Jana Nováková", phones: ["+420 111"] },
    ]);
  });
});
