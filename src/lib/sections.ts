// The sections of the page, in groups: a tab for each group, and under it a
// row of tabs for its sections. The URL names the section alone (#/runs),
// so links and bookmarks do not depend on how sections are grouped. A group
// of one section is keyed by it: its tab then names the section's panel.
export const GROUPS: { key: string; sections: string[] }[] = [
    { key: "overview", sections: ["overview"] },
    { key: "nodes", sections: ["checks", "assets", "hosts", "hostkeys", "network"] },
    { key: "automation", sections: ["templates", "workflows", "schedules", "runs"] },
    { key: "resources", sections: ["projects", "inventories", "store", "documents", "variables", "credentials"] },
    { key: "administration", sections: ["system", "notifications", "audit"] },
    { key: "chat", sections: ["chat"] },
];

export const SECTIONS = GROUPS.flatMap(group => group.sections);

// The groups with at least one section the user may see, each with only
// those sections.
export function visibleGroups(visible: (section: string) => boolean): { key: string; sections: string[] }[] {
    return GROUPS
        .map(group => ({ key: group.key, sections: group.sections.filter(visible) }))
        .filter(group => group.sections.length > 0);
}

export function groupOf(groups: { key: string; sections: string[] }[], section: string): { key: string; sections: string[] } {
    return groups.find(group => group.sections.includes(section)) ?? groups[0];
}

type Options = Record<string, string | string[]>;

// Past this, the page opened from is carried without its options.
const LONGEST_ORIGIN = 2000;

// A page as `from` carries it: its path and its options, as in the address
// (assets?inventory=i1&page=2), so that Back finds it as it was left.
export function joinOrigin(path: string[], options: Options): string {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(options)) {
        for (const one of Array.isArray(value) ? value : [value]) {
            if (typeof one === "string") query.append(key, one);
        }
    }
    const text = query.toString();
    return path.join("/") + (text ? `?${text}` : "");
}

export function splitOrigin(text: string): { path: string[]; options: Options } {
    const at = text.indexOf("?");
    const path = (at < 0 ? text : text.slice(0, at)).split("/").filter(part => part !== "");
    const options: Options = {};
    for (const [key, value] of new URLSearchParams(at < 0 ? "" : text.slice(at + 1))) {
        const had = options[key];
        options[key] = had === undefined ? value : [...(Array.isArray(had) ? had : [had]), value];
    }
    return { path, options };
}

// The page at PATH with OPTIONS as a detail page opened from it carries it.
// Its own `from` is kept, so that Back from there goes back twice, but not
// the one under that: the address does not grow with each page opened.
function originOf(path: string[], options: Options): string {
    const { from, ...kept } = options;
    let whole = joinOrigin(path, kept);
    if (typeof from === "string") {
        const before = splitOrigin(from);
        const { from: _deeper, ...rest } = before.options;
        whole = joinOrigin(path, { ...kept, from: joinOrigin(before.path, rest) });
    }
    if (whole.length <= LONGEST_ORIGIN) return whole;
    const shorter = joinOrigin(path, kept);
    return shorter.length <= LONGEST_ORIGIN ? shorter : path.join("/");
}

// A run's or a host's page carries the page it was opened from, with its
// filters and page (#/hosts/ID?from=assets%3Finventory%3Di1), for a link
// that goes back there. Its own list needs none unless filtered: the page
// has a link to the whole list anyway.
export function detailLocation(section: string, id: string, from: string[], fromOptions: Options = {}): { path: string[]; options: Options } {
    const path = from.length === 0 ? ["overview"] : from;
    const origin = path.join("/");
    const plain = Object.keys(fromOptions).length === 0;
    // Its own list, or the page itself when it is opened twice in a row.
    const none = (origin === section && plain) || origin === `${section}/${id}`;
    return { path: [section, id], options: none ? {} : { from: originOf(path, fromOptions) } };
}

export function runLocation(id: string, from: string[], fromOptions: Options = {}): { path: string[]; options: Options } {
    return detailLocation("runs", id, from, fromOptions);
}

// Where a detail page of SECTION goes back to, or null when there is none to
// offer. It is read from the URL, so only a known section is taken; the
// options are checked by the page they lead to, as any typed in the address.
export function originLocation(from: string | string[] | undefined, section = "runs"): { path: string[]; options: Options } | null {
    const { path, options } = splitOrigin(typeof from === "string" ? from : "");
    if (path.length === 0 || !SECTIONS.includes(path[0])) return null;
    if (path.length === 1 && path[0] === section && Object.keys(options).length === 0) return null;
    return { path: path[0] === "overview" ? [] : path, options };
}
