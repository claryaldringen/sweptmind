import { test as base, expect, type Page } from "@playwright/test";
import { createList, deleteList } from "./helpers";

/**
 * Console output that is known noise and says nothing about the app.
 * Keep this list short: every entry hides a class of real problems.
 */
const KNOWN_NOISE: RegExp[] = [
  // The dev server cannot always reach Google Fonts; Next falls back to a system font
  /fonts\.(googleapis|gstatic)\.com/,
  // Dev-only: React DevTools advert and Fast Refresh chatter
  /Download the React DevTools/,
  /\[Fast Refresh\]/,
  // A full page navigation aborts requests in flight: Auth.js logs its aborted session
  // fetch, and the aborted "report my time zone" mutation is answered from the offline
  // queue without data (Apollo logs the missing field). Neither reaches the user.
  /ClientFetchError: Failed to fetch/,
  /Missing field '%s' while writing result %o updateClientSettings/,
];

export interface TestList {
  id: string;
  name: string;
}

interface Fixtures {
  /**
   * Console errors a test expects (e.g. the network errors of an offline test).
   * One pattern, not a list: Playwright reads an array passed to `test.use` as a
   * [value, options] tuple.
   */
  allowedConsoleErrors: RegExp | null;
  /** Fails the test on page errors, console errors and hydration warnings. */
  consoleGuard: void;
  /** A fresh, empty list owned by the test user, opened in the page; deleted afterwards. */
  list: TestList;
}

function isHydrationMessage(text: string): boolean {
  return /hydrat|did not match|server rendered (HTML|text)/i.test(text);
}

export const test = base.extend<Fixtures>({
  allowedConsoleErrors: [null, { option: true }],

  consoleGuard: [
    async ({ page, allowedConsoleErrors }, provide) => {
      const problems: string[] = [];
      const allowed = allowedConsoleErrors ? [...KNOWN_NOISE, allowedConsoleErrors] : KNOWN_NOISE;
      const record = (kind: string, text: string) => {
        if (allowed.some((pattern) => pattern.test(text))) return;
        problems.push(`[${kind}] ${text}`);
      };

      page.on("pageerror", (error) => record("pageerror", error.stack ?? error.message));
      page.on("console", (message) => {
        const type = message.type();
        const text = message.text();
        if (type === "error") {
          const where = message.location().url;
          record("console.error", where ? `${text} (${where})` : text);
        } else if (type === "warning" && isHydrationMessage(text)) {
          record("console.warning", text);
        }
      });

      await provide();

      expect(problems, "unexpected browser console errors / page errors").toEqual([]);
    },
    { auto: true },
  ],

  list: async ({ page }, provide, testInfo) => {
    const name = `E2E ${testInfo.title.slice(0, 30)} ${Date.now()}`;
    const id = await createList(page, name);
    await page.goto(`/lists/${id}`);
    await expect(page.getByPlaceholder("Add task")).toBeVisible();
    await provide({ id, name });
    await deleteList(page, id).catch(() => {});
  },
});

export { expect };
export type { Page };
