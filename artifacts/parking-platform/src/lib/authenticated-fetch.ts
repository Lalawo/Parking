/**
 * Wraps window.fetch so that every request to this application's own `/api`
 * endpoints carries the signed-in user's bearer token, unless the caller has
 * already set an Authorization header. Requests to other origins are untouched.
 */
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

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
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
