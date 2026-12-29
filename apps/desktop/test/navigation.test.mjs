import assert from "node:assert/strict";
import test from "node:test";
import { allowsNavigation, isAppUrl } from "../dist/navigation.js";

const APP = "https://sweptmind.com/tasks";
const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth";

test("the app may go to itself and to the start of a flow", () => {
  assert.equal(allowsNavigation(APP, "https://sweptmind.com/settings"), true);
  assert.equal(allowsNavigation(APP, GOOGLE), true);
  assert.equal(allowsNavigation(APP, "https://checkout.stripe.com/c/pay/x"), true);
  assert.equal(allowsNavigation(APP, "https://accounts.google.cz/x"), true);
  assert.equal(allowsNavigation(APP, "https://accounts.google.co.uk/x"), true);
  assert.equal(allowsNavigation(APP, "https://accounts.google.com.au/x"), true);
});

test("the app may not go anywhere else", () => {
  assert.equal(allowsNavigation(APP, "https://example.com/"), false);
  assert.equal(allowsNavigation(APP, "https://accounts.google.com.evil.example/"), false);
  assert.equal(allowsNavigation(APP, "https://accounts.google.evil.example/"), false);
  assert.equal(allowsNavigation(APP, "https://sweptmind.com.evil.example/"), false);
  assert.equal(allowsNavigation(APP, "file:///etc/passwd"), false);
  assert.equal(allowsNavigation("", "https://example.com/"), false);
});

test("a flow may continue over https and come back", () => {
  assert.equal(allowsNavigation(GOOGLE, "https://gds.google.com/web/chip"), true);
  assert.equal(allowsNavigation(GOOGLE, "https://sso.example.org/login"), true);
  assert.equal(
    allowsNavigation("https://sso.example.org/login", "https://sso.example.org/2fa"),
    true,
  );
  assert.equal(allowsNavigation("https://sso.example.org/2fa", GOOGLE), true);
  assert.equal(allowsNavigation(GOOGLE, "https://sweptmind.com/api/auth/callback/google"), true);
});

test("a flow never leaves https", () => {
  assert.equal(allowsNavigation(GOOGLE, "http://example.com/"), false);
  assert.equal(allowsNavigation(GOOGLE, "file:///etc/passwd"), false);
  assert.equal(allowsNavigation(GOOGLE, "javascript:alert(1)"), false);
});

test("isAppUrl compares the origin", () => {
  assert.equal(isAppUrl("https://sweptmind.com/x"), true);
  assert.equal(isAppUrl("http://sweptmind.com/x"), false);
  assert.equal(isAppUrl("not a url"), false);
});
