/**
 * Update notice without auto-update: the app is signed ad hoc (no Apple Developer ID), so
 * Squirrel.Mac can't replace it. Instead the main process asks GitHub for the newest
 * `desktop-v*` release and offers the download. This file is the pure part (no `electron`
 * import) so it can be tested with plain Node — see test/update-check.test.mjs.
 */

export const RELEASES_REPO = "claryaldringen/sweptmind";
export const RELEASES_API_URL = `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=100`;
export const TAG_PREFIX = "desktop-v";
export const DMG_NAME = "SweptMind.dmg";

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** "Later" hides the offer of that one version for this long; a newer version asks again */
export const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

export interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

// https://semver.org — build metadata (+…) is accepted and ignored
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(input: string): Version | null {
  const match = SEMVER.exec(input.trim().replace(/^v/, ""));
  if (!match) return null;
  const [major, minor, patch] = [match[1], match[2], match[3]].map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  return { major, minor, patch, prerelease: match[4] ? match[4].split(".") : [] };
}

function comparePrerelease(a: string[], b: string[]): number {
  // A version without a prerelease part is newer than the same version with one
  if (a.length === 0 || b.length === 0) return (a.length === 0 ? 1 : 0) - (b.length === 0 ? 1 : 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const aNumeric = /^\d+$/.test(a[i]);
    const bNumeric = /^\d+$/.test(b[i]);
    if (aNumeric && bNumeric) {
      const diff = Number(a[i]) - Number(b[i]);
      if (diff !== 0) return Math.sign(diff);
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1;
    } else if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  return 0;
}

/** Negative when `a` is older than `b`, positive when newer, 0 when the same */
export function compareVersions(a: Version, b: Version): number {
  return (
    Math.sign(a.major - b.major) ||
    Math.sign(a.minor - b.minor) ||
    Math.sign(a.patch - b.patch) ||
    comparePrerelease(a.prerelease, b.prerelease)
  );
}

export interface AvailableUpdate {
  /** Version without the tag prefix, e.g. "1.2.0" */
  version: string;
  /** Where "Download" leads: the .dmg of that release, or its page when it has none */
  url: string;
}

/**
 * Picks the newest published desktop release that is newer than `currentVersion`.
 * `releases` is the untrusted JSON from GitHub; the URL is built here from the tag (which
 * has to be `desktop-v` + a valid version), never taken from the response.
 */
export function pickUpdate(releases: unknown, currentVersion: string): AvailableUpdate | null {
  const current = parseVersion(currentVersion);
  if (!current || !Array.isArray(releases)) return null;

  let best: { version: Version; tag: string; hasDmg: boolean } | null = null;
  for (const release of releases as unknown[]) {
    if (typeof release !== "object" || release === null) continue;
    const { tag_name: tag, draft, prerelease, assets } = release as Record<string, unknown>;
    if (typeof tag !== "string" || !tag.startsWith(TAG_PREFIX)) continue;
    if (draft === true || prerelease === true) continue;
    const version = parseVersion(tag.slice(TAG_PREFIX.length));
    if (!version || version.prerelease.length > 0) continue;
    if (compareVersions(version, current) <= 0) continue;
    if (best && compareVersions(version, best.version) <= 0) continue;
    const hasDmg =
      Array.isArray(assets) &&
      assets.some(
        (asset) =>
          typeof asset === "object" &&
          asset !== null &&
          (asset as Record<string, unknown>).name === DMG_NAME,
      );
    best = { version, tag, hasDmg };
  }
  if (!best) return null;

  const { major, minor, patch } = best.version;
  const tag = encodeURIComponent(best.tag);
  return {
    version: `${major}.${minor}.${patch}`,
    url: best.hasDmg
      ? `https://github.com/${RELEASES_REPO}/releases/download/${tag}/${DMG_NAME}`
      : `https://github.com/${RELEASES_REPO}/releases/tag/${tag}`,
  };
}

/** What the app remembers between runs (update-state.json in userData) */
export interface UpdateState {
  lastCheckedAt?: number;
  snoozedVersion?: string;
  snoozedUntil?: number;
}

/** Reads the state file's content; anything unexpected counts as "nothing remembered" */
export function parseState(json: string): UpdateState {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  if (typeof raw !== "object" || raw === null) return {};
  const { lastCheckedAt, snoozedVersion, snoozedUntil } = raw as Record<string, unknown>;
  const state: UpdateState = {};
  if (typeof lastCheckedAt === "number" && Number.isFinite(lastCheckedAt)) {
    state.lastCheckedAt = lastCheckedAt;
  }
  if (
    typeof snoozedVersion === "string" &&
    typeof snoozedUntil === "number" &&
    Number.isFinite(snoozedUntil)
  ) {
    state.snoozedVersion = snoozedVersion;
    state.snoozedUntil = snoozedUntil;
  }
  return state;
}

/** Is a background check due? A clock moved back (last check "in the future") counts as due. */
export function isCheckDue(state: UpdateState, now: number): boolean {
  const last = state.lastCheckedAt;
  return last === undefined || last > now || now - last >= CHECK_INTERVAL_MS;
}

/** Did the user answer "Later" to this very version recently? */
export function isSnoozed(state: UpdateState, version: string, now: number): boolean {
  return (
    state.snoozedVersion === version &&
    state.snoozedUntil !== undefined &&
    now < state.snoozedUntil &&
    // a clock moved back must not stretch the snooze
    state.snoozedUntil - now <= SNOOZE_MS
  );
}

export function snooze(state: UpdateState, version: string, now: number): UpdateState {
  return { ...state, snoozedVersion: version, snoozedUntil: now + SNOOZE_MS };
}

const STRINGS = {
  en: {
    menuItem: "Check for Updates…",
    availableTitle: "A new version of SweptMind is available",
    availableDetail:
      "Version {latest} is available, you have {current}. Download it and replace the app in Applications.",
    download: "Download",
    later: "Later",
    upToDateTitle: "You're up to date",
    upToDateDetail: "SweptMind {current} is the latest version.",
    failedTitle: "Couldn't check for updates",
    failedDetail: "Check your internet connection and try again later.",
    ok: "OK",
  },
  cs: {
    menuItem: "Zkontrolovat aktualizace…",
    availableTitle: "Je k dispozici nová verze SweptMind",
    availableDetail:
      "K dispozici je verze {latest}, máš {current}. Stáhni ji a nahraď aplikaci ve složce Aplikace.",
    download: "Stáhnout",
    later: "Později",
    upToDateTitle: "Máš aktuální verzi",
    upToDateDetail: "SweptMind {current} je nejnovější verze.",
    failedTitle: "Aktualizace se nepodařilo zkontrolovat",
    failedDetail: "Zkontroluj připojení k internetu a zkus to později.",
    ok: "OK",
  },
} as const;

export type UpdateStrings = Record<keyof (typeof STRINGS)["en"], string>;

/** `locale` as from app.getLocale() ("cs", "cs-CZ", "en-US", …); anything unknown gets English */
export function stringsFor(locale: string): UpdateStrings {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  return language === "cs" ? STRINGS.cs : STRINGS.en;
}

export function fill(text: string, params: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => params[key] ?? whole);
}
