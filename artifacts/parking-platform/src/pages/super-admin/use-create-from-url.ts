import { useEffect, useRef } from "react";
import { useSearch } from "wouter";

/**
 * Opens a page's create form when the URL asks for it (`?create=1`), so menu entries such as "Create Partner" land
 * on the real form instead of a copy of it. Fires once per visit, after `ready` (e.g. once lookups have loaded).
 */
export function useCreateFromUrl(open: () => void, ready = true) {
  const search = useSearch();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || handled.current === search) return;
    handled.current = search;
    if (new URLSearchParams(search).get("create") === "1") open();
  }, [search, ready, open]);
}
