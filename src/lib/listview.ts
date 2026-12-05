// What the long lists of the interface share: filters kept in the browser,
// items in groups that open and close, drawn a page at a time.

export interface Group<T> {
    // What the items have in common: an id, a category, a state; "" when not grouped.
    key: string;
    // The name to show for it, when the key is an id.
    name: string;
    items: T[];
}

// The items in groups, in the order the groups are first met.
export function groupItems<T>(items: T[], keyOf: (item: T) => string, nameOf: (item: T) => string = () => ""): Group<T>[] {
    const groups = new Map<string, Group<T>>();
    for (const item of items) {
        const key = keyOf(item);
        const group = groups.get(key) ?? { key, name: nameOf(item), items: [] };
        group.items.push(item);
        groups.set(key, group);
    }
    return [...groups.values()];
}

export function byGroupName<T>(groups: Group<T>[]): Group<T>[] {
    return [...groups].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

// Groups whose keys are listed in `order` in that order, any other after them.
export function byGroupOrder<T>(groups: Group<T>[], order: readonly string[]): Group<T>[] {
    const rank = (key: string) => order.includes(key) ? order.indexOf(key) : order.length;
    return [...groups].sort((a, b) => rank(a.key) - rank(b.key));
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
    return allowed.includes(value as T) ? value as T : fallback;
}

export function readText(value: unknown, max = 200): string {
    return typeof value === "string" ? value.slice(0, max) : "";
}

// The stored object, or {} for anything else.
export function readObject(text: string | null): Record<string, unknown> {
    try {
        const parsed: unknown = text ? JSON.parse(text) : {};
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
        // nothing usable
    }
    return {};
}

// At most this many groups remembered, the latest kept.
const OPEN_KEPT = 200;

// Groups opened or closed by hand, by "groupBy:key".
export function readOpen(value: unknown): Record<string, boolean> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const entries = Object.entries(value).filter(([key, open]) => key.length <= 300 && typeof open === "boolean");
    return Object.fromEntries(entries.slice(-OPEN_KEPT));
}

// Whether a group is open: as the user left it, or else `fallback`.
export function isOpen(open: Record<string, boolean>, groupBy: string, key: string, fallback: boolean): boolean {
    return open[`${groupBy}:${key}`] ?? fallback;
}

// The inventory a row speaks of and launches on: that of the group it is under,
// when grouped by it, else the one the list is filtered on, if any.
export function rowInventory(view: { groupBy: string; inventory: string }, group: string): string | undefined {
    return view.groupBy === "inventory" ? group : view.inventory || undefined;
}

// The groups opened, or closed, by hand.
export function withOpen(open: Record<string, boolean>, groupBy: string, keys: string[], value: boolean): Record<string, boolean> {
    return { ...open, ...Object.fromEntries(keys.map(key => [`${groupBy}:${key}`, value])) };
}

// How many rows a page of a long list draws, as one may choose.
export const PER_PAGE = [50, 100, 200, 500];

export function readPerPage(text: string | null, fallback = 100): number {
    const value = Number(text);
    return PER_PAGE.includes(value) ? value : fallback;
}

// The items of page PAGE (from 1), and that page: the last when PAGE is
// beyond it, as when a list shrank or a filter narrowed it.
export function pageOf<T>(items: T[], page: number, perPage: number): { items: T[]; page: number } {
    const last = Math.max(1, Math.ceil(items.length / perPage));
    const shown = Math.min(Math.max(1, Math.floor(page)), last);
    return { items: items.slice((shown - 1) * perPage, shown * perPage), page: shown };
}

// A group as a page draws it: the items of it on that page, and the whole
// group, for its count, its toggle and selecting it.
export interface PagedGroup<T> extends Group<T> {
    whole: Group<T>;
}

// The groups of page PAGE, paged by the rows they draw: an item of an open
// group is a row, a closed group one (its head). A group split between two
// pages leads both; a closed one has no items on its page.
export function pageGroups<T>(groups: Group<T>[], isOpen: (group: Group<T>) => boolean, page: number, perPage: number):
    { groups: PagedGroup<T>[]; page: number; rows: number } {
    const rows = groups.flatMap(group => isOpen(group)
        ? group.items.map(item => ({ group, item: [item] }))
        : [{ group, item: [] as T[] }]);
    const paged = pageOf(rows, page, perPage);
    const found: PagedGroup<T>[] = [];
    for (const row of paged.items) {
        const last = found[found.length - 1];
        if (last && last.whole === row.group) last.items.push(...row.item);
        else found.push({ key: row.group.key, name: row.group.name, items: [...row.item], whole: row.group });
    }
    return { groups: found, page: paged.page, rows: rows.length };
}
