import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox, Content, Flex, FlexItem, FormGroup, FormHelperText, FormSelect, FormSelectOption, Grid, GridItem, HelperText, HelperTextItem, Label, TextArea, TextInput } from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import cockpit from "cockpit";
import { answerSecret, call } from "../lib/fleet.ts";
import { useLoad, usePolling } from "../lib/hooks.ts";
import { useCan } from "../lib/session.tsx";
import { answerProblem, collectAnswers, draftProblem, fromDraft, initialAnswers, secretAnswers, toDraft } from "../lib/survey.ts";
import { playbookChoices } from "../lib/files.ts";
import { formatTime } from "../lib/format.ts";
import {
    allowedInventories, inventoriesByName, isTemplateGroupOpen, lastRunOf, outcomesByInventory, listTemplates, OUTCOMES, overrideFields, overridesOf, readTemplatesView, withoutTemplateFilters,
    withTemplateGroupsOpen, type Outcome, type TemplateGroup, type TemplateNames, type TemplateSort, type TemplatesView, type Trait,
} from "../lib/templates.ts";
import { rowInventory } from "../lib/listview.ts";
import type { ApprovalMode, Credential, Inventory, Overrides, Project, ProjectPaths, Run, Schedule, Template, TemplateRun, VariableSet } from "../lib/types.ts";
import { ApprovalModeField, ApprovalModeLabel } from "./ApprovalsPage.tsx";
import { parseVariables } from "../lib/variables.ts";
import { ExtraVariablesField, VariableSetsField } from "./VariablesPage.tsx";
import { AtTerminal, ConfirmDelete, FormModal, InventoryOutcomes, ListState, RunStatusLabel, SectionHeader, announceRun, openRun, isActiveRun, When } from "./common.tsx";
import { launchCommand } from "../lib/terminal.ts";
import { SurveyAnswers, SurveyEditor } from "./SurveyEditor.tsx";
import { PathInput } from "./PathInput.tsx";
import { MultiSearchSelect } from "./SearchSelect.tsx";
import { OverridesSection } from "./Overrides.tsx";
import { FilterChips, GroupByChoice, GroupRow, NothingMatches, useStoredView } from "./ListView.tsx";
import { ActionsColumn, Button, SearchInput } from "./pf.tsx";

const words = (text: string) => text.split(/[\s,]+/).filter(Boolean);

interface Choices {
    projects: Project[];
    inventories: Inventory[];
    credentials: Credential[];
    sets: VariableSet[];
}

function loadChoices(): Promise<Choices> {
    return Promise.all([
        call<{ projects: Project[] }>("project.list"),
        call<{ inventories: Inventory[] }>("inventory.list"),
        call<{ credentials: Credential[] }>("credential.list"),
        call<{ variable_sets: VariableSet[] }>("varset.list"),
    ]).then(([p, i, c, v]) => ({
        // A starter is used by no run: it is not offered.
        projects: p.projects.filter(one => !one.starter), inventories: i.inventories.filter(one => !one.starter),
        credentials: c.credentials, sets: v.variable_sets,
    }));
}

function TemplateModal({ template, choices, onClose, onDone }: { template?: Template; choices: Choices; onClose: () => void; onDone: () => void }) {
    const { t } = useTranslation();
    const [name, setName] = useState(template?.name ?? "");
    const [description, setDescription] = useState(template?.description ?? "");
    const [projectId, setProjectId] = useState(template?.project_id ?? "");
    const [playbook, setPlaybook] = useState(template?.playbook ?? "");
    const [inventoryId, setInventoryId] = useState(template?.inventory_id ?? "");
    const [otherIds, setOtherIds] = useState<string[]>(template?.inventory_ids ?? []);
    const [anyInventory, setAnyInventory] = useState(template?.any_inventory ?? false);
    const [machineId, setMachineId] = useState(template?.machine_credential_id ?? "");
    const [vaultIds, setVaultIds] = useState<string[]>(template?.vault_credential_ids ?? []);
    const [limit, setLimit] = useState(template?.limit_hosts ?? "");
    const [tags, setTags] = useState((template?.tags ?? []).join(", "));
    const [skipTags, setSkipTags] = useState((template?.skip_tags ?? []).join(", "));
    const [setIds, setSetIds] = useState<string[]>(template?.variable_set_ids ?? []);
    const [extraVars, setExtraVars] = useState(template && Object.keys(template.extra_vars).length ? JSON.stringify(template.extra_vars, null, 2) : "");
    const [forks, setForks] = useState(template?.forks ? String(template.forks) : "");
    const [verbosity, setVerbosity] = useState(String(template?.verbosity ?? 0));
    const [become, setBecome] = useState(template?.become ?? false);
    const [approval, setApproval] = useState<ApprovalMode>(template?.approval ?? "none");
    const [survey, setSurvey] = useState(() => (template?.survey ?? []).map(toDraft));
    const files = useLoad(() => projectId
        ? call<ProjectPaths>("project.files", { id: projectId }).catch(() => ({ files: [], directories: [] }))
        : Promise.resolve<ProjectPaths>({ files: [], directories: [] }), [projectId]);

    async function submit() {
        const vars = parseVariables(extraVars);
        if (vars === null) throw new Error(t("Extra variables must be a JSON object, for example {\"version\": \"1.2\"}."));
        const params = {
            name, description, project_id: projectId, playbook: playbook.trim(), inventory_id: inventoryId,
            inventory_ids: anyInventory ? [] : otherIds.filter(id => id !== inventoryId), any_inventory: anyInventory,
            machine_credential_id: machineId, vault_credential_ids: vaultIds,
            limit_hosts: limit.trim(), tags: words(tags), skip_tags: words(skipTags), extra_vars: vars, variable_set_ids: setIds,
            survey: survey.map(fromDraft),
            ...(forks ? { forks: Number(forks) } : {}), verbosity: Number(verbosity), become,
            approval,
        };
        await call(template ? "template.update" : "template.create", template ? { id: template.id, ...params } : params);
        onDone();
        onClose();
    }

    // Any inventory fits any project: a file of another project is copied
    // for the run with what stands beside it. Its project is named.
    const projectName = (id: string | null) => choices.projects.find(project => project.id === id)?.name ?? "";
    const inventories = choices.inventories.map(inventory => ({
        ...inventory,
        name: inventory.kind === "file" && inventory.project_id !== projectId
            ? t("{{name}} (from {{project}})", { name: inventory.name, project: projectName(inventory.project_id) })
            : inventory.name,
    }));
    const ofKind = (kind: string) => choices.credentials.filter(credential => credential.kind === kind);

    return (
        <FormModal title={template ? t("Edit job template") : t("New job template")} submitLabel={t("Save")} onSubmit={submit} onClose={onClose} guardClose
            isDisabled={!name.trim() || !projectId || !playbook.trim() || (!inventoryId && !anyInventory && !otherIds.length)
                || survey.some(draft => draftProblem(draft, survey))}>
            <FormGroup label={t("Name")} isRequired fieldId="tpl-name">
                <TextInput id="tpl-name" value={name} onChange={(_e, value) => setName(value)} isRequired />
            </FormGroup>
            <FormGroup label={t("Description")} fieldId="tpl-description">
                <TextArea id="tpl-description" value={description} onChange={(_e, value) => setDescription(value)} rows={3} resizeOrientation="vertical"
                    maxLength={2000} />
                <FormHelperText>
                    <HelperText>
                        <HelperTextItem>{t("What its roles do, what it needs, anything worth knowing before a launch. The assistant reads it too.")}</HelperTextItem>
                    </HelperText>
                </FormHelperText>
            </FormGroup>
            <Grid hasGutter md={6}>
                <GridItem>
                    <FormGroup label={t("Project")} isRequired fieldId="tpl-project">
                        <FormSelect id="tpl-project" value={projectId} onChange={(_e, value) => { setProjectId(value); setInventoryId(""); }}>
                            <FormSelectOption value="" label={t("Choose a project")} isPlaceholder />
                            {choices.projects.map(project => <FormSelectOption key={project.id} value={project.id} label={project.name} />)}
                        </FormSelect>
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Playbook")} isRequired fieldId="tpl-playbook">
                        <PathInput id="tpl-playbook" label={t("Playbook")} value={playbook} onChange={setPlaybook} placeholder="playbooks/site.yaml"
                            choices={playbookChoices(files.data?.files ?? [])} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Inventory")} fieldId="tpl-inventory">
                        <FormSelect id="tpl-inventory" value={inventoryId} onChange={(_e, value) => setInventoryId(value)}>
                            <FormSelectOption value="" label={t("None: chosen at each launch")} />
                            {inventories.map(inventory => <FormSelectOption key={inventory.id} value={inventory.id} label={inventory.name} />)}
                        </FormSelect>
                        {!inventoryId && (
                            <FormHelperText><HelperText><HelperTextItem variant={anyInventory || otherIds.length ? "default" : "warning"}>
                                {t("Whoever launches it chooses one of the inventories allowed below: allow some, or any.")}
                            </HelperTextItem></HelperText></FormHelperText>
                        )}
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Other inventories allowed at launch")} role="group" fieldId="tpl-inventories">
                        <Checkbox id="tpl-any-inventory" label={t("Any inventory")} isChecked={anyInventory} onChange={(_e, value) => setAnyInventory(value)} />
                        {!anyInventory && (
                            <MultiSearchSelect id="tpl-inventories" label={t("Other inventories allowed at launch")}
                                values={otherIds.filter(id => id !== inventoryId)} onChange={setOtherIds}
                                groups={[{ label: "", options: inventories.filter(inventory => inventory.id !== inventoryId)
                                    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
                                    .map(inventory => ({ id: inventory.id, label: inventory.name })) }]}
                                placeholder={t("Search inventories")} toggleLabel={t("Show the inventories")}
                                emptyText={t("No inventory matches what was typed")} />
                        )}
                        <FormHelperText><HelperText><HelperTextItem>{inventoryId
                            ? t("Whoever launches it may choose one of these instead of the inventory above, which is the default.")
                            : t("Whoever launches it chooses one of these.")}</HelperTextItem></HelperText></FormHelperText>
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Limit to hosts")} fieldId="tpl-limit">
                        <TextInput id="tpl-limit" value={limit} onChange={(_e, value) => setLimit(value)} placeholder="web*:!web03" />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Machine credential")} fieldId="tpl-machine">
                        <FormSelect id="tpl-machine" value={machineId} onChange={(_e, value) => setMachineId(value)}>
                            <FormSelectOption value="" label={t("The inventory's")} />
                            {ofKind("machine").map(credential => <FormSelectOption key={credential.id} value={credential.id} label={credential.name} />)}
                        </FormSelect>
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Vault credentials")} role="group" fieldId="tpl-vault">
                        {ofKind("vault").length === 0 && <span>{t("None defined")}</span>}
                        {ofKind("vault").map(credential => (
                            <Checkbox key={credential.id} id={`tpl-vault-${credential.id}`}
                                label={credential.vault_id ? `${credential.name} (${credential.vault_id})` : credential.name}
                                isChecked={vaultIds.includes(credential.id)}
                                onChange={(_e, checked) => setVaultIds(current => checked
                                    ? [...current, credential.id]
                                    : current.filter(id => id !== credential.id))} />
                        ))}
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Tags")} fieldId="tpl-tags">
                        <TextInput id="tpl-tags" value={tags} onChange={(_e, value) => setTags(value)} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Skip tags")} fieldId="tpl-skip">
                        <TextInput id="tpl-skip" value={skipTags} onChange={(_e, value) => setSkipTags(value)} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Hosts in parallel (forks)")} fieldId="tpl-forks">
                        <TextInput id="tpl-forks" type="number" min={1} value={forks} onChange={(_e, value) => setForks(value)} placeholder={t("Default")} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Output detail")} fieldId="tpl-verbosity">
                        <FormSelect id="tpl-verbosity" value={verbosity} onChange={(_e, value) => setVerbosity(value)}>
                            <FormSelectOption value="0" label={t("Normal")} />
                            <FormSelectOption value="1" label="-v" />
                            <FormSelectOption value="2" label="-vv" />
                            <FormSelectOption value="3" label="-vvv" />
                        </FormSelect>
                    </FormGroup>
                </GridItem>
            </Grid>
            <FormGroup fieldId="tpl-become">
                <Checkbox id="tpl-become" label={t("Run with privilege escalation (become)")} isChecked={become} onChange={(_e, value) => setBecome(value)} />
            </FormGroup>
            <ApprovalModeField id="tpl-approval" value={approval} onChange={setApproval} />
            <VariableSetsField sets={choices.sets} ids={setIds} onChange={setSetIds} own={extraVars}
                inventoryIds={choices.inventories.find(one => one.id === inventoryId)?.variable_set_ids ?? []} />
            <ExtraVariablesField id="tpl-vars" value={extraVars} onChange={setExtraVars} placeholder={'{\n  "version": "1.2"\n}'}
                help={t("A JSON object. Not for secrets: they would be stored in clear; they go among the secret variables of a set.")} />
            <SurveyEditor drafts={survey} onChange={setSurvey} />
        </FormModal>
    );
}

// limit: what the hosts are narrowed to at first, such as the host whose updates are applied.
// onLaunched: what shows the template's last run, to load again.
// inventory: the one chosen at first, such as the group the template was launched from.
export function LaunchModal({ template, limit: initialLimit = "", inventory: initialInventory, onClose, onLaunched }: {
    template: Template; limit?: string; inventory?: string; onClose: () => void; onLaunched?: () => void;
}) {
    const { t } = useTranslation();
    const [limit, setLimit] = useState(initialLimit);
    const several = template.any_inventory || template.inventory_ids.length > 0;
    const listed = useLoad(() => several
        ? call<{ inventories: Inventory[] }>("inventory.list").then(data => data.inventories.filter(one => !one.starter))
        : Promise.resolve<Inventory[]>([]), [several]);
    const allInventories = listed.data ?? [];
    const allowed = allowedInventories(template, allInventories.map(one => one.id));
    const [inventoryId, setInventoryId] = useState(initialInventory ?? template.inventory_id ?? "");
    const inventoryName = (id: string) => allInventories.find(one => one.id === id)?.name ?? "";
    const [check, setCheck] = useState(false);
    const [serial, setSerial] = useState(true);
    const [answers, setAnswers] = useState(() => initialAnswers(template.survey));
    const [fields, setFields] = useState(() => overrideFields(template));
    const overrides: Overrides = overridesOf(template, fields);

    async function submit() {
        const given: Record<string, unknown> = collectAnswers(template.survey, answers);
        // A secret goes to the helper that encrypts it; the launch carries a ticket.
        for (const [name, value] of Object.entries(secretAnswers(template.survey, answers)))
            given[name] = await answerSecret(value);
        const run = await call<Run>("run.start", {
            template_id: template.id, limit: limit.trim(), check, answers: given, serial, ...overrides,
            ...(inventoryId !== template.inventory_id ? { inventory_id: inventoryId } : {}),
        });
        announceRun(run.id, run.title, run.status);
        onLaunched?.();
        onClose();
    }

    // Where it goes, in sight: the default is chosen at first, and two clicks launch it.
    const on = several && inventoryId ? inventoryName(inventoryId) : "";
    return (
        <FormModal title={on ? t("Launch {{name}} on {{inventory}}", { name: template.name, inventory: on }) : t("Launch {{name}}", { name: template.name })}
            submitLabel={check ? t("Launch dry run") : t("Launch")} onSubmit={submit} onClose={onClose}
            isDisabled={!inventoryId || template.survey.some(field => answerProblem(field, answers[field.name]))}>
            {template.description && <Content component="p" style={{ whiteSpace: "pre-wrap" }}>{template.description}</Content>}
            {several && (
                <FormGroup label={t("Inventory")} isRequired={template.inventory_id === null} fieldId="launch-inventory">
                    <FormSelect id="launch-inventory" value={inventoryId} onChange={(_e, value) => setInventoryId(value)}>
                        {!inventoryId && <FormSelectOption value="" label={t("Choose an inventory")} isPlaceholder />}
                        {allowed.map(id => <FormSelectOption key={id} value={id}
                            label={id === template.inventory_id ? t("{{name}} (default)", { name: inventoryName(id) }) : inventoryName(id)} />)}
                    </FormSelect>
                </FormGroup>
            )}
            <SurveyAnswers survey={template.survey} answers={answers} onChange={setAnswers} />
            <FormGroup label={t("Limit to hosts")} fieldId="launch-limit">
                <TextInput id="launch-limit" value={limit} onChange={(_e, value) => setLimit(value)} placeholder={template.limit_hosts || "web01,web02"} />
                <FormHelperText>
                    <HelperText>
                        <HelperTextItem>
                            {template.limit_hosts
                                ? t("Narrows the template's own limit ({{limit}}); it cannot widen it.", { limit: template.limit_hosts })
                                : t("Empty means every host the playbook targets.")}
                        </HelperTextItem>
                    </HelperText>
                </FormHelperText>
            </FormGroup>
            <FormGroup fieldId="launch-check">
                <Checkbox id="launch-check" label={t("Dry run: show what would change, change nothing")} isChecked={check} onChange={(_e, value) => setCheck(value)} />
            </FormGroup>
            <FormGroup fieldId="launch-serial">
                <Checkbox id="launch-serial" label={t("Start after the runs already launched on this inventory")} isChecked={serial} onChange={(_e, value) => setSerial(value)}
                    description={t("It waits in the queue while another run is running on the inventory, or one launched before it is queued there, whatever their outcome.")} />
            </FormGroup>
            <OverridesSection id="launch" template={template} fields={fields} onChange={setFields} />
            <AtTerminal text={launchCommand(template.name, collectAnswers(template.survey, answers), limit, check, serial, overrides,
                inventoryId !== template.inventory_id ? inventoryName(inventoryId) : "")} />
        </FormModal>
    );
}

// The outcomes of a last run, as the filters and the groups of lists name them.
export function useOutcomeNames(): Record<Outcome, string> {
    const { t } = useTranslation();
    return {
        failed: t("Last run failed"), warning: t("Last run with warnings"), active: t("Last run under way"), canceled: t("Last run canceled"),
        successful: t("Last run successful"), never: t("Never launched"),
    };
}

interface Listed {
    templates: Template[];
    schedules: Schedule[];
    projects: Project[];
    inventories: Inventory[];
}

function loadListed(): Promise<Listed> {
    return Promise.all([
        call<{ templates: Template[] }>("template.list"),
        call<{ schedules: Schedule[] }>("schedule.list"),
        call<{ projects: Project[] }>("project.list"),
        call<{ inventories: Inventory[] }>("inventory.list"),
    ]).then(([templates, schedules, projects, inventories]) => ({
        templates: templates.templates, schedules: schedules.schedules, projects: projects.projects, inventories: inventories.inventories,
    }));
}

// The filters and the grouping above the list of templates.
function TemplatesToolbar({ view, onChange, projects, inventories, groups, shown, total }: {
    view: TemplatesView;
    onChange: (view: TemplatesView) => void;
    // Those that some template uses.
    projects: { id: string; name: string }[];
    inventories: { id: string; name: string }[];
    groups: TemplateGroup[];
    shown: number;
    total: number;
}) {
    const { t } = useTranslation();
    const outcomeNames = useOutcomeNames();
    const set = (change: Partial<TemplatesView>) => onChange({ ...view, ...change });
    const traitNames: Record<Exclude<Trait, "">, string> = {
        approval: t("With approval"), survey: t("With questions"), scheduled: t("Scheduled"), unscheduled: t("Not scheduled"),
    };
    const nameIn = (items: { id: string; name: string }[], id: string) => items.find(item => item.id === id)?.name ?? "";
    const allOpen = groups.every(group => isTemplateGroupOpen(view, group));
    const chip = (key: string, text: string, clear: Partial<TemplatesView>) => ({ key, text, onClear: () => set(clear) });
    const chips = [
        ...(view.search.trim() ? [chip("search", t("Text: {{text}}", { text: view.search.trim() }), { search: "" })] : []),
        ...(view.project ? [chip("project", t("Project: {{value}}", { value: nameIn(projects, view.project) }), { project: "" })] : []),
        ...(view.inventory ? [chip("inventory", t("Inventory: {{value}}", { value: nameIn(inventories, view.inventory) }), { inventory: "" })] : []),
        ...(view.trait ? [chip("trait", traitNames[view.trait], { trait: "" })] : []),
        ...(view.outcome ? [chip("outcome", outcomeNames[view.outcome], { outcome: "" })] : []),
    ];

    return (
        <div style={{ marginBlockEnd: "1rem" }}>
            <Flex gap={{ default: "gapSm" }} alignItems={{ default: "alignItemsCenter" }}>
                <FlexItem style={{ width: "18rem" }}>
                    <SearchInput aria-label={t("Filter job templates")} placeholder={t("Name, description, playbook, project, inventory, tag…")} value={view.search}
                        onChange={(_e, value) => set({ search: value })} onClear={() => set({ search: "" })} />
                </FlexItem>
                {projects.length > 1 && (
                    <FlexItem style={{ width: "12rem" }}>
                        <FormSelect aria-label={t("Project")} value={view.project} onChange={(_e, value) => set({ project: value })}>
                            <FormSelectOption value="" label={t("Every project")} />
                            {projects.map(item => <FormSelectOption key={item.id} value={item.id} label={item.name} />)}
                        </FormSelect>
                    </FlexItem>
                )}
                {inventories.length > 1 && (
                    <FlexItem style={{ width: "12rem" }}>
                        <FormSelect aria-label={t("Inventory")} value={view.inventory} onChange={(_e, value) => set({ inventory: value })}>
                            <FormSelectOption value="" label={t("Every inventory")} />
                            {inventories.map(item => <FormSelectOption key={item.id} value={item.id} label={item.name} />)}
                        </FormSelect>
                    </FlexItem>
                )}
                <FlexItem style={{ width: "12rem" }}>
                    <FormSelect aria-label={t("Filter by feature")} value={view.trait} onChange={(_e, value) => set({ trait: value as Trait })}>
                        <FormSelectOption value="" label={t("Any feature")} />
                        {Object.entries(traitNames).map(([value, label]) => <FormSelectOption key={value} value={value} label={label} />)}
                    </FormSelect>
                </FlexItem>
                <FlexItem style={{ width: "13rem" }}>
                    <FormSelect aria-label={t("Filter by last run")} value={view.outcome} onChange={(_e, value) => set({ outcome: value as TemplatesView["outcome"] })}>
                        <FormSelectOption value="" label={t("Any outcome")} />
                        {OUTCOMES.map(item => <FormSelectOption key={item} value={item} label={outcomeNames[item]} />)}
                    </FormSelect>
                </FlexItem>
                <GroupByChoice id="tpl-group-by" value={view.groupBy} onChange={groupBy => set({ groupBy })}
                    options={[["project", t("Project")], ["inventory", t("Inventory")], ["outcome", t("Last run")], ["none", t("No grouping")]]}
                    groups={groups.length} allOpen={allOpen} onToggleAll={() => onChange(withTemplateGroupsOpen(view, groups, !allOpen))} />
            </Flex>
            <FilterChips chips={chips} onClearAll={() => onChange(withoutTemplateFilters(view))} shown={shown} total={total} />
        </div>
    );
}

export function TemplatesPage() {
    const { t, i18n } = useTranslation();
    const can = useCan();
    const outcomeNames = useOutcomeNames();
    const [stored, setView] = useStoredView("templates-view", readTemplatesView);
    const list = useLoad(loadListed);
    const choices = useLoad(loadChoices);
    const [creating, setCreating] = useState(false);
    const [editing, setEditing] = useState<Template | null>(null);
    const [launching, setLaunching] = useState<{ template: Template; inventory?: string } | null>(null);
    const [deleting, setDeleting] = useState<Template | null>(null);

    function reload() {
        list.reload();
    }
    // A last run not over yet, on any inventory, is followed, so that its outcome shows.
    usePolling(list.reload, 3000, list.data?.templates.some(item => Object.values(item.last_runs ?? {}).concat(item.last_run ?? [])
        .some(run => isActiveRun(run.status))) ?? false);

    return (
        <>
            <SectionHeader title={t("Job templates")}>
                {can("template.create") && (
                    <Button variant="primary" onClick={() => setCreating(true)} isDisabled={!choices.data}>{t("New job template")}</Button>
                )}
            </SectionHeader>
            <ListState loaded={list} isEmpty={data => data.templates.length === 0}
                emptyTitle={t("No job templates")}
                emptyBody={t("A job template puts together a playbook, an inventory and the credentials to run it. Once defined, it is launched with one click.")}>
                {data => {
                    const projectName = new Map(data.projects.map(item => [item.id, item.name]));
                    const inventoryName = new Map(data.inventories.map(item => [item.id, item.name]));
                    const scheduleCount = new Map<string, number>();
                    for (const { template_id: id } of data.schedules)
                        if (id) scheduleCount.set(id, (scheduleCount.get(id) ?? 0) + 1);
                    const names: TemplateNames = {
                        project: id => projectName.get(id) ?? "",
                        inventory: id => inventoryName.get(id) ?? "",
                        schedules: id => scheduleCount.get(id) ?? 0,
                        inventories: data.inventories.filter(item => !item.starter).map(item => item.id),
                    };
                    const used = (ids: string[], name: (id: string) => string) => [...new Set(ids)]
                        .map(id => ({ id, name: name(id) })).sort((a, b) => a.name.localeCompare(b.name));
                    const projects = used(data.templates.map(item => item.project_id), names.project);
                    const inventories = used(data.templates.flatMap(item => allowedInventories(item, names.inventories)), names.inventory);
                    // A stored project or inventory that no template uses any more is not a
                    // filter, nor is the only one, whose select is not shown.
                    const view = {
                        ...stored,
                        project: projects.length > 1 && projects.some(item => item.id === stored.project) ? stored.project : "",
                        inventory: inventories.length > 1 && inventories.some(item => item.id === stored.inventory) ? stored.inventory : "",
                    };
                    const { groups, shown } = listTemplates(data.templates, view, names);
                    const grouped = view.groupBy !== "none";
                    const width = grouped ? 8 : 7;
                    const columns: TemplateSort[] = ["name", "project", "inventory", "last_run"];
                    const sortBy = (column: TemplateSort) => ({
                        columnIndex: columns.indexOf(column),
                        sortBy: { index: columns.indexOf(view.sort), direction: view.descending ? "desc" as const : "asc" as const },
                        onSort: (_e: unknown, _index: number, direction: "asc" | "desc") => setView({ ...view, sort: column, descending: direction === "desc" }),
                    });
                    const title = (group: TemplateGroup) => view.groupBy === "outcome" ? outcomeNames[group.key as Outcome] : group.name;

                    const runLink = (run: TemplateRun) => (
                        <Button variant="link" isInline onClick={() => openRun(run.id)}>
                            <span className="pf-v6-u-text-nowrap"><RunStatusLabel status={run.status} warnings={run.warnings} /> <When inline seconds={run.created_at} /></span>
                        </Button>
                    );
                    // Under an inventory, or filtered on one, the last run there, or the last elsewhere, muted;
                    // otherwise the last on any, with its inventory if not the one of the column, and
                    // of one allowed on several the last on each.
                    const lastRunCell = (template: Template, where?: string) => {
                        const run = lastRunOf(template, where);
                        const any = template.last_run;
                        if (where !== undefined && !run && any) {
                            const deleted = t("an inventory deleted");
                            return (
                                <div>
                                    {t("Never here")}
                                    <div className="pf-v6-u-font-size-sm pf-v6-u-text-color-subtle">
                                        {t("Last on {{inventory}}:", { inventory: names.inventory(any.inventory_id ?? "") || deleted })} {runLink(any)}
                                    </div>
                                </div>
                            );
                        }
                        const each = where === undefined ? inventoriesByName(template, names.inventories, names.inventory) : [];
                        const outcomes = each.length > 1 && <InventoryOutcomes outcomes={outcomesByInventory(template.last_runs, each)} name={names.inventory} />;
                        if (!run) return <div>{t("Never")}{outcomes}</div>;
                        const elsewhere = where === undefined && run.inventory_id !== null && run.inventory_id !== template.inventory_id
                            && names.inventory(run.inventory_id);
                        return (
                            <div>
                                {runLink(run)}
                                {elsewhere && <span className="pf-v6-u-text-color-subtle"> · {elsewhere}</span>}
                                {outcomes}
                            </div>
                        );
                    };

                    // where: the inventory it is listed under or the list is filtered on, if any (rowInventory).
                    const row = (template: Template, open: boolean, where?: string) => {
                        const count = names.schedules(template.id);
                        const allowed = allowedInventories(template, names.inventories).length;
                        // Of one inventory, or by its default: the others; with no default, all of them.
                        const others = where || template.inventory_id !== null ? allowed - 1 : 0;
                        return (
                            <Tr key={template.id} isHidden={grouped && !open}>
                                {grouped && <Td />}
                                <Td dataLabel={t("Name")}>
                                    {/* One block: on a narrow screen the cell is a grid, which would stretch each label. */}
                                    <div>
                                        {template.name}
                                        <Flex gap={{ default: "gapXs" }} style={{ display: "inline-flex", marginInlineStart: "0.5rem" }}>
                                            <ApprovalModeLabel mode={template.approval} />
                                            {template.survey.length > 0 && <Label isCompact color="blue">{t("Questions")}</Label>}
                                            {template.become && <Label isCompact color="grey">{t("become")}</Label>}
                                        </Flex>
                                        {/* Two lines at most here; the whole in the launch dialog. */}
                                        {template.description && (
                                            <Content component="small" title={template.description}
                                                style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden", whiteSpace: "pre-wrap" }}>
                                                {template.description}
                                            </Content>
                                        )}
                                    </div>
                                </Td>
                                <Td dataLabel={t("Project")}>{names.project(template.project_id)}</Td>
                                <Td dataLabel={t("Playbook")}><code>{template.playbook}</code></Td>
                                <Td dataLabel={t("Inventory")}>
                                    <div>
                                        {where || template.inventory_id !== null
                                            ? names.inventory(where ?? template.inventory_id!)
                                            : <span className="pf-v6-u-text-color-subtle">{t("inventories_choice_count", { count: allowed })}</span>}
                                        {others > 0 && <Label isCompact color="grey" style={{ marginInlineStart: "0.5rem" }}>{t("inventories_others_count", { count: others })}</Label>}
                                    </div>
                                </Td>
                                <Td dataLabel={t("Last run")}>{lastRunCell(template, where)}</Td>
                                <Td dataLabel={t("Schedules")}>
                                    {count > 0 && <Button variant="link" isInline onClick={() => cockpit.location.go(["schedules"])}>{count}</Button>}
                                </Td>
                                <Td isActionCell>
                                    <Flex gap={{ default: "gapSm" }} flexWrap={{ default: "nowrap" }} justifyContent={{ default: "justifyContentFlexEnd" }}>
                                        {can("run.start") && <Button variant="secondary" size="sm" onClick={() => setLaunching({ template, inventory: where })}>{t("Launch")}</Button>}
                                        {can("template.update") && (
                                            <ActionsColumn items={[
                                                { title: t("Edit"), onClick: () => setEditing(template), isDisabled: !choices.data },
                                                { title: t("Delete"), onClick: () => setDeleting(template) },
                                            ]} />
                                        )}
                                    </Flex>
                                </Td>
                            </Tr>
                        );
                    };

                    return (
                        <>
                            <TemplatesToolbar view={view} onChange={setView} projects={projects} inventories={inventories} groups={groups}
                                shown={shown} total={data.templates.length} />
                            {shown === 0 ? (
                                <NothingMatches title={t("No job template matches the filters")} onClearAll={() => setView(withoutTemplateFilters(view))} />
                            ) : (
                                <Table variant="compact" aria-label={t("Job templates")}>
                                    <Thead>
                                        <Tr>
                                            {grouped && <Th screenReaderText={t("Group")} />}
                                            <Th sort={sortBy("name")}>{t("Name")}</Th><Th sort={sortBy("project")}>{t("Project")}</Th><Th>{t("Playbook")}</Th>
                                            <Th sort={sortBy("inventory")}>{t("Inventory")}</Th><Th sort={sortBy("last_run")}>{t("Last run")}</Th><Th modifier="fitContent">{t("Schedules")}</Th>
                                            <Th screenReaderText={t("Actions")} />
                                        </Tr>
                                    </Thead>
                                    {grouped ? groups.map(group => {
                                        const open = isTemplateGroupOpen(view, group);
                                        return (
                                            <Tbody key={group.key} isExpanded={open}>
                                                <GroupRow title={title(group)} count={t("templates_count", { count: group.items.length })} open={open} width={width}
                                                    onToggle={() => setView(withTemplateGroupsOpen(view, [group], !open))} />
                                                {group.items.map(template => row(template, open, rowInventory(view, group.key)))}
                                            </Tbody>
                                        );
                                    }) : <Tbody>{groups[0].items.map(template => row(template, true, rowInventory(view, "")))}</Tbody>}
                                </Table>
                            )}
                        </>
                    );
                }}
            </ListState>
            {creating && choices.data && <TemplateModal choices={choices.data} onClose={() => setCreating(false)} onDone={reload} />}
            {editing && choices.data && <TemplateModal template={editing} choices={choices.data} onClose={() => setEditing(null)} onDone={reload} />}
            {launching && <LaunchModal template={launching.template} inventory={launching.inventory} onClose={() => setLaunching(null)} onLaunched={reload} />}
            {deleting && (
                <ConfirmDelete name={deleting.name} what={t("The job template is deleted. Its past runs stay in the history.")}
                    onDelete={async () => { await call("template.delete", { id: deleting.id }); setDeleting(null); reload(); }}
                    onClose={() => setDeleting(null)} />
            )}
        </>
    );
}
