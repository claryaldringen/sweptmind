import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");

describe("proxy matcher", () => {
  it("covers every route of the signed-in part of the app", () => {
    const routes = readdirSync(path.join(root, "src/app/(app)"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(routes.length).toBeGreaterThan(0);

    const source = readFileSync(path.join(root, "src/proxy.ts"), "utf8");
    const matcher = [...source.matchAll(/"\/([a-z0-9-]+)\/:path\*"/g)].map((m) => m[1]).sort();

    expect(matcher).toEqual(routes);
  });
});
