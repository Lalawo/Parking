/**
 * Wraps window.fetch so that every request to this application's own `/api`
 * endpoints carries the signed-in user's bearer token, unless the caller has
 * already set an Authorization header. Requests to other origins are untouched.
 */
/** Fired after any successful write (POST/PUT/PATCH/DELETE) to this app's /api. */
export const API_WRITE_EVENT = "parkos:api-write";

// POST endpoints that only compute or preview something and change no data.
const READ_ONLY_POST = /\/(quote|[a-z-]*preview|check-connection|poll|heartbeat)$/;

export function installAuthenticatedFetch(apiBaseUrl: string, getToken: () => string | null) {
  if (typeof window === "undefined") return;
  const marker = "__parkosAuthenticatedFetch";
  const w = window as unknown as Record<string, unknown>;
  if (w[marker]) return;
  w[marker] = true;

  const originalFetch = window.fetch.bind(window);
  const apiOrigin = (() => {
    try { return new URL(apiBaseUrl || window.location.origin, window.location.origin).origin; } catch { return window.location.origin; }
  })();

  const isApiRequest = (url: URL) =>
    (url.origin === window.location.origin || url.origin === apiOrigin) && url.pathname.startsWith("/api/");

  const notifyWrite = (method: string, url: URL, response: Response) => {
    if (!response.ok || method === "GET" || method === "HEAD" || method === "OPTIONS") return;
    if (url.pathname.startsWith("/api/auth/") || READ_ONLY_POST.test(url.pathname)) return;
    window.dispatchEvent(new CustomEvent(API_WRITE_EVENT, { detail: { path: url.pathname } }));
  };

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let method = "GET";
    let url: URL | null = null;
    try {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      url = new URL(rawUrl, window.location.origin);
      method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    } catch {
      url = null;
    }
    const watched = url && isApiRequest(url) ? url : null;
    const result = send(input, init);
    if (watched) void result.then((response) => notifyWrite(method, watched, response), () => {});
    return result;
  };

  const send = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, window.location.origin);
      const token = getToken();
      if (token && isApiRequest(url)) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        if (!headers.has("Authorization")) {
          headers.set("Authorization", `Bearer ${token}`);
          if (input instanceof Request && !init) return originalFetch(new Request(input, { headers }));
          return originalFetch(input, { ...init, headers });
        }
      }
    } catch {
      // Fall through to the untouched request.
    }
    return originalFetch(input, init);
  };
}
