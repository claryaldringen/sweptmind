/**
 * Android App Links: which https://sweptmind.com links open in the installed app, and the
 * Digital Asset Links statement (/.well-known/assetlinks.json) that lets Android verify them.
 */

export const ANDROID_PACKAGE_NAME = "com.sweptmind.app";

/**
 * First path segments that open in the app: the signed-in part (every folder of
 * src/app/(app)) and invitations. Landing, legal and sign-in pages, /api, /native-login and
 * /cli stay in the browser. The intent filter in AndroidManifest.xml lists the same paths —
 * src/lib/__tests__/app-links.test.ts fails when the two differ.
 */
export const APP_LINK_SEGMENTS = [
  "context",
  "invite",
  "lists",
  "nearby",
  "planned",
  "search",
  "settings",
  "tags",
  "tasks",
] as const;

/**
 * SHA-256 certificate fingerprints from ANDROID_APP_LINKS_SHA256 (comma separated — the Play
 * app signing key and the key of the APK on GitHub can differ). Accepts the colon form from
 * Play Console / keytool and plain hex; anything else is dropped.
 */
export function parseAppLinkFingerprints(value: string | undefined | null): string[] {
  if (!value) return [];
  const fingerprints = new Set<string>();
  for (const part of value.split(/[,;\s]+/)) {
    const hex = part.replace(/:/g, "").toUpperCase();
    if (!/^[0-9A-F]{64}$/.test(hex)) continue;
    fingerprints.add(hex.match(/.{2}/g)!.join(":"));
  }
  return [...fingerprints];
}

/** The statement list; empty without a fingerprint, so nothing is claimed by mistake. */
export function buildAssetLinks(value: string | undefined | null) {
  const fingerprints = parseAppLinkFingerprints(value);
  if (fingerprints.length === 0) return [];
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE_NAME,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

/**
 * Where in the app a link that opened it leads: path with query and hash, or null when the
 * link isn't an https link to this site's app pages (e.g. the sign-in return
 * com.sweptmind.app://auth, which the login page handles itself).
 */
export function appLinkTarget(url: string, origin: string): string | null {
  let link: URL;
  let site: URL;
  try {
    link = new URL(url);
    site = new URL(origin);
  } catch {
    return null;
  }
  if (link.protocol !== "https:" || link.host !== site.host) return null;
  if (link.username || link.password) return null;
  const segment = link.pathname.split("/")[1] ?? "";
  if (!(APP_LINK_SEGMENTS as readonly string[]).includes(segment)) return null;
  return `${link.pathname}${link.search}${link.hash}`;
}

const LAUNCH_KEY = "sweptmind-app-link-launch";
const REPEAT_WINDOW_MS = 3000;

interface AppLinkNavigatorOptions {
  origin: string;
  navigate: (path: string) => void;
  /** sessionStorage — remembers the launch link across page reloads within one app run */
  storage?: Pick<Storage, "getItem" | "setItem">;
  now?: () => number;
}

/**
 * Handler for links that open the app. The link the app was launched with is reported
 * again on every page load (and once more as an event right after start), so it is followed
 * only once; a link tapped while the app runs always navigates.
 */
export function createAppLinkNavigator({
  origin,
  navigate,
  storage,
  now = Date.now,
}: AppLinkNavigatorOptions): (url: string, launch: boolean) => void {
  let last: { target: string; at: number } | null = null;

  return (url, launch) => {
    const target = appLinkTarget(url, origin);
    if (!target) return;

    if (launch) {
      try {
        if (storage?.getItem(LAUNCH_KEY) === url) return;
        storage?.setItem(LAUNCH_KEY, url);
      } catch {
        // Without storage the launch link is followed again after a reload
      }
    }
    if (last && last.target === target && now() - last.at < REPEAT_WINDOW_MS) return;
    last = { target, at: now() };
    navigate(target);
  };
}
