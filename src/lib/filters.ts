// The filters of a list by facets (system, group, state…): what is chosen
// of each, kept in the address so that a link and a choice made on the page
// are the same thing, and how many items each choice would leave.

// The values chosen of each facet, by its key; a facet with none filters nothing.
export type Selection = Record<string, string[]>;

// A facet of the items of a list: the values an item has for it (a host has
// several groups, one system). An item is kept when it has any value chosen.
export interface Facet<T> {
    key: string;
    values: (item: T) => string[];
}

// The longest value kept from the address, and how many of one facet.
const LONGEST = 256;
const MOST = 50;

// The selection of these facets in the options of the address: a value, or
// several (the key repeated), each a string.
export function readSelection(options: Record<string, unknown>, keys: string[]): Selection {
    const selection: Selection = {};
    for (const key of keys) {
        const raw = options[key];
        const values = (Array.isArray(raw) ? raw : [raw])
            .filter((value): value is string => typeof value === "string" && value !== "" && value.length <= LONGEST);
        if (values.length > 0) selection[key] = [...new Set(values)].slice(0, MOST);
    }
    return selection;
}

// The options of the address for a selection, the facets with nothing chosen left out.
export function selectionOptions(selection: Selection): Record<string, string | string[]> {
    const options: Record<string, string | string[]> = {};
    for (const [key, values] of Object.entries(selection)) {
        if (values.length === 1) options[key] = values[0];
        else if (values.length > 1) options[key] = values;
    }
    return options;
}

// The selection with one value of a facet chosen or not.
export function toggled(selection: Selection, key: string, value: string, chosen: boolean): Selection {
    const values = (selection[key] ?? []).filter(one => one !== value);
    return { ...selection, [key]: chosen ? [...values, value] : values };
}

// Whether an item has a value chosen of every facet with a choice, apart
// from one (whose own counts are taken with the others applied).
export function passes<T>(item: T, facets: Facet<T>[], selection: Selection, apart?: string): boolean {
    return facets.every(facet => {
        const chosen = selection[facet.key];
        if (facet.key === apart || !chosen || chosen.length === 0) return true;
        return facet.values(item).some(value => chosen.includes(value));
    });
}

// How many items have each value of a facet, among those the other facets
// keep: what choosing it would add.
export function facetCounts<T>(items: T[], facets: Facet<T>[], selection: Selection, key: string): Map<string, number> {
    const facet = facets.find(one => one.key === key);
    const counts = new Map<string, number>();
    if (!facet) return counts;
    for (const item of items) {
        if (!passes(item, facets, selection, key)) continue;
        for (const value of new Set(facet.values(item))) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return counts;
}

// The values found of a facet, the most common first then by name: the
// choices of a facet whose values are not known ahead (systems, groups).
export function foundValues<T>(items: T[], facet: Facet<T>): string[] {
    const counts = new Map<string, number>();
    for (const item of items)
        for (const value of new Set(facet.values(item))) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value]) => value);
}

export function anyChosen(selection: Selection): boolean {
    return Object.values(selection).some(values => values.length > 0);
}
