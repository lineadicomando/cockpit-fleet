// The output of a run as it is written, and its tasks, followed until it ends.

import { useEffect, useRef, useState } from "react";
import { addEvents, lastPlay, type TaskView } from "./events.ts";
import { call } from "./fleet.ts";
import { usePolling } from "./hooks.ts";
import type { Chunk } from "./types.ts";

// Past this, only the end of the output is drawn; the whole log stays on the server.
export const MAX_SHOWN = 400_000;
// What the page keeps of it: the end, and a margin so that the cut is not
// made again at each chunk. A run of hundreds of MB would fill the tab.
const MAX_KEPT = 2 * MAX_SHOWN;

export function keepEnd(text: string): string {
    return text.length > MAX_KEPT ? text.slice(text.length - MAX_SHOWN - 1) : text;
}

// What is shown of it, in whole lines.
export function shownEnd(text: string): string {
    return text.length > MAX_SHOWN ? text.slice(text.indexOf("\n", text.length - MAX_SHOWN) + 1) : text;
}

export interface Followed {
    mayRead: boolean;
    // Not over yet, as far as is known: asked for again and again.
    active: boolean;
    // Known to be over: asked for once more, for its last lines.
    ended: boolean;
    // The tasks too (run.events).
    events: boolean;
}

// For one run as long as it is mounted: another id takes another key.
export function useRunOutput(id: string, { mayRead, active, ended, events }: Followed): { log: string; tasks: TaskView[]; error: string | null } {
    const [log, setLog] = useState("");
    const [tasks, setTasks] = useState<TaskView[]>([]);
    const [error, setError] = useState<string | null>(null);
    const position = useRef({ log: 0, events: 0, play: "", busy: false, again: false, done: false });

    // Fetches what was written since the last call. Also called once after the
    // run has ended, to pick up its last lines.
    async function fetchOutput() {
        const state = position.current;
        if (!mayRead) return;
        if (state.busy) {
            // Asked while a fetch is under way, after the run ended say: what
            // was written after that fetch read the log is fetched once it ends.
            state.again = true;
            return;
        }
        state.busy = true;
        state.again = false;
        try {
            for (let more = true; more;) {
                const chunk = await call<Chunk>("run.log", { id, offset: state.log });
                state.log = chunk.offset;
                if (chunk.text) setLog(current => keepEnd(current + chunk.text));
                more = chunk.more;
            }
            for (let more = events; more;) {
                const chunk = await call<Chunk>("run.events", { id, offset: state.events });
                state.events = chunk.offset;
                if (chunk.text) {
                    const play = state.play;
                    state.play = lastPlay(chunk.text, play);
                    setTasks(current => addEvents(current, chunk.text, play).tasks);
                }
                more = chunk.more;
            }
            setError(null);  // one fetch that failed is behind once the next reads
        } catch (ex) {
            setError(ex instanceof Error ? ex.message : String(ex));
        } finally {
            state.busy = false;
        }
        if (state.again) await fetchOutput();
    }

    usePolling(fetchOutput, 1500, active);
    useEffect(() => {
        if (ended && !position.current.done) {
            position.current.done = true;
            void fetchOutput();
        }
    }, [ended]);

    return { log, tasks, error };
}
