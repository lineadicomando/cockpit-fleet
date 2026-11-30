import { isDirty, type OpenFile } from "./files.ts";

// The open files of each project or inventory, or of a draft in it, kept
// while the page is left for another tab of Fleet; gone when the browser's
// tab is reloaded.
const kept = new Map<string, { tabs: OpenFile[]; current: string | null }>();

const keyOf = (id: string, draft: string) => (draft ? `${id}:${draft}` : id);

export function keptFiles(id: string, draft = "") {
    return kept.get(keyOf(id, draft));
}

export function keepFiles(id: string, draft: string, tabs: OpenFile[], current: string | null) {
    kept.set(keyOf(id, draft), { tabs, current });
}

// The files open there with changes not saved.
export function unsavedFiles(id: string, draft = ""): string[] {
    return (keptFiles(id, draft)?.tabs ?? []).filter(isDirty).map(tab => tab.path);
}
