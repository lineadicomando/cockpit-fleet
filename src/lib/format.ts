// Dates and durations as the interface shows them.

export function formatTime(seconds: number | null | undefined, language: string): string {
    if (!seconds) return "";
    return new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "medium" })
        .format(new Date(seconds * 1000));
}

// A moment to come, short, for a label: "8 Jan, 07:00".
export function formatDayTime(seconds: number, language: string): string {
    return new Intl.DateTimeFormat(language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
        .format(new Date(seconds * 1000));
}

// How long ago, or in how long: "now", "3 min ago", "in 2 hr", "5 days ago";
// past a month, or with no Intl.RelativeTimeFormat, the date itself.
export function formatRelative(seconds: number, now: number, language: string): string {
    const diff = seconds - now;
    const abs = Math.abs(diff);
    if (abs < 45) return new Intl.RelativeTimeFormat(language, { numeric: "auto", style: "short" }).format(0, "second");
    const format = new Intl.RelativeTimeFormat(language, { numeric: "always", style: "short" });
    const steps: [Intl.RelativeTimeFormatUnit, number, number][] = [["minute", 60, 60], ["hour", 3600, 24], ["day", 86400, 31]];
    for (const [unit, size, limit] of steps) {
        const count = Math.round(abs / size);
        if (count < limit) return format.format(Math.sign(diff) * Math.max(count, 1), unit);
    }
    return formatTime(seconds, language);
}

// How long something has lasted, to the minute: "1 min", "2 h 05 min", "3 d 4 h".
export function formatAge(seconds: number): string {
    const minutes = Math.max(1, Math.round(seconds / 60));
    if (minutes < 60) return `${minutes} min`;
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
    const hours = Math.floor(minutes / 60);
    return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

// "42 s", "3 min 05 s", "2 h 07 min": precise when short, rounded when long.
export function formatDuration(seconds: number): string {
    const total = Math.max(0, Math.round(seconds));
    if (total < 60) return `${total} s`;
    const minutes = Math.floor(total / 60);
    if (minutes < 60) return `${minutes} min ${String(total % 60).padStart(2, "0")} s`;
    return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

export function runDuration(
    run: { started_at: number | null; finished_at: number | null },
    now: number,
): string {
    if (!run.started_at) return "";
    return formatDuration((run.finished_at ?? now) - run.started_at);
}
