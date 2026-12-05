import React, { useState } from "react";
import cockpit from "cockpit";
import { useTranslation } from "react-i18next";
import {
    Content, Flex, FlexItem, FormGroup, FormHelperText, FormSelect, FormSelectOption, HelperText, HelperTextItem, Label, Radio, TextInput,
} from "@patternfly/react-core";
import { ExpandableRowContent, Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { call } from "../lib/fleet.ts";
import { formatTime } from "../lib/format.ts";
import { useLoad, usePolling } from "../lib/hooks.ts";
import { useCan } from "../lib/session.tsx";
import { inventoryChoices } from "../lib/files.ts";
import type { Credential, Inventory, Project, ProjectFiles, ProjectPaths, Starter, VariableSet } from "../lib/types.ts";
import { CodeEditor } from "./CodeEditor.tsx";
import { ProbeModal } from "./NetworkPage.tsx";
import { ConfirmDelete, DuplicateModal, FormModal, StarterLabel, StarterModal, ListState, SectionHeader, message } from "./common.tsx";
import { PathInput } from "./PathInput.tsx";
import { foundValues } from "../lib/filters.ts";
import { INVENTORY_STATES, inventoryFacets, matchesInventory, matchesInventoryHost } from "../lib/resources.ts";
import { FilterBar, NothingMatches, useListFilters, usePaged } from "./ListView.tsx";
import { ActionsColumn, Alert, Button, ExpandCell, SearchInput } from "./pf.tsx";
import { StarterSelect } from "./StarterSelect.tsx";
import { SetOrderField } from "./VariablesPage.tsx";

function InventoryModal({ inventory, onClose, onDone }: { inventory?: Inventory; onClose: () => void; onDone: (problem: string | null) => void }) {
    const { t } = useTranslation();
    const projects = useLoad(() => call<{ projects: Project[] }>("project.list"));
    const credentials = useLoad(() => call<{ credentials: Credential[] }>("credential.list"));
    const [name, setName] = useState(inventory?.name ?? "");
    const [kind, setKind] = useState<"managed" | "file">(inventory?.kind ?? "managed");
    const [format, setFormat] = useState<"yaml" | "ini">(inventory?.format ?? "yaml");
    const [content, setContent] = useState(inventory?.content ?? "");
    const [projectId, setProjectId] = useState(inventory?.project_id ?? "");
    const [path, setPath] = useState(inventory?.path ?? "");
    const [vaultId, setVaultId] = useState(inventory?.vault_credential_id ?? "");
    const [machineId, setMachineId] = useState(inventory?.machine_credential_id ?? "");
    const sets = useLoad(() => call<{ variable_sets: VariableSet[] }>("varset.list"));
    const [setIds, setSetIds] = useState<string[]>(inventory?.variable_set_ids ?? []);
    const [starter, setStarter] = useState<Starter | null>(null);
    const can = useCan();
    const files = useLoad(() => projectId
        ? call<ProjectPaths>("project.files", { id: projectId }).catch(() => ({ files: [], directories: [] }))
        : Promise.resolve<ProjectPaths>({ files: [], directories: [] }), [projectId]);
    // The tree of one written here: its files are edited on their own page,
    // and a file or a directory of it may be the source.
    const tree = useLoad(() => inventory?.kind === "managed"
        ? call<ProjectFiles>("file.list", { id: inventory.id })
            .then(data => ({ files: data.files.map(entry => entry.path), directories: data.directories }))
            .catch(() => ({ files: [], directories: [] }))
        : Promise.resolve<ProjectPaths>({ files: [], directories: [] }));

    async function submit() {
        const source = kind === "file"
            ? { project_id: projectId, path: path.trim() }
            // Written here: the text of its main file when it is created, then
            // its files are changed on their own page.
            : inventory ? { path: path.trim() } : starter ? { starter: starter.ref } : { format, content };
        const params = { name, vault_credential_id: vaultId, machine_credential_id: machineId || null, variable_set_ids: setIds, ...source };
        const saved = inventory
            ? await call<Inventory>("inventory.update", { id: inventory.id, ...params })
            : await call<Inventory>("inventory.create", { kind, ...params });
        // Read it straight away, so that its hosts show up and mistakes are
        // reported. Saved already: if that fails, the dialog closes all the
        // same, or saving it again would make it twice.
        let problem: string | null = null;
        try {
            await call("inventory.parse", { id: saved.id });
        } catch (ex) {
            problem = message(ex);
        }
        onDone(problem);
        onClose();
    }

    const vaults = (credentials.data?.credentials ?? []).filter(credential => credential.kind === "vault");
    const machines = (credentials.data?.credentials ?? []).filter(credential => credential.kind === "machine");
    return (
        <FormModal title={inventory ? t("Edit inventory") : t("New inventory")} submitLabel={t("Save")} onSubmit={submit} onClose={onClose}
            isDisabled={!name.trim() || (kind === "file" && (!projectId || !path.trim()))}>
            <FormGroup label={t("Name")} isRequired fieldId="inv-name">
                <TextInput id="inv-name" value={name} onChange={(_e, value) => setName(value)} isRequired />
            </FormGroup>
            {!inventory && (
                <FormGroup label={t("Source")} role="radiogroup" isInline fieldId="inv-kind">
                    <Radio id="inv-kind-managed" name="inv-kind" label={t("Written here")} isChecked={kind === "managed"} onChange={() => setKind("managed")} />
                    <Radio id="inv-kind-file" name="inv-kind" label={t("File of a project")} isChecked={kind === "file"} onChange={() => setKind("file")} />
                </FormGroup>
            )}
            {kind === "managed" && inventory ? (
                <FormGroup label={t("Source in its files")} fieldId="inv-path">
                    <PathInput id="inv-path" label={t("Source in its files")} value={path} onChange={setPath} placeholder={t("All of them")}
                        choices={inventoryChoices(tree.data?.files ?? [], tree.data?.directories ?? [])} />
                    <FormHelperText><HelperText><HelperTextItem>{t("Empty to read every file, as Ansible reads a directory of sources: group_vars and host_vars are used. Its files are changed with “Files”.")}</HelperTextItem></HelperText></FormHelperText>
                </FormGroup>
            ) : kind === "managed" ? (
                <>
                    {can("starter.list") && <StarterSelect kind="inventory" fieldId="inv-starter" value={starter} onChange={setStarter} />}
                    {!starter && (
                        <>
                            <FormGroup label={t("Format")} role="radiogroup" isInline fieldId="inv-format">
                                <Radio id="inv-format-yaml" name="inv-format" label="YAML" isChecked={format === "yaml"} onChange={() => setFormat("yaml")} />
                                <Radio id="inv-format-ini" name="inv-format" label="INI" isChecked={format === "ini"} onChange={() => setFormat("ini")} />
                            </FormGroup>
                            <FormGroup label={t("Hosts and groups")} fieldId="inv-content" role="group">
                                <CodeEditor key={format} className="fleet-code-field" label={t("Hosts and groups")} path={format === "yaml" ? "hosts.yaml" : "hosts"}
                                    value={content} onChange={setContent}
                                    placeholder={format === "yaml" ? "all:\n  hosts:\n    web01:\n      ansible_host: 192.0.2.10" : "[web]\nweb01 ansible_host=192.0.2.10"} />
                                <FormHelperText><HelperText><HelperTextItem>{t("Do not write passwords here: use a credential. This becomes its first file; group_vars, host_vars and other files are added with “Files”.")}</HelperTextItem></HelperText></FormHelperText>
                            </FormGroup>
                        </>
                    )}
                </>
            ) : (
                <>
                    <FormGroup label={t("Project")} isRequired fieldId="inv-project">
                        <FormSelect id="inv-project" value={projectId} onChange={(_e, value) => { setProjectId(value); setPath(""); }}>
                            <FormSelectOption value="" label={t("Choose a project")} isPlaceholder />
                            {(projects.data?.projects ?? []).filter(project => !project.starter).map(project => <FormSelectOption key={project.id} value={project.id} label={project.name} />)}
                        </FormSelect>
                    </FormGroup>
                    <FormGroup label={t("Inventory file or directory")} isRequired fieldId="inv-path">
                        <PathInput id="inv-path" label={t("Inventory file or directory")} value={path} onChange={setPath} placeholder="inventories/production/hosts.yaml"
                            choices={inventoryChoices(files.data?.files ?? [], files.data?.directories ?? [])} />
                        <FormHelperText><HelperText><HelperTextItem>{t("Path inside the project: a file, a directory of sources, or the YAML file of an inventory plugin. Its group_vars and host_vars are used too.")}</HelperTextItem></HelperText></FormHelperText>
                    </FormGroup>
                </>
            )}
            <FormGroup label={t("Machine credential")} fieldId="inv-machine">
                <FormSelect id="inv-machine" value={machineId} onChange={(_e, value) => setMachineId(value)}>
                    <FormSelectOption value="" label={t("None")} />
                    {machines.map(credential => <FormSelectOption key={credential.id} value={credential.id} label={credential.name} />)}
                </FormSelect>
                <FormHelperText><HelperText><HelperTextItem>{t("How to connect to its hosts when a job template or a check does not say; offered to ad-hoc commands.")}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
            <FormGroup label={t("Vault credential")} fieldId="inv-vault">
                <FormSelect id="inv-vault" value={vaultId} onChange={(_e, value) => setVaultId(value)}>
                    <FormSelectOption value="" label={t("None")} />
                    {vaults.map(credential => <FormSelectOption key={credential.id} value={credential.id} label={credential.name} />)}
                </FormSelect>
                <FormHelperText><HelperText><HelperTextItem>{t("Needed when the inventory's variables are encrypted with Ansible Vault.")}</HelperTextItem></HelperText></FormHelperText>
            </FormGroup>
            <SetOrderField sets={sets.data?.variable_sets ?? []} ids={setIds} onChange={setSetIds} fieldId="inv-varsets"
                help={t("Every job on the inventory takes them, in this order, a later one winning: runs before their template's sets, ad-hoc commands and checks. Its files use them by name, a secret variable too: {{example}}.", { example: 'ansible_password: "{{ lab_password }}"' })} />
        </FormModal>
    );
}

// From this many hosts up, the hosts of an inventory can be filtered.
const HOSTS_FILTERED = 10;

function Hosts({ id }: { id: string }) {
    const { t } = useTranslation();
    const detail = useLoad(() => call<Inventory>("inventory.get", { id }));
    const [search, setSearch] = useState("");
    const all = detail.data?.hosts ?? [];
    const found = all.filter(host => matchesInventoryHost(host, search));
    const paged = usePaged("inventory-hosts", found, search);
    if (detail.error) return <Alert variant="danger" isInline title={detail.error.message} />;
    if (!detail.data) return null;
    if (detail.data.parse_error) {
        return (
            <Alert variant="danger" isInline title={t("Ansible could not read this inventory")}>
                <pre style={{ whiteSpace: "pre-wrap" }}>{detail.data.parse_error}</pre>
            </Alert>
        );
    }
    return (
        <>
            {all.length >= HOSTS_FILTERED && (
                <Flex gap={{ default: "gapMd" }} alignItems={{ default: "alignItemsCenter" }} style={{ marginBlockEnd: "0.5rem" }}>
                    <FlexItem style={{ width: "18rem" }}>
                        <SearchInput aria-label={t("Filter hosts")} placeholder={t("Name, address, group…")} value={search}
                            onChange={(_e, value) => setSearch(value)} onClear={() => setSearch("")} />
                    </FlexItem>
                    {search.trim() && <Content component="small">{t("Shown: {{shown}} of {{total}}", { shown: found.length, total: all.length })}</Content>}
                </Flex>
            )}
            {paged.pages("top")}
            <Table variant="compact" borders={false} aria-label={t("Hosts")}>
                <Thead><Tr><Th>{t("Host")}</Th><Th>{t("Address")}</Th><Th>{t("Groups")}</Th></Tr></Thead>
                <Tbody>
                    {paged.items.map(host => (
                        <Tr key={host.name}>
                            <Td>{host.name}</Td>
                            <Td>{host.address}</Td>
                            <Td>{host.groups.map(group => <Label key={group} isCompact style={{ marginInlineEnd: "0.25rem" }}>{group}</Label>)}</Td>
                        </Tr>
                    ))}
                </Tbody>
            </Table>
            {paged.pages("bottom")}
        </>
    );
}

export function InventoriesPage() {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const list = useLoad(() => call<{ inventories: Inventory[] }>("inventory.list"));
    const [creating, setCreating] = useState(false);
    const [editing, setEditing] = useState<Inventory | null>(null);
    const [deleting, setDeleting] = useState<Inventory | null>(null);
    const [duplicating, setDuplicating] = useState<Inventory | null>(null);
    const [probing, setProbing] = useState<Inventory | null>(null);
    const [marking, setMarking] = useState<Inventory | null>(null);
    const [expanded, setExpanded] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    // Reading an inventory is a job: poll for a while after asking for one.
    const [waiting, setWaiting] = useState(0);
    usePolling(() => { setWaiting(count => count - 1); list.reload(); }, 2000, waiting > 0);

    async function act(action: () => Promise<unknown>) {
        setError(null);
        try {
            await action();
        } catch (ex) {
            setError(message(ex));
        }
    }

    const refresh = () => { list.reload(); setWaiting(8); };
    const saved = (problem: string | null) => {
        refresh();
        setError(problem === null ? null : t("The inventory was saved, but it could not be read: {{reason}}", { reason: problem }));
    };
    const read = (inventory: Inventory) => act(async () => { await call("inventory.parse", { id: inventory.id }); refresh(); });
    const edit = (inventory: Inventory) => act(async () => setEditing(await call<Inventory>("inventory.get", { id: inventory.id })));

    // A file inventory is found by its project's name too.
    const projects = useLoad(() => call<{ projects: Project[] }>("project.list").catch(() => ({ projects: [] as Project[] })));
    const projectName = (projectId: string) => projects.data?.projects.find(project => project.id === projectId)?.name ?? projectId;
    const filters = useListFilters("inventories", inventoryFacets);
    const all = list.data?.inventories ?? [];
    const shown = all.filter(inventory => filters.passes(inventory) && matchesInventory(inventory, filters.search, projectName));
    const paged = usePaged("inventories", shown, [filters.search, filters.selection]);
    const stateNames: Record<string, string> = {
        read: t("Read"), failed: t("Not readable"), unread: t("Not read yet"), starter: t("Starter"),
    };
    const ofProjects = foundValues(all, inventoryFacets[2]);
    const menus = [
        filters.menu(all, "kind", t("Source"), ["managed", "file"], kind => kind === "managed" ? t("Written here") : t("File of a project")),
        filters.menu(all, "state", t("State"), INVENTORY_STATES, state => stateNames[state]),
        ...(ofProjects.length > 0 ? [filters.menu(all, "project", t("Project"), ofProjects, projectName)] : []),
    ];

    return (
        <>
            <SectionHeader title={t("Inventories")}>
                {can("inventory.create") && <Button variant="primary" onClick={() => setCreating(true)}>{t("New inventory")}</Button>}
            </SectionHeader>
            {error && <Alert variant="danger" isInline title={error} style={{ marginBottom: "1rem" }} />}
            <ListState loaded={list} isEmpty={data => data.inventories.length === 0}
                emptyTitle={t("No inventories")}
                emptyBody={t("An inventory lists the nodes Ansible works on and their groups. It can be written here or be a file of a project.")}>
                {data => (
                    <>
                        <FilterBar search={filters.search} onSearch={filters.setSearch}
                            placeholder={t("Name, source, project…")} label={t("Filter inventories")}
                            menus={menus} selection={filters.selection} onSelection={filters.choose}
                            shown={shown.length} total={data.inventories.length} />
                        {shown.length === 0 ? (
                            <NothingMatches title={t("No inventory matches the filters")} onClearAll={filters.clearAll} />
                        ) : (
                            <>
                                {paged.pages("top")}
                                <Table variant="compact" aria-label={t("Inventories")}>
                                    <Thead>
                                        <Tr><Th screenReaderText={t("Show hosts")} /><Th>{t("Name")}</Th><Th>{t("Source")}</Th><Th>{t("Hosts")}</Th><Th>{t("Read")}</Th><Th screenReaderText={t("Actions")} /></Tr>
                                    </Thead>
                                    {paged.items.map((inventory, index) => (
                                        <Tbody key={inventory.id} isExpanded={expanded === inventory.id}>
                                            <Tr>
                                                <ExpandCell isExpanded={expanded === inventory.id} onToggle={() => setExpanded(expanded === inventory.id ? null : inventory.id)} />
                                                <Td dataLabel={t("Name")}>
                                                    {inventory.kind === "managed" && can("file.list")
                                                        ? <Button variant="link" isInline onClick={() => cockpit.location.go(["inventories", inventory.id])}>{inventory.name}</Button>
                                                        : inventory.name}
                                                    {inventory.starter && <StarterLabel />}
                                                </Td>
                                                <Td dataLabel={t("Source")}>
                                                    {inventory.kind === "managed"
                                                        ? (inventory.path ? t("Written here: {{path}}", { path: inventory.path }) : t("Written here"))
                                                        : inventory.path}
                                                </Td>
                                                <Td dataLabel={t("Hosts")}>
                                                    {inventory.parse_error ? t("Not readable") : inventory.parsed_at ? inventory.host_count : t("Not read yet")}
                                                </Td>
                                                <Td dataLabel={t("Read")}>{formatTime(inventory.parsed_at, i18n.language)}</Td>
                                                <Td isActionCell>
                                                    <ActionsColumn items={[
                                                        ...(inventory.kind === "managed" && can("file.list") ? [{ title: t("Files"), onClick: () => cockpit.location.go(["inventories", inventory.id]) }] : []),
                                                        ...(can("inventory.parse") ? [{ title: t("Read again"), onClick: () => read(inventory) }] : []),
                                                        ...(can("netscan.probe") && inventory.host_count > 0 ? [{ title: t("Probe the hosts"), onClick: () => setProbing(inventory) }] : []),
                                                        ...(can("inventory.update") ? [{ title: t("Edit"), onClick: () => edit(inventory) }] : []),
                                                        ...(inventory.kind === "managed" && can("inventory.duplicate") ? [{ title: t("Duplicate"), onClick: () => setDuplicating(inventory) }] : []),
                                                        ...(inventory.kind === "managed" && can("inventory.starter") ? [{ title: inventory.starter ? t("Use in runs again") : t("Use as starter"), onClick: () => setMarking(inventory) }] : []),
                                                        ...(can("inventory.delete") ? [{ title: t("Delete"), onClick: () => setDeleting(inventory) }] : []),
                                                    ]} />
                                                </Td>
                                            </Tr>
                                            <Tr isExpanded={expanded === inventory.id}>
                                                <Td colSpan={6}>
                                                    <ExpandableRowContent>
                                                        {expanded === inventory.id && <Hosts key={`${inventory.id}-${inventory.parsed_at}`} id={inventory.id} />}
                                                    </ExpandableRowContent>
                                                </Td>
                                            </Tr>
                                        </Tbody>
                                    ))}
                                </Table>
                                {paged.pages("bottom")}
                            </>
                        )}
                    </>
                )}
            </ListState>
            {probing && <ProbeModal inventory={probing} onClose={() => setProbing(null)} />}
            {creating && <InventoryModal onClose={() => setCreating(false)} onDone={saved} />}
            {editing && <InventoryModal inventory={editing} onClose={() => setEditing(null)} onDone={saved} />}
            {marking && (
                <StarterModal name={marking.name} starter={!marking.starter}
                    what={marking.starter
                        ? t("Templates, checks and commands can use it again, and it is no longer offered when an inventory is created. Its hosts come back in the list of hosts once it is read.")
                        : t("It is offered when an inventory is created, and its files are edited as before, but no template, check or command can use it, and its hosts leave the list of hosts, with what was gathered of them. It cannot be done while something uses it.")}
                    onConfirm={async () => { await call("inventory.starter", { id: marking.id, starter: !marking.starter }); setMarking(null); refresh(); }}
                    onClose={() => setMarking(null)} />
            )}
            {duplicating && (
                <DuplicateModal name={duplicating.name}
                    what={t("A new inventory written here begins with the files of this one, as they are now, without the record of their changes, and with its credentials and sets of variables. Templates and checks of this one are not copied.")}
                    onDuplicate={async name => { await call("inventory.duplicate", { id: duplicating.id, name }); setDuplicating(null); refresh(); }}
                    onClose={() => setDuplicating(null)} />
            )}
            {deleting && (
                <ConfirmDelete name={deleting.name} what={t("The inventory is deleted. Files of a project are not touched.")}
                    onDelete={async () => { await call("inventory.delete", { id: deleting.id }); setDeleting(null); list.reload(); }}
                    onClose={() => setDeleting(null)} />
            )}
        </>
    );
}
