// The steps of a workflow run as a graph with arrows, where all its layers
// fit side by side; else, or where it is not asked for, the list of layers.

import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useWidth } from "../lib/hooks.ts";
import type { StepCondition, WorkflowEdge } from "../lib/types.ts";
import { GRAPH_SIZE, graphFits, graphLayout, linkPath, placeKey, type GraphLayout, type GraphSize, type LinkState, type Point } from "../lib/workflow.ts";

const CONDITIONS: StepCondition[] = ["success", "failure", "always"];
// A link's condition is told by its stroke and this mark, not by its colour alone.
const MARK: Record<StepCondition, string> = { success: "", failure: "✕", always: "±" };

// The graph when graph is asked and it fits the box, else list. card draws a
// step; state tells where a link of the run is; size, how wide its columns are.
export function StepsShape({ nodes, edges, graph, list, card, state, size = GRAPH_SIZE }: {
    nodes: string[]; edges: WorkflowEdge[]; graph: boolean; list: React.ReactNode; card: (id: string) => React.ReactNode;
    state: (edge: WorkflowEdge) => LinkState; size?: GraphSize;
}) {
    const [box, width] = useWidth();
    const shape = JSON.stringify([nodes, edges]);
    const layout = useMemo(() => graphLayout(nodes, edges), [shape]);
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const fits = graph && graphFits(layout.layers.length, width, rem, size);
    return <div ref={box} className="fleet-wf">{fits ? <Graph layout={layout} card={card} state={state} size={size} /> : list}</div>;
}

interface Drawn {
    condition: StepCondition;
    state: LinkState;
    d: string;
    mark: Point;
}

// Cards in a grid, a column per layer; the arrows in an SVG over it, drawn
// from where the cards are, again after every change of size or content.
// Hidden from assistive technology: each card says how it is reached, and its
// state whether it ran. A link taken is drawn thicker, one left faded.
function Graph({ layout, card, state, size }: {
    layout: GraphLayout; card: (id: string) => React.ReactNode; state: (edge: WorkflowEdge) => LinkState; size: GraphSize;
}) {
    const { t } = useTranslation();
    const prefix = useId().replace(/[^a-zA-Z0-9_-]/g, "");
    const box = useRef<HTMLDivElement>(null);
    const places = useRef(new Map<string, HTMLElement>());
    const [drawn, setDrawn] = useState<{ width: number; height: number; links: Drawn[] }>({ width: 0, height: 0, links: [] });

    const measure = () => {
        const element = box.current;
        if (!element) return;
        const origin = element.getBoundingClientRect();
        const side = (key: string, right: boolean): Point | null => {
            const rect = places.current.get(key)?.getBoundingClientRect();
            if (!rect) return null;
            return { x: (right ? rect.right : rect.left) - origin.left, y: (rect.top + rect.bottom) / 2 - origin.top };
        };
        const links: Drawn[] = [];
        for (const link of layout.links) {
            const ends = link.places.flatMap((key, at) =>
                at === 0 ? [side(key, true)] : at === link.places.length - 1 ? [side(key, false)] : [side(key, false), side(key, true)]);
            if (ends.some(point => !point)) continue;
            links.push({ condition: link.edge.condition, state: state(link.edge), ...linkPath(ends as Point[]) });
        }
        const next = { width: Math.ceil(origin.width), height: Math.ceil(origin.height), links };
        setDrawn(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };

    useLayoutEffect(measure);
    useLayoutEffect(() => {
        if (!box.current || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(() => measure());
        observer.observe(box.current);
        for (const element of places.current.values()) observer.observe(element);
        return () => observer.disconnect();
    }, [layout]);

    const keep = (key: string) => (element: HTMLElement | null) => {
        if (element) places.current.set(key, element);
        else places.current.delete(key);
    };
    const row = (key: string) => {
        const cell = layout.cells.get(key)!;
        return { gridRow: `${cell.track + 1} / span 2` };
    };
    const legend: Record<StepCondition, string> = { success: t("On success"), failure: t("On failure"), always: t("Either way") };
    const used = CONDITIONS.filter(condition => layout.links.some(link => link.edge.condition === condition));
    const left = drawn.links.some(link => link.state === "left");
    const marker = (condition: StepCondition) => `${prefix}-${condition}`;

    return (
        <>
            <div ref={box} className="fleet-wfg">
                <ol className="fleet-wfg-layers" aria-label={t("Steps")}
                    style={{
                        "--fleet-wfg-layers": layout.layers.length, "--fleet-wfg-tracks": layout.tracks,
                        "--fleet-wfg-layer": `${size.layer}rem`, "--fleet-wfg-gap": `${size.gap}rem`,
                    } as React.CSSProperties}>
                    {layout.layers.map((layer, index) => (
                        <li key={index} className="fleet-wfg-layer" style={{ gridColumn: index + 1 }}>
                            <ul className="fleet-wfg-group">
                                {layer.filter(place => place.step !== undefined).map(place => (
                                    <li key={placeKey(place)} ref={keep(placeKey(place))} style={row(placeKey(place))}>{card(place.step!)}</li>
                                ))}
                            </ul>
                            {layer.filter(place => place.link !== undefined).map(place => (
                                <div key={placeKey(place)} ref={keep(placeKey(place))} className="fleet-wfg-pass" style={row(placeKey(place))} />
                            ))}
                        </li>
                    ))}
                </ol>
                <svg className="fleet-wfg-arrows" aria-hidden="true" width={drawn.width} height={drawn.height}>
                    <defs>
                        {CONDITIONS.map(condition => (
                            <marker key={condition} id={marker(condition)} viewBox="0 0 10 10" refX="10" refY="5"
                                markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
                                <path d="M 0 0 L 10 5 L 0 10 z" className={`fleet-wfg-head fleet-wfg-${condition}`} />
                            </marker>
                        ))}
                    </defs>
                    {drawn.links.map((link, index) => (
                        <g key={index} className={`fleet-wfg-link fleet-wfg-${link.condition} fleet-wfg-${link.state}`}>
                            <path d={link.d} markerEnd={`url(#${marker(link.condition)})`} />
                            {MARK[link.condition] && (
                                <g className="fleet-wfg-mark">
                                    <circle cx={link.mark.x} cy={link.mark.y} r="8" />
                                    <text x={link.mark.x} y={link.mark.y}>{MARK[link.condition]}</text>
                                </g>
                            )}
                        </g>
                    ))}
                </svg>
            </div>
            {(used.some(condition => condition !== "success") || left) && (
                <ul className="fleet-wfg-legend">
                    {left && (["taken", "left"] as const).map(one => (
                        <li key={one}>
                            <svg aria-hidden="true" width="48" height="16" className={`fleet-wfg-link fleet-wfg-success fleet-wfg-${one}`}>
                                <path d="M 2 8 L 46 8" />
                            </svg>
                            {one === "taken" ? t("Taken") : t("Not taken")}
                        </li>
                    ))}
                    {used.map(condition => (
                        <li key={condition}>
                            <svg aria-hidden="true" width="48" height="16" className={`fleet-wfg-link fleet-wfg-${condition}`}>
                                <path d="M 2 8 L 46 8" />
                                {MARK[condition] && <g className="fleet-wfg-mark"><circle cx="24" cy="8" r="7" /><text x="24" y="8">{MARK[condition]}</text></g>}
                            </svg>
                            {legend[condition]}
                        </li>
                    ))}
                </ul>
            )}
        </>
    );
}
