// What differs between two texts, line by line.

// Beyond this many pairs of lines to compare, what differs is shown as one
// block: the table would take too much memory.
const MAX_CELLS = 4_000_000;
const CONTEXT = 3;

interface Line { mark: " " | "-" | "+"; text: string }

// The lines of two texts, one after the other, as they are kept, taken away
// or added: the longest common subsequence of what is between the lines that
// start and end both.
function compare(a: string[], b: string[]): Line[] {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let end = 0;
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    const from = a.slice(start, a.length - end);
    const to = b.slice(start, b.length - end);
    const middle: Line[] = [];
    let i = 0, j = 0;
    const width = to.length + 1;
    if ((from.length + 1) * width <= MAX_CELLS) {
        // The length of the common subsequence of what follows each pair.
        const table = new Uint32Array((from.length + 1) * width);
        for (let row = from.length - 1; row >= 0; row--) {
            for (let column = to.length - 1; column >= 0; column--) {
                table[row * width + column] = from[row] === to[column]
                    ? table[(row + 1) * width + column + 1] + 1
                    : Math.max(table[(row + 1) * width + column], table[row * width + column + 1]);
            }
        }
        while (i < from.length && j < to.length) {
            if (from[i] === to[j]) {
                middle.push({ mark: " ", text: from[i++] });
                j++;
            } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
                middle.push({ mark: "-", text: from[i++] });
            } else {
                middle.push({ mark: "+", text: to[j++] });
            }
        }
    }
    while (i < from.length) middle.push({ mark: "-", text: from[i++] });
    while (j < to.length) middle.push({ mark: "+", text: to[j++] });
    const kept = (text: string): Line => ({ mark: " ", text });
    return [...a.slice(0, start).map(kept), ...middle, ...a.slice(a.length - end).map(kept)];
}

// A unified diff from OLD to TEXT, without the two lines that name the files;
// empty when the lines are the same. How lines end is no difference: the
// editor writes its own.
export function unifiedDiff(old: string, text: string): string {
    const lines = compare(old.split(/\r\n?|\n/), text.split(/\r\n?|\n/));
    const shown = lines.map(() => false);
    lines.forEach((line, index) => {
        if (line.mark !== " ") shown.fill(true, Math.max(0, index - CONTEXT), index + CONTEXT + 1);
    });
    const out: string[] = [];
    let before = 1, after = 1;
    for (let index = 0; index < lines.length;) {
        if (!shown[index]) {
            before++;
            after++;
            index++;
            continue;
        }
        const hunk: Line[] = [];
        while (index < lines.length && shown[index]) hunk.push(lines[index++]);
        const removed = hunk.filter(line => line.mark !== "+").length;
        const added = hunk.filter(line => line.mark !== "-").length;
        out.push(`@@ -${before},${removed} +${after},${added} @@`, ...hunk.map(line => line.mark + line.text));
        before += removed;
        after += added;
    }
    return out.join("\n");
}

// What to write in OLD to have TEXT: from, to, and what goes between, leaving
// alone what both start and end with.
export function replacement(old: string, text: string): { from: number; to: number; insert: string } {
    let from = 0;
    while (from < old.length && from < text.length && old[from] === text[from]) from++;
    let end = 0;
    while (end < old.length - from && end < text.length - from && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
    return { from, to: old.length - end, insert: text.slice(from, text.length - end) };
}
