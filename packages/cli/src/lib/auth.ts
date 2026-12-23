import http from "http";
import open from "open";
import { getApiUrl } from "./config.js";
import { CALLBACK_PATH, createState, readCallback } from "./oauth-callback.js";

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

function page(title: string, text: string): string {
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>SweptMind CLI</title></head><body><h1>${title}</h1><p>${text}</p></body></html>`;
}

/**
 * Signs in through the browser: listens on a loopback port, opens /cli/auth with that
 * address and a random state, and waits for the browser to come back with a token and
 * the same state (the user confirms the sign-in on the page first).
 */
export function startOAuthFlow(): Promise<string> {
  return new Promise((resolve, reject) => {
    const state = createState();
    let settled = false;

    const finish = (result: { token: string } | { error: Error }) => {
      if (settled) return;
      settled = true;
      // Without clearing the timer and open connections the process would hang until the timeout
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      if ("token" in result) resolve(result.token);
      else reject(result.error);
    };

    const timer = setTimeout(
      () => finish({ error: new Error("Login timed out") }),
      LOGIN_TIMEOUT_MS,
    );

    const server = http.createServer((req, res) => {
      const result = readCallback(req.url, state);
      const headers = {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "close",
      };

      switch (result.kind) {
        case "ignored":
          res.writeHead(404, headers);
          res.end();
          return;
        case "invalid":
          // Not from the sign-in we started — refuse and keep waiting for the real one
          res.writeHead(400, headers);
          res.end(page("Chyba přihlášení", "Neplatný požadavek. Spusť znovu „sm login“."));
          return;
        case "denied":
          res.writeHead(200, headers);
          res.end(page("Přihlášení zrušeno", "Můžeš zavřít toto okno."), () =>
            finish({ error: new Error("Přihlášení bylo v prohlížeči zrušeno") }),
          );
          return;
        case "token":
          res.writeHead(200, headers);
          res.end(page("Přihlášení úspěšné!", "Můžeš zavřít toto okno."), () =>
            finish({ token: result.token }),
          );
          return;
      }
    });

    server.on("error", (err) => finish({ error: err }));

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        finish({ error: new Error("Failed to start local server") });
        return;
      }
      const callbackUrl = `http://127.0.0.1:${addr.port}${CALLBACK_PATH}`;
      const authUrl = `${getApiUrl()}/cli/auth?${new URLSearchParams({ callback: callbackUrl, state })}`;
      console.log(`Pokud se prohlížeč neotevře, otevři tuto adresu:\n${authUrl}`);
      open(authUrl).catch(() => {
        // The address is printed above
      });
    });
  });
}
