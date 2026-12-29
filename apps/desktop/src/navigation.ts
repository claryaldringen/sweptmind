export const APP_URL = "https://sweptmind.com";
const APP_ORIGIN = new URL(APP_URL).origin;

/**
 * Where the app itself sends the main window: Google sign-in and Calendar consent, Stripe
 * checkout / customer portal. They get no permissions and no IPC.
 */
const FLOW_HOSTS: RegExp[] = [
  // google.com, google.cz, google.co.uk, google.com.au – and nothing longer
  /^accounts\.google\.(com|[a-z]{2}|com?\.[a-z]{2})$/,
  /^accounts\.youtube\.com$/, // Google sets its cookies through it while signing in
  /^(checkout|billing)\.stripe\.com$/,
];

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export const isAppUrl = (url: string): boolean => parse(url)?.origin === APP_ORIGIN;

function isFlowUrl(url: string): boolean {
  const parsed = parse(url);
  return parsed?.protocol === "https:" && FLOW_HOSTS.some((host) => host.test(parsed.hostname));
}

/**
 * May the main window, now showing `currentUrl`, go to `targetUrl`?
 *
 * From the app: only to the app and to the start of a flow — a link in a note or a
 * compromised redirect opens in the browser instead. Once inside a flow the window may follow
 * it over https wherever it leads (Google's other hosts, a company's single sign-on, a bank's
 * 3-D Secure page): a flow moved to the system browser midway comes back there without the
 * cookies it started with and fails. Those pages get no permissions and no IPC either way.
 */
export function allowsNavigation(currentUrl: string, targetUrl: string): boolean {
  if (isAppUrl(targetUrl) || isFlowUrl(targetUrl)) return true;
  if (!currentUrl || isAppUrl(currentUrl)) return false;
  return parse(currentUrl)?.protocol === "https:" && parse(targetUrl)?.protocol === "https:";
}
