import { app, BrowserWindow, dialog, session, shell } from "electron";
import * as fs from "fs";
import * as path from "path";
import {
  AvailableUpdate,
  fill,
  isCheckDue,
  isSnoozed,
  parseState,
  pickUpdate,
  RELEASES_API_URL,
  snooze,
  stringsFor,
  UpdateState,
} from "./update-check";

/**
 * Update notice (see update-check.ts for why there is no auto-update). Checks after start
 * and then once a day while the app runs; "Check for Updates…" in the menu checks on demand.
 */

const START_DELAY_MS = 15 * 1000;
/** How often the running app looks whether the daily check is due */
const TICK_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;

const statePath = () => path.join(app.getPath("userData"), "update-state.json");

function readState(): UpdateState {
  try {
    return parseState(fs.readFileSync(statePath(), "utf8"));
  } catch {
    return {};
  }
}

function writeState(state: UpdateState): void {
  try {
    fs.writeFileSync(statePath(), JSON.stringify(state));
  } catch {
    // Not remembering only means asking again sooner
  }
}

/**
 * Asks GitHub for the releases. The request goes through its own in-memory session — no
 * cookies, no storage shared with the window — and says nothing about the user or the
 * installed version; the comparison happens here.
 */
async function fetchReleases(): Promise<unknown> {
  const response = await session.fromPartition("update-check").fetch(RELEASES_API_URL, {
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "SweptMind-Desktop",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return response.json();
}

let dialogOpen = false;

async function showMessage(
  getWindow: () => BrowserWindow | null,
  options: Electron.MessageBoxOptions,
): Promise<number> {
  const window = getWindow();
  // A sheet on a hidden window would never be seen
  const parent = window && !window.isDestroyed() && window.isVisible() ? window : null;
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);
  return response;
}

async function offerUpdate(
  getWindow: () => BrowserWindow | null,
  update: AvailableUpdate,
): Promise<void> {
  const strings = stringsFor(app.getLocale());
  const choice = await showMessage(getWindow, {
    type: "info",
    message: strings.availableTitle,
    detail: fill(strings.availableDetail, { latest: update.version, current: app.getVersion() }),
    buttons: [strings.download, strings.later],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice === 0) {
    void shell.openExternal(update.url);
  } else {
    writeState(snooze(readState(), update.version, Date.now()));
  }
}

/**
 * `manual` is the menu item: it ignores "Later", and also reports "up to date" and failures.
 * The background check stays silent unless there is something new.
 */
export async function checkForUpdates(
  getWindow: () => BrowserWindow | null,
  { manual }: { manual: boolean },
): Promise<void> {
  if (dialogOpen) return;
  dialogOpen = true;
  try {
    const strings = stringsFor(app.getLocale());
    let update: AvailableUpdate | null;
    try {
      // Remember the attempt first, so that a failing check isn't repeated every hour
      writeState({ ...readState(), lastCheckedAt: Date.now() });
      update = pickUpdate(await fetchReleases(), app.getVersion());
    } catch {
      // Offline, rate limit, unexpected answer
      if (manual) {
        await showMessage(getWindow, {
          type: "warning",
          message: strings.failedTitle,
          detail: strings.failedDetail,
          buttons: [strings.ok],
        });
      }
      return;
    }

    if (!update) {
      if (manual) {
        await showMessage(getWindow, {
          type: "info",
          message: strings.upToDateTitle,
          detail: fill(strings.upToDateDetail, { current: app.getVersion() }),
          buttons: [strings.ok],
        });
      }
      return;
    }
    if (!manual && isSnoozed(readState(), update.version, Date.now())) return;
    await offerUpdate(getWindow, update);
  } catch {
    // A dialog that could not be shown is not worth crashing the app
  } finally {
    dialogOpen = false;
  }
}

export function scheduleUpdateChecks(getWindow: () => BrowserWindow | null): void {
  // Run from source (yarn dev) app.getVersion() is Electron's version — nothing to compare
  if (!app.isPackaged) return;
  setTimeout(() => void checkForUpdates(getWindow, { manual: false }), START_DELAY_MS);
  setInterval(() => {
    if (isCheckDue(readState(), Date.now())) void checkForUpdates(getWindow, { manual: false });
  }, TICK_MS);
}

export const updateMenuLabel = (): string => stringsFor(app.getLocale()).menuItem;
