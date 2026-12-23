import { Command } from "commander";
import { getApiUrl, getStoredToken, setConfig } from "../lib/config.js";
import { startOAuthFlow } from "../lib/auth.js";
import { gql } from "../lib/client.js";
import { success, error, json, shouldOutputJSON, type OutputOptions } from "../lib/output.js";

/**
 * Asks the server to revoke the token it is called with. Returns false when the server
 * could not be reached or refused; an already invalid token counts as revoked.
 */
async function revokeStoredToken(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${getApiUrl()}/api/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ query: "mutation { revokeCurrentApiToken }" }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as {
      data?: { revokeCurrentApiToken?: boolean } | null;
      errors?: { extensions?: { code?: string } }[];
    };
    if (body.data?.revokeCurrentApiToken === true) return true;
    // The server no longer knows the token — nothing left to revoke
    return body.errors?.some((e) => e.extensions?.code === "UNAUTHENTICATED") ?? false;
  } catch {
    return false;
  }
}

export function registerAuthCommands(program: Command): void {
  program
    .command("login")
    .description("Přihlásit se do SweptMind")
    .option("--token <token>", "Použít API token místo OAuth")
    .action(async (opts: { token?: string }) => {
      if (opts.token) {
        setConfig("token", opts.token);
        success("Token uložen.");
        return;
      }

      try {
        console.log("Otevírám prohlížeč pro přihlášení...");
        const token = await startOAuthFlow();
        setConfig("token", token);
        success("Přihlášení úspěšné!");
      } catch (err) {
        error(`Přihlášení selhalo: ${err instanceof Error ? err.message : "Unknown error"}`);
        process.exit(1);
      }
    });

  program
    .command("logout")
    .description("Odhlásit se")
    .action(async () => {
      const token = getStoredToken();
      if (!token) {
        success("Odhlášen.");
        return;
      }

      // Revoke the token on the server first, so a copy of it is worthless afterwards
      const revoked = await revokeStoredToken(token);
      setConfig("token", "");
      if (revoked) {
        success("Odhlášen.");
      } else {
        success("Odhlášen z tohoto počítače.");
        error(
          "Token se nepodařilo odvolat na serveru – odvolej ho v Nastavení → API tokeny na webu.",
        );
      }
    });

  program
    .command("whoami")
    .description("Zobrazit přihlášeného uživatele")
    .option("--json", "JSON výstup")
    .action(async (opts: OutputOptions) => {
      const data = await gql<{
        me: {
          id: string;
          name: string;
          email: string;
          isPremium: boolean;
        };
      }>(`query { me { id name email isPremium } }`);

      if (shouldOutputJSON(opts)) {
        json(data.me);
        return;
      }

      console.log(`${data.me.name ?? data.me.email} (${data.me.email})`);
      if (data.me.isPremium) console.log("⭐ Premium");
    });
}
