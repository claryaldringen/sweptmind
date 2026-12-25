import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Same graphql instance as Pothos uses – see session-scope.test.ts
const { graphql } = createRequire(import.meta.url)("graphql") as typeof import("graphql");

vi.mock("@/infrastructure/container", () => ({ services: {}, repos: {} }));
vi.mock("@/server/db", () => ({ db: {} }));

const { schema } = await import("../schema");

const passwordReset = {
  isAvailable: vi.fn(() => true),
  requestReset: vi.fn(async (_email: string, _locale: string) => {}),
  resetPassword: vi.fn(async (_token: string, _password: string) => true),
};

let ipCounter = 0;
/** A fresh address for every test, so the in-memory limits don't carry over */
const nextIp = () => `198.51.100.${++ipCounter}`;

/** Not signed in, no API token – the visitor who forgot the password */
function run(source: string, variables: Record<string, unknown>, clientIp = nextIp()) {
  return graphql({
    schema,
    source,
    variableValues: variables,
    contextValue: {
      services: { passwordReset },
      loaders: {},
      userId: null,
      viaApiToken: false,
      apiTokenId: null,
      clientIp,
    },
  });
}

const REQUEST = `mutation ($email: String!, $locale: String) { requestPasswordReset(email: $email, locale: $locale) }`;
const RESET = `mutation ($token: String!, $password: String!) { resetPassword(token: $token, password: $password) }`;

beforeEach(() => {
  vi.clearAllMocks();
  passwordReset.isAvailable.mockReturnValue(true);
  passwordReset.requestReset.mockResolvedValue(undefined);
  passwordReset.resetPassword.mockResolvedValue(true);
});

describe("requestPasswordReset", () => {
  it("jde zavolat bez přihlášení a předá e-mail a jazyk stránky", async () => {
    const result = await run(REQUEST, { email: " Jan@Example.com ", locale: "de" });

    expect(result).toEqual({ data: { requestPasswordReset: true } });
    expect(passwordReset.requestReset).toHaveBeenCalledWith("Jan@Example.com", "de");
  });

  it("neznámý jazyk nahradí výchozím", async () => {
    await run(REQUEST, { email: "jan@example.com", locale: "xx" });
    expect(passwordReset.requestReset).toHaveBeenCalledWith("jan@example.com", "cs");
  });

  it("odpoví stejně a hned, i když služba ještě pracuje nebo selže", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // Existing account: the service is still talking to the mail server
    passwordReset.requestReset.mockReturnValueOnce(new Promise(() => {}));
    const pending = await run(REQUEST, { email: "known@example.com" });
    // Unknown account: the service returns at once
    const unknown = await run(REQUEST, { email: "unknown@example.com" });
    // Mail server down
    passwordReset.requestReset.mockRejectedValueOnce(
      Object.assign(new Error("535 auth failed for mailer / https://x/reset-password?token=T"), {
        code: "EAUTH",
      }),
    );
    const failed = await run(REQUEST, { email: "failing@example.com" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(pending).toEqual({ data: { requestPasswordReset: true } });
    expect(unknown).toEqual(pending);
    expect(failed).toEqual(pending);
    // The failure is logged by its kind only – no address, link or server reply
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]).toEqual([
      "[password-reset] sending the e-mail failed (Error EAUTH)",
    ]);
    error.mockRestore();
  });

  it("bez nastavené pošty to řekne a službu nevolá", async () => {
    passwordReset.isAvailable.mockReturnValue(false);

    const result = await run(REQUEST, { email: "jan@example.com" });

    expect(result.errors![0].extensions.code).toBe("PASSWORD_RESET_UNAVAILABLE");
    expect(passwordReset.requestReset).not.toHaveBeenCalled();
  });

  it("odmítne něco, co není e-mail", async () => {
    const result = await run(REQUEST, { email: "not-an-email" });

    expect(result.errors![0].extensions.code).toBe("BAD_USER_INPUT");
    expect(passwordReset.requestReset).not.toHaveBeenCalled();
  });

  it("omezuje počet žádostí na jeden e-mail (bez ohledu na velikost písmen a adresu tazatele)", async () => {
    for (let i = 0; i < 3; i++) {
      const ok = await run(REQUEST, { email: "limited@example.com" });
      expect(ok.errors).toBeUndefined();
    }

    const blocked = await run(REQUEST, { email: " Limited@Example.COM" });

    expect(blocked.errors![0].extensions.code).toBe("RATE_LIMITED");
    expect(passwordReset.requestReset).toHaveBeenCalledTimes(3);
  });

  it("omezuje počet žádostí z jedné adresy", async () => {
    const ip = nextIp();
    for (let i = 0; i < 10; i++) {
      const ok = await run(REQUEST, { email: `person-${i}@example.com` }, ip);
      expect(ok.errors).toBeUndefined();
    }

    const blocked = await run(REQUEST, { email: "person-10@example.com" }, ip);

    expect(blocked.errors![0].extensions.code).toBe("RATE_LIMITED");
    expect(passwordReset.requestReset).toHaveBeenCalledTimes(10);
  });
});

describe("resetPassword", () => {
  it("jde zavolat bez přihlášení a nastaví heslo", async () => {
    const result = await run(RESET, { token: "tok", password: "new-password" });

    expect(result).toEqual({ data: { resetPassword: true } });
    expect(passwordReset.resetPassword).toHaveBeenCalledWith("tok", "new-password");
  });

  it("neplatný nebo použitý token vrátí chybu s kódem", async () => {
    passwordReset.resetPassword.mockResolvedValue(false);

    const result = await run(RESET, { token: "tok", password: "new-password" });

    expect(result.data).toEqual({ resetPassword: null });
    expect(result.errors![0].extensions.code).toBe("INVALID_RESET_TOKEN");
  });

  it.each([
    ["krátké", "1234567"],
    ["dlouhé", "x".repeat(129)],
  ])("%s heslo odmítne stejně jako registrace a token nespotřebuje", async (_name, password) => {
    const result = await run(RESET, { token: "tok", password });

    expect(result.errors![0].extensions.code).toBe("BAD_USER_INPUT");
    expect(passwordReset.resetPassword).not.toHaveBeenCalled();
  });

  it("omezuje počet pokusů z jedné adresy", async () => {
    const ip = nextIp();
    passwordReset.resetPassword.mockResolvedValue(false);
    for (let i = 0; i < 10; i++)
      await run(RESET, { token: `guess-${i}`, password: "password1" }, ip);

    const blocked = await run(RESET, { token: "guess-10", password: "password1" }, ip);

    expect(blocked.errors![0].extensions.code).toBe("RATE_LIMITED");
    expect(passwordReset.resetPassword).toHaveBeenCalledTimes(10);
  });
});
