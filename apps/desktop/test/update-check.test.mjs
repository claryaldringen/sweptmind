// Run with `yarn test` (compiles first): plain Node test runner against dist/, no Electron
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  parseVersion,
  compareVersions,
  pickUpdate,
  parseState,
  isCheckDue,
  isSnoozed,
  snooze,
  stringsFor,
  fill,
  CHECK_INTERVAL_MS,
  SNOOZE_MS,
} = require("../dist/update-check.js");

const cmp = (a, b) => compareVersions(parseVersion(a), parseVersion(b));
const release = (tag, extra = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  assets: [{ name: "SweptMind.dmg", browser_download_url: "https://evil.example/x.dmg" }],
  ...extra,
});

test("parseVersion accepts semver and rejects the rest", () => {
  assert.deepEqual(parseVersion("1.2.3"), { major: 1, minor: 2, patch: 3, prerelease: [] });
  assert.deepEqual(parseVersion("v1.2.3-beta.1+build5").prerelease, ["beta", "1"]);
  for (const bad of ["", "1.2", "1.2.3.4", "01.2.3", "1.2.x", "latest", "1.2.3-", "-1.2.3"]) {
    assert.equal(parseVersion(bad), null, bad);
  }
});

test("compareVersions compares numbers, not strings", () => {
  assert.equal(cmp("1.10.0", "1.9.9"), 1);
  assert.equal(cmp("1.2.10", "1.2.9"), 1);
  assert.equal(cmp("2.0.0", "10.0.0"), -1);
  assert.equal(cmp("1.2.3", "1.2.3"), 0);
  assert.equal(cmp("1.2.3+a", "1.2.3+b"), 0);
});

test("compareVersions orders prereleases below the release", () => {
  assert.equal(cmp("1.2.0-beta.1", "1.2.0"), -1);
  assert.equal(cmp("1.2.0", "1.2.0-rc.1"), 1);
  assert.equal(cmp("1.2.0-beta.2", "1.2.0-beta.10"), -1);
  assert.equal(cmp("1.2.0-alpha", "1.2.0-alpha.1"), -1);
  assert.equal(cmp("1.2.0-1", "1.2.0-alpha"), -1);
  assert.equal(cmp("1.2.0-alpha", "1.2.0-beta"), -1);
});

test("pickUpdate takes the newest desktop release, whatever the order", () => {
  const releases = [
    release("android-v9.0.0"),
    release("desktop-v1.2.0"),
    release("cli-v5.0.0"),
    release("desktop-v1.10.0"),
    release("desktop-v1.9.0"),
  ];
  assert.deepEqual(pickUpdate(releases, "1.1.0"), {
    version: "1.10.0",
    url: "https://github.com/claryaldringen/sweptmind/releases/download/desktop-v1.10.0/SweptMind.dmg",
  });
});

test("pickUpdate says nothing when the app is current or ahead", () => {
  assert.equal(pickUpdate([release("desktop-v1.1.0")], "1.1.0"), null);
  assert.equal(pickUpdate([release("desktop-v1.0.0")], "1.1.0"), null);
  assert.equal(pickUpdate([], "1.1.0"), null);
});

test("pickUpdate skips drafts, prereleases and malformed tags", () => {
  const releases = [
    release("desktop-v3.0.0", { draft: true }),
    release("desktop-v2.5.0", { prerelease: true }),
    release("desktop-v2.4.0-beta.1"),
    release("desktop-v2.x"),
    release("desktop-v2.3.0/../../evil"),
    release("v2.2.0"),
    release("desktop-v1.2.0"),
  ];
  assert.equal(pickUpdate(releases, "1.1.0").version, "1.2.0");
});

test("pickUpdate links to the release page when the dmg is missing", () => {
  assert.equal(
    pickUpdate([release("desktop-v1.2.0", { assets: [] })], "1.1.0").url,
    "https://github.com/claryaldringen/sweptmind/releases/tag/desktop-v1.2.0",
  );
});

test("pickUpdate survives garbage", () => {
  for (const garbage of [null, undefined, "x", 5, {}, { message: "rate limit" }, [null, 1, "a", {}, []]]) {
    assert.equal(pickUpdate(garbage, "1.1.0"), null);
  }
  assert.equal(pickUpdate([release("desktop-v9.9.9")], "not-a-version"), null);
});

test("parseState keeps only well-formed fields", () => {
  assert.deepEqual(parseState("not json"), {});
  assert.deepEqual(parseState("null"), {});
  assert.deepEqual(parseState('{"lastCheckedAt":"x","snoozedVersion":"1.2.0"}'), {});
  assert.deepEqual(parseState('{"lastCheckedAt":5,"snoozedVersion":"1.2.0","snoozedUntil":9,"x":1}'), {
    lastCheckedAt: 5,
    snoozedVersion: "1.2.0",
    snoozedUntil: 9,
  });
});

test("isCheckDue: once a day", () => {
  const now = 1_800_000_000_000;
  assert.equal(isCheckDue({}, now), true);
  assert.equal(isCheckDue({ lastCheckedAt: now - CHECK_INTERVAL_MS + 1 }, now), false);
  assert.equal(isCheckDue({ lastCheckedAt: now - CHECK_INTERVAL_MS }, now), true);
  assert.equal(isCheckDue({ lastCheckedAt: now + 1000 }, now), true);
});

test("snooze hides only that version and only for a while", () => {
  const now = 1_800_000_000_000;
  const state = snooze({ lastCheckedAt: 1 }, "1.2.0", now);
  assert.equal(state.lastCheckedAt, 1);
  assert.equal(isSnoozed(state, "1.2.0", now + 1000), true);
  assert.equal(isSnoozed(state, "1.3.0", now + 1000), false);
  assert.equal(isSnoozed(state, "1.2.0", now + SNOOZE_MS), false);
  assert.equal(isSnoozed(state, "1.2.0", now - 10 * SNOOZE_MS), false);
  assert.equal(isSnoozed({}, "1.2.0", now), false);
});

test("strings: Czech for cs locales, English otherwise, same keys", () => {
  assert.equal(stringsFor("cs").later, "Později");
  assert.equal(stringsFor("cs-CZ").later, "Později");
  assert.equal(stringsFor("en-US").later, "Later");
  assert.equal(stringsFor("de").later, "Later");
  assert.equal(stringsFor("").later, "Later");
  assert.deepEqual(Object.keys(stringsFor("cs")), Object.keys(stringsFor("en")));
  assert.equal(fill("{latest} > {current} {x}", { latest: "2", current: "1" }), "2 > 1 {x}");
});
