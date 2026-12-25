import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const account = {
  access_token: "access",
  refresh_token: "refresh",
  expires_at: Math.floor(Date.now() / 1000) + 3600,
};
const updates: Record<string, unknown>[] = [];

vi.mock("@/server/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: async () => [account] }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return { where: async () => undefined };
      },
    }),
  },
}));

import {
  clearTokens,
  insertEvent,
  listEvents,
  patchEvent,
  watchEvents,
} from "../google-calendar-client";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("google-calendar-client", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    updates.length = 0;
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const requestedUrl = (call: number) => new URL(fetchMock.mock.calls[call][0] as string);

  describe("listEvents", () => {
    it("projde všechny stránky a vrátí sync token z poslední", async () => {
      fetchMock
        .mockResolvedValueOnce(json({ items: [{ id: "a" }], nextPageToken: "p2" }))
        .mockResolvedValueOnce(json({ items: [{ id: "b" }], nextPageToken: "p3" }))
        .mockResolvedValueOnce(json({ items: [{ id: "c" }], nextSyncToken: "sync-1" }));

      const result = await listEvents("user-1", "primary", "old-token");

      expect(result.items.map((e) => e.id)).toEqual(["a", "b", "c"]);
      expect(result.nextSyncToken).toBe("sync-1");
      expect(requestedUrl(0).searchParams.get("pageToken")).toBeNull();
      expect(requestedUrl(1).searchParams.get("pageToken")).toBe("p2");
      expect(requestedUrl(2).searchParams.get("pageToken")).toBe("p3");
      // The sync token goes with every page of the same listing
      expect(requestedUrl(2).searchParams.get("syncToken")).toBe("old-token");
    });

    it("po vypršení sync tokenu (410) udělá plnou synchronizaci", async () => {
      fetchMock
        .mockResolvedValueOnce(json({}, 410))
        .mockResolvedValueOnce(json({ items: [{ id: "a" }], nextSyncToken: "fresh" }));

      const result = await listEvents("user-1", "primary", "expired");

      expect(result.nextSyncToken).toBe("fresh");
      expect(requestedUrl(1).searchParams.get("syncToken")).toBeNull();
      expect(requestedUrl(1).searchParams.get("timeMin")).not.toBeNull();
    });

    it("nekonečné stránkování ukončí chybou", async () => {
      fetchMock.mockImplementation(async () => json({ items: [], nextPageToken: "again" }));

      await expect(listEvents("user-1", "primary")).rejects.toThrow(/pages/);
    });
  });

  it("každý požadavek na Google má časový limit", async () => {
    fetchMock.mockImplementation(async () => json({ items: [] }));

    await listEvents("user-1", "primary");

    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("obnova tokenu má časový limit také", async () => {
    account.expires_at = 0;
    fetchMock
      .mockResolvedValueOnce(json({ access_token: "new", expires_in: 3600 }))
      .mockResolvedValueOnce(json({ items: [] }));

    try {
      await listEvents("user-1", "primary");
    } finally {
      account.expires_at = Math.floor(Date.now() / 1000) + 3600;
    }

    expect(String(fetchMock.mock.calls[0][0])).toContain("oauth2.googleapis.com/token");
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("insertEvent vrátí null, když událost s daným id už existuje (409)", async () => {
    fetchMock.mockResolvedValue(json({ error: "duplicate" }, 409));
    const event = { summary: "x", start: { date: "2026-01-01" }, end: { date: "2026-01-02" } };

    expect(await insertEvent("user-1", "primary", { ...event, id: "sm123" })).toBeNull();
    await expect(insertEvent("user-1", "primary", event)).rejects.toThrow("409");
  });

  it("patchEvent vrátí null u smazané události (404 / 410)", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 404)).mockResolvedValueOnce(json({}, 410));

    expect(await patchEvent("user-1", "primary", "ev", { summary: "x" })).toBeNull();
    expect(await patchEvent("user-1", "primary", "ev", { summary: "x" })).toBeNull();
  });

  it("watchEvents vrátí i resourceId potřebné k zastavení kanálu", async () => {
    fetchMock.mockResolvedValue(json({ expiration: "1790000000000", resourceId: "res-9" }));

    expect(await watchEvents("user-1", "primary", "ch-1", "https://example.test/hook")).toEqual({
      expiration: "1790000000000",
      resourceId: "res-9",
    });
  });

  it("clearTokens smaže přístupový i obnovovací token", async () => {
    await clearTokens("user-1");

    expect(updates).toEqual([
      { access_token: null, refresh_token: null, expires_at: null, scope: null },
    ]);
  });
});
