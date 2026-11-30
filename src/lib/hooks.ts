import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import cockpit from "cockpit";

export function useCockpitLocation() {
    const [location, setLocation] = useState(cockpit.location);
    useEffect(() => {
        function sync() {
            setLocation(cockpit.location);
        }
        cockpit.addEventListener("locationchanged", sync);
        return () => cockpit.removeEventListener("locationchanged", sync);
    }, []);
    return location;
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
