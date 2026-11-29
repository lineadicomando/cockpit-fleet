// Identifiers of objects of Fleet: a letter of the kind and twelve hex
// digits (store.new_id). object.names says what each one names.
export const OBJECT_ID = /^[a-z][0-9a-f]{12}$/;

export interface ObjectName {
    kind: string;
    name: string;
}

// The fields of a call whose value names objects of Fleet by identifier:
// an `id`, a `..._id`, a `..._ids`. Others are left as they are, even if
// a value looks like one.
export const namesObjects = (field: string) => field === "id" || field === "ids" || field.endsWith("_id") || field.endsWith("_ids");

// Every identifier in those fields of a call, once.
export function objectIds(input: unknown): string[] {
    if (!input || typeof input !== "object" || Array.isArray(input)) return [];
    const found = new Set<string>();
    for (const [field, value] of Object.entries(input as Record<string, unknown>)) {
        if (!namesObjects(field)) continue;
        for (const one of Array.isArray(value) ? value : [value]) {
            if (typeof one === "string" && OBJECT_ID.test(one)) found.add(one);
        }
    }
    return [...found].slice(0, 100);
}
