import { chmodSync } from "node:fs";
import Conf from "conf";

interface SmConfig {
  apiUrl: string;
  token: string;
  locale: string;
  defaultList: string;
}

const config = new Conf<SmConfig>({
  projectName: "sm",
  // The file holds the API token — readable by the owner only
  configFileMode: 0o600,
  defaults: {
    apiUrl: "https://sweptmind.com",
    token: "",
    locale: "cs",
    defaultList: "",
  },
});

// Files written by older versions keep their mode (typically 0644) — tighten them too
try {
  chmodSync(config.path, 0o600);
} catch {
  // No config file yet (it is created with the right mode), or not ours to change
}

export function getConfig<K extends keyof SmConfig>(key: K): SmConfig[K] {
  return config.get(key);
}

export function setConfig<K extends keyof SmConfig>(key: K, value: SmConfig[K]): void {
  config.set(key, value);
}

export function getAllConfig(): SmConfig {
  return config.store;
}

export function resetConfig(): void {
  config.clear();
}

/** The token saved by `sm login` (unlike getToken, never the one from SM_TOKEN). */
export function getStoredToken(): string {
  return getConfig("token");
}

export function getToken(): string {
  return process.env.SM_TOKEN || getConfig("token");
}

export function getApiUrl(): string {
  return getConfig("apiUrl");
}
