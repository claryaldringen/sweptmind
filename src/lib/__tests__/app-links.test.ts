import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_LINK_SEGMENTS,
  appLinkTarget,
  buildAssetLinks,
  createAppLinkNavigator,
  parseAppLinkFingerprints,
} from "../app-links";
import { GET } from "../../app/.well-known/assetlinks.json/route";

const root = path.resolve(__dirname, "../../..");
const ORIGIN = "https://sweptmind.com";
const HEX_A = "ab".repeat(32);
const COLON_A = Array(32).fill("AB").join(":");
const COLON_B = Array(32).fill("0C").join(":");

describe("parseAppLinkFingerprints", () => {
  it("is empty without a value", () => {
    expect(parseAppLinkFingerprints(undefined)).toEqual([]);
    expect(parseAppLinkFingerprints("")).toEqual([]);
    expect(parseAppLinkFingerprints(" , ")).toEqual([]);
  });

  it("reads comma separated fingerprints in colon or plain hex form", () => {
    expect(parseAppLinkFingerprints(`${HEX_A}, ${COLON_B.toLowerCase()}`)).toEqual([
      COLON_A,
      COLON_B,
    ]);
  });

  it("drops duplicates and values that aren't a SHA-256 fingerprint", () => {
    const sha1 = Array(20).fill("AB").join(":");
    expect(parseAppLinkFingerprints(`${COLON_A},${HEX_A},${sha1},nonsense,${COLON_A}:FF`)).toEqual([
      COLON_A,
    ]);
  });
});

describe("buildAssetLinks", () => {
  it("claims nothing without a fingerprint", () => {
    expect(buildAssetLinks(undefined)).toEqual([]);
    expect(buildAssetLinks("not-a-fingerprint")).toEqual([]);
  });

  it("delegates all URLs to the Android app signed with the given keys", () => {
    expect(buildAssetLinks(`${COLON_A},${COLON_B}`)).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.sweptmind.app",
          sha256_cert_fingerprints: [COLON_A, COLON_B],
        },
      },
    ]);
  });
});

describe("GET /.well-known/assetlinks.json", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("serves an empty JSON list when no fingerprint is configured", async () => {
    vi.stubEnv("ANDROID_APP_LINKS_SHA256", "");
    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual([]);
  });

  it("serves the statement for the configured fingerprints", async () => {
    vi.stubEnv("ANDROID_APP_LINKS_SHA256", COLON_A);
    const body = await GET().json();

    expect(body).toHaveLength(1);
    expect(body[0].target.package_name).toBe("com.sweptmind.app");
    expect(body[0].target.sha256_cert_fingerprints).toEqual([COLON_A]);
  });
});

describe("appLinkTarget", () => {
  it("keeps path, query and hash of links into the app", () => {
    expect(appLinkTarget("https://sweptmind.com/planned", ORIGIN)).toBe("/planned");
    expect(appLinkTarget("https://sweptmind.com/lists/abc?task=42#x", ORIGIN)).toBe(
      "/lists/abc?task=42#x",
    );
    expect(appLinkTarget("https://sweptmind.com/invite/token123", ORIGIN)).toBe("/invite/token123");
  });

  it("ignores pages that stay in the browser", () => {
    for (const pathname of [
      "/",
      "/login",
      "/register",
      "/reset-password?token=x",
      "/api/graphql",
      "/native-login?challenge=x",
      "/cli",
      "/privacy",
      "/delete-account",
      "/gtd",
      "/listsfoo",
      "/.well-known/assetlinks.json",
    ]) {
      expect(appLinkTarget(`https://sweptmind.com${pathname}`, ORIGIN)).toBeNull();
    }
  });

  it("ignores other sites, other schemes and malformed links", () => {
    expect(appLinkTarget("https://evil.example/planned", ORIGIN)).toBeNull();
    expect(appLinkTarget("https://sweptmind.com.evil.example/planned", ORIGIN)).toBeNull();
    expect(appLinkTarget("https://sweptmind.com@evil.example/planned", ORIGIN)).toBeNull();
    expect(appLinkTarget("https://user@sweptmind.com/planned", ORIGIN)).toBeNull();
    expect(appLinkTarget("http://sweptmind.com/planned", ORIGIN)).toBeNull();
    expect(appLinkTarget("com.sweptmind.app://auth?code=abc", ORIGIN)).toBeNull();
    expect(appLinkTarget("com.sweptmind.app://planned/x", ORIGIN)).toBeNull();
    expect(appLinkTarget("javascript:alert(1)", ORIGIN)).toBeNull();
    expect(appLinkTarget("not a url", ORIGIN)).toBeNull();
  });
});

describe("createAppLinkNavigator", () => {
  function setup() {
    const navigate = vi.fn();
    const stored = new Map<string, string>();
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    };
    const clock = { now: 1_000_000 };
    const create = () =>
      createAppLinkNavigator({ origin: ORIGIN, navigate, storage, now: () => clock.now });
    return { navigate, clock, create };
  }

  it("follows the launch link once, even when it is reported again after a reload", () => {
    const { navigate, clock, create } = setup();
    const url = "https://sweptmind.com/lists/abc?task=1";

    const handle = create();
    handle(url, true);
    // Capacitor repeats the launch link as an event right after start
    handle(url, false);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/lists/abc?task=1");

    // Full page reload later: a new subscription reports the same launch link
    clock.now += 60_000;
    create()(url, true);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("navigates for every link tapped while the app runs", () => {
    const { navigate, clock, create } = setup();
    const handle = create();

    handle("https://sweptmind.com/planned", false);
    clock.now += 10_000;
    handle("https://sweptmind.com/tasks", false);
    clock.now += 10_000;
    handle("https://sweptmind.com/planned", false);

    expect(navigate.mock.calls.map((call) => call[0])).toEqual(["/planned", "/tasks", "/planned"]);
  });

  it("leaves the sign-in return and foreign links alone", () => {
    const { navigate, create } = setup();
    const handle = create();

    handle("com.sweptmind.app://auth?code=abc", true);
    handle("https://sweptmind.com/login", false);
    handle("https://evil.example/planned", false);

    expect(navigate).not.toHaveBeenCalled();
  });

  it("works without storage", () => {
    const navigate = vi.fn();
    const handle = createAppLinkNavigator({ origin: ORIGIN, navigate });
    handle("https://sweptmind.com/planned", true);
    expect(navigate).toHaveBeenCalledWith("/planned");
  });
});

describe("App Links configuration", () => {
  it("covers the signed-in part of the app and invitations", () => {
    const appRoutes = readdirSync(path.join(root, "src/app/(app)"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect([...APP_LINK_SEGMENTS].sort()).toEqual([...appRoutes, "invite"].sort());
  });

  it("matches the intent filter of the Android app", () => {
    const manifest = readFileSync(
      path.join(root, "apps/mobile/android/app/src/main/AndroidManifest.xml"),
      "utf8",
    );
    const filter = manifest.match(
      /<intent-filter android:autoVerify="true">[\s\S]*?<\/intent-filter>/,
    );
    expect(filter).not.toBeNull();
    const block = filter![0];

    expect(block).toContain('android:scheme="https"');
    expect([...block.matchAll(/android:host="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "sweptmind.com",
    ]);
    const exact = [...block.matchAll(/android:path="\/([^"]+)"/g)].map((m) => m[1]).sort();
    const prefixes = [...block.matchAll(/android:pathPrefix="\/([^"]+)\/"/g)]
      .map((m) => m[1])
      .sort();
    expect(exact).toEqual([...APP_LINK_SEGMENTS].sort());
    expect(prefixes).toEqual([...APP_LINK_SEGMENTS].sort());
    // No catch-all pattern that would pull the whole site into the app
    expect(block).not.toMatch(/android:pathPattern|android:pathPrefix="\/"/);
  });
});
