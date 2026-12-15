import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { ExpandableSection, FormGroup, FormSelect, FormSelectOption, Grid, GridItem, HelperText, HelperTextItem, TextInput } from "@patternfly/react-core";
import { overridesOf, type OverrideFields } from "../lib/templates.ts";
import { replacedValues, type WorkflowValueFields, type WorkflowValues } from "../lib/workflow.ts";
import type { Template } from "../lib/types.ts";

// Tags, tags to skip, forks and output detail of a launch or a schedule: the
// template's at first; what differs from them replaces them.
export function OverridesSection({ id, template, fields, onChange }: {
    id: string; template: Template | undefined; fields: OverrideFields; onChange: (fields: OverrideFields) => void;
}) {
    const { t } = useTranslation();
    const replaced = Object.keys(overridesOf(template, fields)).length;
    const [open, setOpen] = useState(replaced > 0);
    const set = (key: keyof OverrideFields) => (_e: unknown, value: string) => onChange({ ...fields, [key]: value });
    return (
        <ExpandableSection isExpanded={open} onToggle={(_e, value) => setOpen(value)}
            toggleText={replaced ? t("replaced_values_count", { count: replaced }) : t("Values of the template")}>
            <Grid hasGutter md={6}>
                <GridItem>
                    <FormGroup label={t("Tags")} fieldId={`${id}-tags`}>
                        <TextInput id={`${id}-tags`} value={fields.tags} onChange={set("tags")} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Skip tags")} fieldId={`${id}-skip`}>
                        <TextInput id={`${id}-skip`} value={fields.skipTags} onChange={set("skipTags")} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Hosts in parallel (forks)")} fieldId={`${id}-forks`}>
                        <TextInput id={`${id}-forks`} type="number" min={1} value={fields.forks} onChange={set("forks")} placeholder={t("Default")} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Output detail")} fieldId={`${id}-verbosity`}>
                        <FormSelect id={`${id}-verbosity`} value={fields.verbosity} onChange={set("verbosity")}>
                            <FormSelectOption value="0" label={t("Normal")} />
                            <FormSelectOption value="1" label="-v" />
                            <FormSelectOption value="2" label="-vv" />
                            <FormSelectOption value="3" label="-vvv" />
                            {fields.verbosity === "4" && <FormSelectOption value="4" label="-vvvv" />}
                        </FormSelect>
                    </FormGroup>
                </GridItem>
            </Grid>
            <HelperText>
                <HelperTextItem>{t("They start as the template's: what you change replaces them here only, and the template stays as it is.")}</HelperTextItem>
            </HelperText>
        </ExpandableSection>
    );
}

// Forks, output detail and limit of a whole workflow. In its form (no
// workflow given) empty fields leave each template's; at a launch or in a
// schedule they start as the workflow's, and what differs replaces them.
export function WorkflowValuesFields({ id, workflow, fields, onChange, kept = [] }: {
    id: string; workflow?: WorkflowValues; fields: WorkflowValueFields; onChange: (fields: WorkflowValueFields) => void;
    // The names of the steps with forks or output detail of their own.
    kept?: string[];
}) {
    const { t } = useTranslation();
    const set = (key: keyof WorkflowValueFields) => (_e: unknown, value: string) => onChange({ ...fields, [key]: value });
    // At a launch, empty is the workflow's: offered only when it has none.
    const inherit = !workflow || workflow.verbosity === null;
    return (
        <>
            <Grid hasGutter md={4}>
                <GridItem>
                    <FormGroup label={t("Hosts in parallel (forks)")} fieldId={`${id}-forks`}>
                        <TextInput id={`${id}-forks`} type="number" min={1} value={fields.forks} onChange={set("forks")}
                            placeholder={workflow?.forks ? String(workflow.forks) : t("Each template's")} />
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Output detail")} fieldId={`${id}-verbosity`}>
                        <FormSelect id={`${id}-verbosity`} value={fields.verbosity} onChange={set("verbosity")}>
                            {inherit && <FormSelectOption value="" label={t("Each template's")} />}
                            <FormSelectOption value="0" label={t("Normal")} />
                            <FormSelectOption value="1" label="-v" />
                            <FormSelectOption value="2" label="-vv" />
                            <FormSelectOption value="3" label="-vvv" />
                            <FormSelectOption value="4" label="-vvvv" />
                        </FormSelect>
                    </FormGroup>
                </GridItem>
                <GridItem>
                    <FormGroup label={t("Limit to hosts")} fieldId={`${id}-limit`}>
                        <TextInput id={`${id}-limit`} value={fields.limit} onChange={set("limit")} placeholder="lab1,pc01" />
                    </FormGroup>
                </GridItem>
            </Grid>
            <HelperText>
                <HelperTextItem>
                    {workflow
                        ? t("They start as the workflow's: what you change replaces them here only. The limit narrows the hosts of every step, as the step's and the template's do, but those of a step that ignores it.")
                        : t("For every step that has none of its own, in place of its job template's; empty, the template's. The limit narrows the hosts of every step, as the step's and the template's do, but those of a step that ignores it. A launch may change them.")}
                </HelperTextItem>
                {kept.length > 0 && <HelperTextItem>{t("Steps with forks or output detail of their own keep them: {{steps}}.", { steps: kept.join(", ") })}</HelperTextItem>}
            </HelperText>
        </>
    );
}

// The same at a launch, folded: what is replaced counted on its toggle.
export function WorkflowValuesSection({ id, workflow, fields, onChange, kept }: {
    id: string; workflow: WorkflowValues; fields: WorkflowValueFields; onChange: (fields: WorkflowValueFields) => void;
    kept?: string[];
}) {
    const { t } = useTranslation();
    const replaced = Object.keys(replacedValues(workflow, fields)).length;
    const [open, setOpen] = useState(replaced > 0);
    return (
        <ExpandableSection isExpanded={open} onToggle={(_e, value) => setOpen(value)}
            toggleText={replaced ? t("workflow_values_count", { count: replaced }) : t("Values of the workflow")}>
            <WorkflowValuesFields id={id} workflow={workflow} fields={fields} onChange={onChange} kept={kept} />
        </ExpandableSection>
    );
}
