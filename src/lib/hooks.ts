import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import cockpit from "cockpit";

// The address, read again whenever it changes.
export function useCockpitLocation() {
    const [, setChanges] = useState(0);
    useEffect(() => {
        const sync = () => setChanges(changes => changes + 1);
        cockpit.addEventListener("locationchanged", sync);
        return () => cockpit.removeEventListener("locationchanged", sync);
    }, []);
    return cockpit.location;
}

export interface Loaded<T> {
    data: T | null;
    error: Error | null;
    loading: boolean;
    reload: () => void;
}

// Loads once on mount, again when one of `deps` changes and on reload(). A
// slow answer to an earlier request never overwrites the result of a later one.
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []): Loaded<T> {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<Error | null>(null);
    const [loading, setLoading] = useState(true);
    const latest = useRef(0);
    const loadRef = useRef(load);
    loadRef.current = load;

    const reload = useCallback(() => {
        const request = ++latest.current;
        setLoading(true);
        loadRef.current().then(
            result => {
                if (request !== latest.current) return;
                setData(result);
                setError(null);
                setLoading(false);
            },
            ex => {
                if (request !== latest.current) return;
                setError(ex instanceof Error ? ex : new Error(String(ex)));
                setLoading(false);
            },
        );
    }, []);

    useEffect(reload, [reload, ...deps]);
    return { data, error, loading, reload };
}

// The last value seen while `settled`; until then, the first one.
export function useSettled<T>(value: T, settled: boolean): T {
    const last = useRef(value);
    if (settled) last.current = value;
    return last.current;
}

// Whether the browser's tab is shown, followed as it changes.
export function usePageVisible(): boolean {
    const [visible, setVisible] = useState(document.visibilityState !== "hidden");
    useEffect(() => {
        const look = () => setVisible(document.visibilityState !== "hidden");
        document.addEventListener("visibilitychange", look);
        return () => document.removeEventListener("visibilitychange", look);
    }, []);
    return visible;
}

// Calls tick every `ms` while `active` is true and the tab is shown. The next
// call waits for the previous one to finish, so a slow backend is never asked
// twice at once. A hidden tab asks nothing; shown again, it asks at once.
export function usePolling(tick: () => Promise<unknown> | void, ms: number, active: boolean): void {
    const tickRef = useRef(tick);
    tickRef.current = tick;
    const visible = usePageVisible();
    const wasHidden = useRef(false);
    useEffect(() => {
        if (!visible) wasHidden.current = true;
        if (!active || !visible) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        const loop = async () => {
            try {
                await tickRef.current();
            } catch {
                // The caller shows its own errors; keep polling.
            }
            if (!stopped) timer = setTimeout(loop, ms);
        };
        timer = setTimeout(loop, wasHidden.current ? 0 : ms);
        wasHidden.current = false;
        return () => {
            stopped = true;
            clearTimeout(timer);
        };
    }, [ms, active, visible]);
}

// Whether a media query holds, followed as the frame is resized.
export function useMedia(query: string): boolean {
    const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
    useEffect(() => {
        const media = window.matchMedia(query);
        const look = () => setMatches(media.matches);
        look();
        media.addEventListener("change", look);
        return () => media.removeEventListener("change", look);
    }, [query]);
    return matches;
}

// State kept in the browser's localStorage under `key`, so that it outlives
// a change of tab or a reload. read() turns what is stored, or null, into a
// value; a browser that refuses storage keeps it for the page only.
export function useStoredState<T>(key: string, read: (text: string | null) => T): [T, (value: T) => void] {
    const [value, setValue] = useState<T>(() => {
        try {
            return read(window.localStorage.getItem(key));
        } catch {
            return read(null);
        }
    });
    const store = useCallback((next: T) => {
        setValue(next);
        try {
            window.localStorage.setItem(key, JSON.stringify(next));
        } catch {
            // kept in memory only
        }
    }, [key]);
    return [value, store];
}

// The width of the element, followed as the page is resized: a chart is
// drawn at a size in pixels.
export function useWidth(): [RefObject<HTMLDivElement>, number] {
    const ref = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        setWidth(element.clientWidth);
        const observer = new ResizeObserver(entries => setWidth(Math.floor(entries[0].contentRect.width)));
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    return [ref, width];
}

// A box that scrolls and follows what comes while it is at its end; scrolled
// up to read, it stays there. follow() goes to the end if it is being
// followed, restart() follows again.
export function useFollowEnd<T extends HTMLElement>() {
    const box = useRef<T>(null);
    const atEnd = useRef(true);
    const top = useRef(0);
    const follow = useCallback(() => {
        if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
    }, []);
    const restart = useCallback(() => {
        atEnd.current = true;
        top.current = 0;
    }, []);
    // Only who scrolls up leaves the end: what comes meanwhile moves it away
    // too, before the event of the scroll that followed what came earlier.
    const scrolled = useCallback(() => {
        const element = box.current;
        if (!element) return;
        if (element.scrollHeight - element.scrollTop - element.clientHeight < 40) atEnd.current = true;
        else if (element.scrollTop < top.current) atEnd.current = false;
        top.current = element.scrollTop;
    }, []);
    // What is around the box changes its height.
    useEffect(() => {
        if (!box.current || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(follow);
        observer.observe(box.current);
        return () => observer.disconnect();
    }, [follow]);
    return { box, follow, scrolled, restart };
}
