/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, afterEach } from "vitest";

const plugin = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  search: vi.fn(),
}));
const registerPlugin = vi.hoisted(() => vi.fn());
vi.mock("@capacitor/core", () => ({ registerPlugin }));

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

  describe("in an app built without the contact lookup plugin", () => {
    it("is unsupported and never calls the plugin", async () => {
      const isPluginAvailable = vi.fn().mockReturnValue(false);
      setCapacitor({ isPluginAvailable });
      const adapter = new CapacitorContactsAdapter();

      expect(adapter.isSupported()).toBe(false);
      expect(isPluginAvailable).toHaveBeenCalledWith("ContactLookup");
      expect(await adapter.checkPermission()).toBe("denied");
      expect(await adapter.requestPermission()).toBe("denied");
      expect(await adapter.searchByName("Jana")).toEqual([]);
      expect(registerPlugin).not.toHaveBeenCalled();
    });

    it("is unsupported without the Capacitor runtime", () => {
      expect(new CapacitorContactsAdapter().isSupported()).toBe(false);
      setCapacitor(undefined);
      expect(new CapacitorContactsAdapter().isSupported()).toBe(false);
    });
  });

  describe("with the plugin", () => {
    function supportedAdapter() {
      setCapacitor({ isPluginAvailable: () => true });
      registerPlugin.mockReturnValue(plugin);
      return new CapacitorContactsAdapter();
    }

    it("reports the permission without asking", async () => {
      const adapter = supportedAdapter();
      plugin.checkPermissions.mockResolvedValue({ contacts: "prompt-with-rationale" });

      expect(adapter.isSupported()).toBe(true);
      expect(await adapter.checkPermission()).toBe("prompt");
      expect(registerPlugin).toHaveBeenCalledWith("ContactLookup");
      expect(plugin.requestPermissions).not.toHaveBeenCalled();
    });

    it("asks for the permission and reports a refusal", async () => {
      const adapter = supportedAdapter();
      plugin.requestPermissions.mockResolvedValueOnce({ contacts: "granted" });
      expect(await adapter.requestPermission()).toBe("granted");

      plugin.requestPermissions.mockResolvedValueOnce({ contacts: "denied" });
      expect(await adapter.requestPermission()).toBe("denied");

      plugin.requestPermissions.mockRejectedValueOnce(new Error("no activity"));
      expect(await adapter.requestPermission()).toBe("denied");
    });

    it("returns the contacts the phone found, without those lacking a number", async () => {
      const adapter = supportedAdapter();
      plugin.search.mockResolvedValue({
        contacts: [
          { name: "Jana Nováková", phones: ["+420 111", ""] },
          { name: "Jana bez čísla", phones: [] },
        ],
      });

      expect(await adapter.searchByName("  jana ")).toEqual([
        { name: "Jana Nováková", phones: ["+420 111"] },
      ]);
      expect(plugin.search).toHaveBeenCalledWith({ name: "jana" });
    });

    it("doesn't search for an empty name", async () => {
      const adapter = supportedAdapter();
      expect(await adapter.searchByName("   ")).toEqual([]);
      expect(plugin.search).not.toHaveBeenCalled();
    });
  });
});
