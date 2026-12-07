import type { PortalNavGroup, PortalNavItem, PortalRoutePath } from "./portal-routes";

/** Identity of a menu entry: several entries may open the same page on different tabs. */
export const menuItemKey = (item: Pick<PortalNavItem, "name" | "path" | "query">) => `${item.path ?? ""}?${item.query ?? ""}#${item.name}`;

/** A menu path also stands for pages that are only reachable from it. */
export function pathMatchesMenu(location: string, path: string | null | undefined) {
  return Boolean(path && (location === path || (path === "/lot/customers" && ["/lot/vehicles", "/lot/vehicle-history"].includes(location))));
}

export type ActiveMenuEntry = {
  groupLabel: string;
  item: PortalNavItem;
  /** False when the page is only linked to the entry through `also` (e.g. Card 360 under Card List). */
  direct: boolean;
};

/**
 * The menu entry that the current URL belongs to. Several entries may open the same page on different tabs
 * (?tab=…): the entry whose query matches the URL most specifically wins, and an entry without a query stands for
 * every tab of its page. `isDefault` lets an entry also stand for the bare page, `alsoQuery` adds other tabs it
 * covers, and `also` lists pages opened from the entry, which rank below any direct match.
 */
export function findActiveMenuEntry(groups: PortalNavGroup[], location: string, search: string): ActiveMenuEntry | null {
  const current = new URLSearchParams(search);
  let best: (ActiveMenuEntry & { score: number }) | null = null;
  for (const group of groups) {
    for (const item of group.items) {
      if (!item.path) continue;
      if (pathMatchesMenu(location, item.path)) {
        const base = item.path === location ? 1 : 0;
        [item.query ?? "", ...(item.alsoQuery ?? [])].forEach((query, index) => {
          const params = [...new URLSearchParams(query)];
          const matches = params.every(([name, value]) => (current.get(name) ?? (item.isDefault && index === 0 ? value : null)) === value);
          const score = base + 2 * params.length + (index === 0 ? 0.5 : 0);
          if (matches && (!best || score > best.score)) best = { groupLabel: group.label, item, direct: true, score };
        });
      } else if (item.also?.some((path: PortalRoutePath) => path === location) && (!best || -1 > best.score)) {
        best = { groupLabel: group.label, item, direct: false, score: -1 };
      }
    }
  }
  if (!best) return null;
  const { score: _score, ...entry } = best as ActiveMenuEntry & { score: number };
  return entry;
}
