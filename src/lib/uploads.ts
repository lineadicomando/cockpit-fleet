// Uploads to the store and to the documents. They are the plugin's, not a
// page's: one goes on while other sections are shown, and the page finds it
// again when it comes back. Closing or reloading the browser's tab ends it.

import { useEffect, useRef, useSyncExternalStore } from "react";
import { describe, type Upload } from "./store.ts";

export type UploadState = "waiting" | "sending" | "done" | "failed" | "cancelled";

// Begins to send a file; null when STILL says it was cancelled meanwhile.
export type Begin = (file: File, path: string, replace: boolean, onProgress: (sent: number) => void, still: () => boolean) => Promise<Upload | null>;

export interface UploadItem {
    key: number;
    // The list it belongs to: "store", "documents".
    kind: string;
    file: File;
    path: string;
    replace: boolean;
    begin: Begin;
    sent: number;
    state: UploadState;
    error?: string;
}

// What is being sent for a list: a cancelled one stays until it has ended.
interface Attempt {
    key: number;
    path: string;
    stopped: boolean;
    upload: Upload | null;
}

interface Snapshot {
    items: UploadItem[];
    // By kind, the path being sent.
    sending: Record<string, string>;
    // The kinds whose list is shown.
    shown: string[];
}

let snapshot: Snapshot = { items: [], sending: {}, shown: [] };
let nextKey = 1;
const attempts = new Map<string, Attempt>();
const listeners = new Set<() => void>();
const lists = new Map<string, Set<(left: boolean) => void>>();

function set(change: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...change };
    listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

function update(key: number, change: (item: UploadItem) => Partial<UploadItem>) {
    set({ items: snapshot.items.map(item => item.key === key ? { ...item, ...change(item) } : item) });
}

function setSending(kind: string, path: string | null) {
    const sending = { ...snapshot.sending };
    if (path === null) delete sending[kind];
    else sending[kind] = path;
    set({ sending });
}

export function unfinished(item: UploadItem): boolean {
    return item.state === "waiting" || item.state === "sending";
}

// One upload at a time for each list, in the order they were asked for.
async function advance(kind: string): Promise<void> {
    const item = snapshot.items.find(other => other.kind === kind && other.state === "waiting");
    if (!item || attempts.has(kind)) return;
    const attempt: Attempt = { key: item.key, path: item.path, stopped: false, upload: null };
    attempts.set(kind, attempt);
    update(item.key, () => ({ state: "sending", error: undefined }));
    setSending(kind, item.path);
    try {
        const upload = await item.begin(item.file, item.path, item.replace,
            sent => { if (!attempt.stopped) update(item.key, () => ({ sent })); }, () => !attempt.stopped);
        if (upload) {
            attempt.upload = upload;
            await upload.done;
            // An earlier attempt at the same file is done with too.
            set({ items: snapshot.items.filter(other => other.key === item.key || other.kind !== kind || other.path !== item.path || unfinished(other)) });
            update(item.key, () => ({ state: "done", sent: item.file.size }));
        }
    } catch (ex) {
        // One cancelled, and maybe asked for again since, is not failed.
        if (!attempt.stopped) update(item.key, () => ({ state: "failed", error: describe(ex) }));
    } finally {
        attempts.delete(kind);
        setSending(kind, null);
        const left = snapshot.items.some(other => other.kind === kind && other.state === "waiting");
        lists.get(kind)?.forEach(ended => ended(left));
        advance(kind);
    }
}

export function queueUploads(kind: string, files: { file: File; path: string; replace: boolean }[], begin: Begin) {
    const added = files.map(item => ({ key: nextKey++, kind, ...item, begin, sent: 0, state: "waiting" as const }));
    set({ items: [...snapshot.items.filter(item => item.kind !== kind || item.state !== "done"), ...added] });
    advance(kind);
}

export function cancelUpload(item: UploadItem) {
    update(item.key, () => ({ state: "cancelled" }));
    const attempt = attempts.get(item.kind);
    if (attempt?.key !== item.key) return;
    attempt.stopped = true;
    attempt.upload?.cancel();
}

export function resumeUpload(item: UploadItem) {
    update(item.key, () => ({ state: "waiting", error: undefined }));
    advance(item.kind);
}

export function removeUpload(item: UploadItem) {
    set({ items: snapshot.items.filter(other => other.key !== item.key) });
}

// Takes off the page what has ended.
export function closeUploads(kind: string) {
    set({ items: snapshot.items.filter(item => item.kind !== kind || unfinished(item)) });
}

export function useUploads(): Snapshot {
    return useSyncExternalStore(subscribe, () => snapshot);
}

// For the list of KIND while it is shown: ENDED is called after each of its
// uploads, saying whether others wait.
export function useShownUploads(kind: string, ended: (left: boolean) => void): UploadItem[] {
    const latest = useRef(ended);
    latest.current = ended;
    useEffect(() => {
        const call = (left: boolean) => latest.current(left);
        const shown = lists.get(kind) ?? new Set();
        lists.set(kind, shown.add(call));
        set({ shown: [...lists.keys()] });
        return () => {
            shown.delete(call);
            if (!shown.size) lists.delete(kind);
            set({ shown: [...lists.keys()] });
        };
    }, [kind]);
    return useUploads().items.filter(item => item.kind === kind);
}

// How far the uploads of a list are, the finished ones of the same batch
// counted; empty files count as sent.
export function progressOf(items: UploadItem[]): { left: number; failed: number; percent: number } {
    const counted = items.filter(item => unfinished(item) || item.state === "done");
    const size = counted.reduce((sum, item) => sum + item.file.size, 0);
    const sent = counted.reduce((sum, item) => sum + Math.min(item.sent, item.file.size), 0);
    return {
        left: items.filter(unfinished).length,
        failed: items.filter(item => item.state === "failed").length,
        // 100 is said only of what is over.
        percent: size ? Math.min(99, Math.floor(sent * 100 / size)) : 0,
    };
}
