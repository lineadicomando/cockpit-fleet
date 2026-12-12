// The pieces of a long list that the pages share: the filters in use, the
// choice of grouping, groups that open and close, pages, the view kept in the browser.

import React, { useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
    Badge, Content, EmptyState, EmptyStateFooter, Flex, FlexItem, Label, LabelGroup, MenuToggle, Select, SelectList, SelectOption,
    ToggleGroup, ToggleGroupItem, Tooltip,
} from "@patternfly/react-core";
import { CompressIcon, ExpandIcon, ListIcon } from "@patternfly/react-icons";
import { Tbody, Td, Tr } from "@patternfly/react-table";
import cockpit from "cockpit";
import { useCockpitLocation, useStoredState } from "../lib/hooks.ts";
import { facetCounts, passes, readSelection, selectionOptions, toggled } from "../lib/filters.ts";
import type { Facet, Selection } from "../lib/filters.ts";
import { PER_PAGE, pageOf, readObject, readPerPage, readText, type Group, type PagedGroup } from "../lib/listview.ts";
import { SessionContext, useSession } from "../lib/session.tsx";
import { Button, ExpandCell, Pagination, SearchInput } from "./pf.tsx";

// A view of a list kept per user of Cockpit, so that it outlives a change of tab.
export function useStoredView<T>(name: string, read: (text: string | null) => T): [T, (view: T) => void] {
    const session = useSession();
    return useStoredState(`cockpit-fleet.${name}.${session.user}`, read);
}

// The page of a long list one is on, and how many rows a page draws, kept
// per list. Back to the first page when what RESETON holds changes: the
// filters, the grouping. A list whose rows open a detail page keeps its page
// in the address instead, under the option INADDRESS, so that Back from
// there finds it on the same page; a change of page replaces the entry of
// the history rather than adding one.
export interface Paging {
    page: number;
    perPage: number;
    setPage: (page: number) => void;
    setPerPage: (perPage: number) => void;
}

const readListPerPage = (text: string | null) => readPerPage(text, PER_PAGE[0]);

// The page an address names: a whole number from 1, else the first.
export function readPage(value: unknown): number {
    const page = typeof value === "string" && /^[0-9]{1,6}$/.test(value) ? Number(value) : 1;
    return page >= 1 ? page : 1;
}

function placePage(option: string, page: number) {
    const { [option]: had, ...others } = cockpit.location.options;
    const wanted = page > 1 ? String(page) : undefined;
    if (had === wanted) return;
    cockpit.location.replace(cockpit.location.path, wanted ? { ...others, [option]: wanted } : others);
}

export function usePaging(name: string, resetOn: unknown, inAddress?: string): Paging {
    // Per user, as the views; a part of a page drawn on its own may have no session.
    const user = useContext(SessionContext)?.user ?? "";
    const [perPage, storePerPage] = useStoredState(`cockpit-fleet.${name}-per-page.${user}`, readListPerPage);
    const key = JSON.stringify(resetOn);
    const [wanted, setWanted] = useState({ key, page: 1 });
    // Forgotten as soon as it changes, not only while it differs: back to
    // the filters of before is the first page too.
    if (wanted.key !== key) setWanted({ key, page: 1 });
    const options = useCockpitLocation().options;
    // What RESETON held when the page in the address was last set: on
    // coming back, what it holds then.
    const settled = useRef(key);
    useEffect(() => {
        if (!inAddress || settled.current === key) return;
        settled.current = key;
        placePage(inAddress, 1);
    }, [inAddress, key]);
    const place = (page: number) => inAddress ? placePage(inAddress, page) : setWanted({ key, page });
    return {
        page: inAddress
            ? (settled.current === key ? readPage(options[inAddress]) : 1)
            : (wanted.key === key ? wanted.page : 1),
        perPage,
        setPage: place,
        setPerPage: value => {
            storePerPage(value);
            place(1);
        },
    };
}

// The pages of a list of ROWS rows, PAGE the one shown (as pageOf settled
// it): compact above the table, whole under it; none for a short list.
export function ListPagination({ id, rows, page, paging, where }: {
    id: string;
    rows: number;
    page: number;
    paging: Paging;
    where: "top" | "bottom";
}) {
    if (rows <= PER_PAGE[0]) return null;
    return (
        <Pagination widgetId={`${id}-pages-${where}`} variant={where} isCompact={where === "top"}
            itemCount={rows} page={page} perPage={paging.perPage}
            perPageOptions={PER_PAGE.map(value => ({ title: String(value), value }))}
            onSetPage={(_e, value) => paging.setPage(value)} onPerPageSelect={(_e, value) => paging.setPerPage(value)} />
    );
}

// A list with no groups drawn a page at a time: the items of the page, and
// its pages above (or none: where a table is short of room) and under it.
export function usePaged<T>(name: string, items: T[], resetOn: unknown = null, inAddress?: string) {
    const paging = usePaging(name, resetOn, inAddress);
    const { items: shown, page } = pageOf(items, paging.page, paging.perPage);
    const pages = (where: "top" | "bottom") => <ListPagination id={name} rows={items.length} page={page} paging={paging} where={where} />;
    return { items: shown, pages };
}

const readSearch = (text: string | null) => readText(readObject(text).search);

// The filters of a short list that has a section of its own: its facets in
// the address of SECTION (a choice is a link, and Back undoes it), its text
// kept in the browser, as the other lists keep theirs, under NAME (one
// list of several in a section).
export function useListFilters<T>(section: string, facets: Facet<T>[], name = section) {
    const options = useCockpitLocation().options;
    const selection = readSelection(options, facets.map(facet => facet.key));
    const [view, setView] = useStoredView(`${name}-filter`, text => ({ search: readSearch(text) }));
    // Options of the address that are not these facets (another list's on
    // the same page) stay as they are.
    const keys = facets.map(facet => facet.key);
    const others = Object.fromEntries(Object.entries(options).filter(([key]) => !keys.includes(key))) as Record<string, string | string[]>;
    const choose = (next: Selection) => cockpit.location.go([section], { ...others, ...selectionOptions(next) });
    return {
        selection,
        choose,
        search: view.search,
        setSearch: (search: string) => setView({ search }),
        passes: (item: T) => passes(item, facets, selection),
        clearAll: () => {
            setView({ search: "" });
            choose({});
        },
        // A menu of a facet, each value with how many items it would leave.
        menu: (items: T[], key: string, name: string, values: readonly string[], label: (value: string) => string): FacetMenu => {
            const counts = facetCounts(items, facets, selection, key);
            return { key, name, options: values.map(value => ({ value, label: label(value), count: counts.get(value) ?? 0 })) };
        },
    };
}

// Once the whole page is selected and more items match than it holds, a
// link that selects them all, as in a mail client.
export function SelectAllMatching({ page, total, selected, onSelect }: {
    // How many items of the page are selected, of how many.
    page: [number, number];
    total: number;
    // How many items that match are selected.
    selected: number;
    onSelect: () => void;
}) {
    const { t } = useTranslation();
    if (page[1] === 0 || page[0] < page[1] || total <= page[1] || selected >= total) return null;
    return <Button variant="link" isInline onClick={onSelect}>{t("select_all_matching_hosts_count", { count: total })}</Button>;
}

export interface Chip {
    key: string;
    text: string;
    onClear: () => void;
}

// The filters in use, each removed on its own, and how many items they leave.
export function FilterChips({ chips, onClearAll, shown, total }: {
    chips: Chip[];
    onClearAll: () => void;
    shown: number;
    total: number;
}) {
    const { t } = useTranslation();
    if (chips.length === 0) return null;
    return (
        <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }} style={{ marginBlockStart: "0.5rem" }}>
            {chips.map(chip => (
                <Label key={chip.key} variant="outline" isCompact onClose={chip.onClear}
                    closeBtnAriaLabel={t("Remove the filter {{filter}}", { filter: chip.text })}>{chip.text}</Label>
            ))}
            <Button variant="link" isInline onClick={onClearAll}>{t("Clear all filters")}</Button>
            <Content component="small">{t("Shown: {{shown}} of {{total}}", { shown, total })}</Content>
        </Flex>
    );
}

// How to group the list, and a button that opens or closes every group: an
// icon, its words in the tooltip and for screen readers.
export function GroupByChoice<G extends string>({ id, value, options, onChange, groups, allOpen, onToggleAll }: {
    id: string;
    value: G;
    // The ways of grouping, with "none" among them for no groups.
    options: [G, string][];
    onChange: (value: G) => void;
    // How many groups are shown.
    groups: number;
    allOpen: boolean;
    onToggleAll: () => void;
}) {
    const { t } = useTranslation();
    const toggleAll = allOpen ? t("Close all groups") : t("Open all groups");
    const canToggle = value !== "none" && groups > 1;
    return (
        <FlexItem align={{ default: "alignRight" }}>
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                <span className="pf-v6-u-font-size-sm" id={id}>{t("Group by")}</span>
                <ToggleGroup aria-labelledby={id} isCompact>
                    {options.map(([option, label]) => option === "none"
                        // No groups is a flat list: an icon, its label in a tooltip.
                        ? <ToggleGroupItem key={option} buttonId={`${id}-none`} icon={<ListIcon />} aria-label={label}
                            isSelected={value === option} onChange={() => onChange(option)} />
                        : <ToggleGroupItem key={option} text={label} isSelected={value === option} onChange={() => onChange(option)} />)}
                </ToggleGroup>
                {options.filter(([option]) => option === "none").map(([option, label]) => (
                    <Tooltip key={option} content={label} triggerRef={() => document.getElementById(`${id}-none`) as HTMLElement} />
                ))}
                {/* Always there, disabled with fewer than two groups: the choices
                    beside it do not move under the pointer. Bordered as they are. */}
                <ToggleGroup aria-label={t("Groups")} isCompact>
                    <ToggleGroupItem buttonId={`${id}-all`} icon={allOpen && canToggle ? <CompressIcon /> : <ExpandIcon />}
                        aria-label={toggleAll} isSelected={false} isDisabled={!canToggle} onChange={onToggleAll} />
                </ToggleGroup>
                {canToggle && <Tooltip content={toggleAll} triggerRef={() => document.getElementById(`${id}-all`) as HTMLElement} />}
            </Flex>
        </FlexItem>
    );
}

// The first row of a group in a table: what the group is, how many items it holds.
export function GroupRow({ title, count, open, onToggle, width, select, children }: {
    title: string;
    count: string;
    open: boolean;
    onToggle: () => void;
    // The columns of the table, this one's toggle included.
    width: number;
    // A cell to select the whole group, in a table whose rows can be selected.
    select?: React.ReactNode;
    // A summary of the group, after its name.
    children?: React.ReactNode;
}) {
    return (
        <Tr className="fleet-group-row">
            <ExpandCell isExpanded={open} onToggle={onToggle} label={title} />
            {select !== undefined && <Td>{select}</Td>}
            <Td colSpan={width - (select !== undefined ? 2 : 1)}>
                <Flex gap={{ default: "gapMd" }} alignItems={{ default: "alignItemsCenter" }}>
                    <strong>{title}</strong>
                    <span className="pf-v6-u-font-size-sm pf-v6-u-text-color-subtle">{count}</span>
                    {children}
                </Flex>
            </Td>
        </Tr>
    );
}

// The bodies of a table whose rows may be in groups: one body per group, led by
// its GroupRow, or a single body. A row of a group starts with an empty cell,
// under the group's toggle. A group of a page (pageGroups) draws the items
// on it; its title, count and toggle are those of the whole group.
export function GroupedRows<T>({ groups, grouped, width, isOpen, onToggle, title, count, row }: {
    groups: (Group<T> | PagedGroup<T>)[];
    grouped: boolean;
    // The columns of the table, the toggle's included when grouped.
    width: number;
    isOpen: (group: Group<T>) => boolean;
    onToggle: (group: Group<T>) => void;
    title: (group: Group<T>) => string;
    count: (group: Group<T>) => string;
    row: (item: T, open: boolean) => React.ReactNode;
}) {
    if (!grouped) return <Tbody>{groups.flatMap(group => group.items).map(item => row(item, true))}</Tbody>;
    return (
        <>
            {groups.map(group => {
                const whole = "whole" in group ? group.whole : group;
                const open = isOpen(whole);
                return (
                    <Tbody key={group.key} isExpanded={open}>
                        <GroupRow title={title(whole)} count={count(whole)} open={open} onToggle={() => onToggle(whole)} width={width} />
                        {group.items.map(item => row(item, open))}
                    </Tbody>
                );
            })}
        </>
    );
}

export function NothingMatches({ title, onClearAll }: { title: string; onClearAll: () => void }) {
    const { t } = useTranslation();
    return (
        <EmptyState titleText={title} headingLevel="h3">
            <EmptyStateFooter>
                <Button variant="link" onClick={onClearAll}>{t("Clear all filters")}</Button>
            </EmptyStateFooter>
        </EmptyState>
    );
}

// A facet a list is filtered by, as its menu shows it: each choice with how
// many items it would leave (none when not known), one at a time if single.
export interface FacetMenu {
    key: string;
    name: string;
    options: { value: string; label: string; count?: number }[];
    single?: boolean;
}

function FacetSelect({ menu, chosen, onChange }: { menu: FacetMenu; chosen: string[]; onChange: (values: string[]) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const pick = (value: string) => {
        if (menu.single) {
            onChange(chosen.includes(value) ? [] : [value]);
            setOpen(false);
        } else {
            onChange(chosen.includes(value) ? chosen.filter(one => one !== value) : [...chosen, value]);
        }
    };
    return (
        <Select role={menu.single ? undefined : "menu"} isOpen={open} selected={chosen} isScrollable maxMenuHeight="22rem"
            onSelect={(_e, value) => pick(String(value))} onOpenChange={setOpen}
            toggle={ref => (
                <MenuToggle ref={ref} onClick={() => setOpen(!open)} isExpanded={open}
                    badge={chosen.length > 0 ? <Badge isRead screenReaderText={t("chosen")}>{chosen.length}</Badge> : undefined}>
                    {menu.name}
                </MenuToggle>
            )}>
            <SelectList aria-label={menu.name}>
                {menu.options.map(option => (
                    <SelectOption key={option.value} value={option.value} hasCheckbox={!menu.single} isSelected={chosen.includes(option.value)}
                        isDisabled={option.count === 0 && !chosen.includes(option.value)}>
                        {option.label}
                        {option.count !== undefined && <span className="pf-v6-u-text-color-subtle"> ({option.count})</span>}
                    </SelectOption>
                ))}
            </SelectList>
        </Select>
    );
}

// The filters of a list: its text, a menu for each facet, and, under them,
// what is chosen as labels, each removed on its own, with how many items
// are left. What sits at the end of the bar (grouping, export) comes apart.
export function FilterBar({ search = "", onSearch, placeholder, label, menus, selection, onSelection, shown, total, end }: {
    // The text filter, none when not given (a list filtered on the backend).
    search?: string;
    onSearch?: (text: string) => void;
    placeholder?: string;
    label?: string;
    menus: FacetMenu[];
    selection: Selection;
    onSelection: (selection: Selection) => void;
    // How many items are shown, of how many; not told when the backend
    // filters and does not count them.
    shown?: number;
    total?: number;
    end?: React.ReactNode;
}) {
    const { t } = useTranslation();
    const text = search.trim();
    const chosen = menus.filter(menu => (selection[menu.key] ?? []).length > 0);
    const clearAll = () => {
        onSearch?.("");
        onSelection(Object.fromEntries(menus.map(menu => [menu.key, []])));
    };
    return (
        <div style={{ marginBlockEnd: "1rem" }}>
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                {onSearch && (
                    <FlexItem style={{ width: "18rem" }}>
                        <SearchInput aria-label={label} placeholder={placeholder} value={search}
                            onChange={(_e, value) => onSearch(value)} onClear={() => onSearch("")} />
                    </FlexItem>
                )}
                {menus.map(menu => (
                    <FlexItem key={menu.key}>
                        <FacetSelect menu={menu} chosen={selection[menu.key] ?? []}
                            onChange={values => onSelection({ ...selection, [menu.key]: values })} />
                    </FlexItem>
                ))}
                {end}
            </Flex>
            {(text || chosen.length > 0) && (
                <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }} style={{ marginBlockStart: "0.5rem" }}>
                    {chosen.map(menu => {
                        const names = new Map(menu.options.map(option => [option.value, option.label]));
                        return (
                            <LabelGroup key={menu.key} categoryName={menu.name} isClosable numLabels={4}
                                closeBtnAriaLabel={t("Remove the filter {{filter}}", { filter: menu.name })}
                                collapsedText={t("${remaining} more")} expandedText={t("Show less")}
                                onClick={() => onSelection({ ...selection, [menu.key]: [] })}>
                                {(selection[menu.key] ?? []).map(value => {
                                    const name = names.get(value) ?? value;
                                    return (
                                        <Label key={value} variant="outline" onClose={() => onSelection(toggled(selection, menu.key, value, false))}
                                            closeBtnAriaLabel={t("Remove the filter {{filter}}", { filter: name })}>{name}</Label>
                                    );
                                })}
                            </LabelGroup>
                        );
                    })}
                    {text && onSearch && (
                        <Label variant="outline" isCompact onClose={() => onSearch("")}
                            closeBtnAriaLabel={t("Remove the filter {{filter}}", { filter: text })}>{t("Text: {{text}}", { text })}</Label>
                    )}
                    <Button variant="link" isInline onClick={clearAll}>{t("Clear all filters")}</Button>
                    {shown !== undefined && total !== undefined && (
                        <Content component="small">{t("Shown: {{shown}} of {{total}}", { shown, total })}</Content>
                    )}
                </Flex>
            )}
        </div>
    );
}
