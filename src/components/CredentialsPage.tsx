import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox, FormGroup, FormHelperText, FormSelect, FormSelectOption, HelperText, HelperTextItem, Label, TextArea, TextInput } from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { call, deleteSecret, setSecret } from "../lib/fleet.ts";
import { useLoad } from "../lib/hooks.ts";
import { useCan } from "../lib/session.tsx";
import type { Credential, CredentialKind } from "../lib/types.ts";
import { credentialFacets, matchesCredential } from "../lib/resources.ts";
import { ConfirmDelete, FormModal, ListState, SecretInput, SectionHeader } from "./common.tsx";
import { FilterBar, NothingMatches, useListFilters, usePaged } from "./ListView.tsx";
import { ActionsColumn, Button } from "./pf.tsx";

const FIELDS: Record<CredentialKind, string[]> = {
    machine: ["private_key", "key_passphrase", "password", "become_password"],
    vault: ["vault_password"],
    source: ["private_key", "key_passphrase", "token"],
};

function useLabels() {
    const { t } = useTranslation();
    return {
        kinds: {
            machine: t("Machine (SSH login)"),
            vault: t("Ansible Vault"),
            source: t("Source control (git)"),
        } as Record<CredentialKind, string>,
        fields: {
            private_key: t("SSH private key"),
            key_passphrase: t("Passphrase of the private key"),
            password: t("Password"),
            become_password: t("Privilege escalation password"),
            vault_password: t("Vault password"),
            token: t("Access token"),
        } as Record<string, string>,
    };
}

// Secret inputs: empty means "leave as it is"; one already set may be
// marked to be removed instead.
function SecretFields({ kind, values, onChange, existing, removed, onRemove }: {
    kind: CredentialKind;
    values: Record<string, string>;
    onChange: (field: string, value: string) => void;
    existing?: Record<string, boolean>;
    removed?: Set<string>;
    onRemove?: (field: string, remove: boolean) => void;
}) {
    const { t } = useTranslation();
    const { fields } = useLabels();
    return (
        <>
            {FIELDS[kind].map(field => (
                <FormGroup key={field} label={fields[field]} fieldId={`cred-${field}`}>
                    {field === "private_key"
                        ? <TextArea id={`cred-${field}`} value={values[field] ?? ""} rows={4} resizeOrientation="vertical"
                            onChange={(_e, value) => onChange(field, value)} spellCheck={false} isDisabled={removed?.has(field)}
                            style={{ fontFamily: "var(--pf-t--global--font--family--mono)" }} />
                        : <SecretInput id={`cred-${field}`} isDisabled={removed?.has(field)}
                            value={values[field] ?? ""} onChange={(_e, value) => onChange(field, value)} />}
                    {existing?.[field] && (
                        <FormHelperText>
                            <HelperText><HelperTextItem>
                                {removed?.has(field) ? t("Removed when you save.") : t("Already set. Leave empty to keep it.")}
                            </HelperTextItem></HelperText>
                        </FormHelperText>
                    )}
                    {existing?.[field] && onRemove && (
                        <Checkbox id={`cred-${field}-remove`} label={t("Remove it")} isChecked={removed?.has(field) ?? false}
                            onChange={(_e, checked) => onRemove(field, checked)} />
                    )}
                </FormGroup>
            ))}
        </>
    );
}

async function storeSecrets(credential: Credential, values: Record<string, string>) {
    for (const [field, value] of Object.entries(values)) {
        if (!value) continue;
        // A private key file must end with a newline or ssh rejects it.
        const text = field === "private_key" && !value.endsWith("\n") ? `${value}\n` : value;
        await setSecret(credential.secret_names[field], text);
    }
}

// Creates a credential, or edits one: its name and plain fields, and any
// secret typed in. The type of an existing credential cannot change.
function CredentialModal({ credential, onClose, onDone }: { credential?: Credential; onClose: () => void; onDone: () => void }) {
    const { t } = useTranslation();
    const { kinds } = useLabels();
    const [name, setName] = useState(credential?.name ?? "");
    const [kind, setKind] = useState<CredentialKind>(credential?.kind ?? "machine");
    const [username, setUsername] = useState(credential?.username ?? "");
    const [vaultId, setVaultId] = useState(credential?.vault_id ?? "");
    const [secrets, setSecrets] = useState<Record<string, string>>({});
    const [removed, setRemoved] = useState<Set<string>>(new Set());

    // Made by a first try whose secrets then failed: a second try updates it.
    const made = useRef<Credential | undefined>(credential);

    async function submit() {
        const params = { name, username, vault_id: vaultId };
        const saved = made.current
            ? await call<Credential>("credential.update", { id: made.current.id, ...params })
            : await call<Credential>("credential.create", { kind, ...params });
        made.current = saved;
        try {
            for (const field of removed) {
                if (saved.secrets[field]) await deleteSecret(saved.secret_names[field]);
            }
            await storeSecrets(saved, secrets);
        } finally {
            onDone();
        }
        onClose();
    }

    return (
        <FormModal title={credential ? t("Edit credential") : t("New credential")} submitLabel={credential ? t("Save") : t("Create")}
            onSubmit={submit} onClose={onClose} guardClose isDisabled={!name.trim()}>
            <FormGroup label={t("Name")} isRequired fieldId="cred-name">
                <TextInput id="cred-name" value={name} onChange={(_e, value) => setName(value)} isRequired />
            </FormGroup>
            <FormGroup label={t("Type")} fieldId="cred-kind">
                <FormSelect id="cred-kind" value={kind} isDisabled={!!credential}
                    onChange={(_e, value) => { setKind(value as CredentialKind); setSecrets({}); }}>
                    {(Object.keys(kinds) as CredentialKind[]).map(key => <FormSelectOption key={key} value={key} label={kinds[key]} />)}
                </FormSelect>
            </FormGroup>
            {kind === "vault" ? (
                <FormGroup label={t("Vault identifier")} fieldId="cred-vault-id">
                    <TextInput id="cred-vault-id" value={vaultId} onChange={(_e, value) => setVaultId(value)} autoComplete="off" />
                    <FormHelperText><HelperText><HelperTextItem>{t("The label the data was encrypted with (ansible-vault --vault-id). Needed only when a template uses several vaults.")}</HelperTextItem></HelperText></FormHelperText>
                </FormGroup>
            ) : (
                <FormGroup label={t("User name")} fieldId="cred-user">
                    <TextInput id="cred-user" value={username} onChange={(_e, value) => setUsername(value)} autoComplete="off" />
                </FormGroup>
            )}
            <SecretFields kind={kind} values={secrets} existing={credential?.secrets} removed={removed}
                onChange={(field, value) => setSecrets(current => ({ ...current, [field]: value }))}
                onRemove={(field, remove) => {
                    setRemoved(current => {
                        const next = new Set(current);
                        if (remove) next.add(field); else next.delete(field);
                        return next;
                    });
                    if (remove) setSecrets(current => ({ ...current, [field]: "" }));
                }} />
        </FormModal>
    );
}

export function CredentialsPage() {
    const { t } = useTranslation();
    const can = useCan();
    const labels = useLabels();
    const list = useLoad(() => call<{ credentials: Credential[] }>("credential.list"));
    const [creating, setCreating] = useState(false);
    const [editing, setEditing] = useState<Credential | null>(null);
    const [deleting, setDeleting] = useState<Credential | null>(null);
    const filters = useListFilters("credentials", credentialFacets);
    const all = list.data?.credentials ?? [];
    const shown = all.filter(credential => filters.passes(credential) && matchesCredential(credential, filters.search));
    const paged = usePaged("credentials", shown, [filters.search, filters.selection]);
    const menus = [
        filters.menu(all, "kind", t("Type"), Object.keys(FIELDS), kind => labels.kinds[kind as CredentialKind]),
        filters.menu(all, "use", t("Use"), ["used", "unused"], use => use === "used" ? t("In use") : t("Not used")),
    ];
    const userKinds: Record<Credential["used_by"][number]["kind"], string> = {
        project: t("Project"), inventory: t("Inventory"), template: t("Job template"), check: t("Check"),
    };

    function usedBy(credential: Credential): string {
        const users = credential.used_by.map(user => `${userKinds[user.kind]} «${user.name}»`);
        return t("It is used by: {{users}}. Give them another credential first.", { users: users.join(", ") });
    }

    async function remove(credential: Credential) {
        // Secrets first: the backend refuses to forget a credential that still has some.
        // They cannot come back, so what uses it is read again right before.
        const fresh = (await call<{ credentials: Credential[] }>("credential.list")).credentials
                .find(one => one.id === credential.id);
        if (fresh && fresh.used_by.length > 0)
            throw new Error(usedBy(fresh));
        for (const [field, isSet] of Object.entries(credential.secrets)) {
            if (isSet) await deleteSecret(credential.secret_names[field]);
        }
        await call("credential.delete", { id: credential.id });
        setDeleting(null);
        list.reload();
    }

    return (
        <>
            <SectionHeader title={t("Credentials")}>
                {can("credential.create") && <Button variant="primary" onClick={() => setCreating(true)}>{t("New credential")}</Button>}
            </SectionHeader>
            <ListState loaded={list} isEmpty={data => data.credentials.length === 0}
                emptyTitle={t("No credentials")}
                emptyBody={t("A credential holds what a run needs to log in to the nodes, to open an Ansible Vault or to fetch a git repository. Secrets are encrypted and can never be read back.")}>
                {data => (
                    <>
                        <FilterBar search={filters.search} onSearch={filters.setSearch}
                            placeholder={t("Name, user, vault ID, what uses it…")} label={t("Filter credentials")}
                            menus={menus} selection={filters.selection} onSelection={filters.choose}
                            shown={shown.length} total={data.credentials.length} />
                        {shown.length === 0 ? (
                            <NothingMatches title={t("No credential matches the filters")} onClearAll={filters.clearAll} />
                        ) : (
                            <>
                                {paged.pages("top")}
                                <Table variant="compact" aria-label={t("Credentials")}>
                                    <Thead>
                                        <Tr>
                                            <Th>{t("Name")}</Th><Th>{t("Type")}</Th><Th>{t("User name")}</Th><Th>{t("Secrets set")}</Th><Th screenReaderText={t("Actions")} />
                                        </Tr>
                                    </Thead>
                                    <Tbody>
                                        {paged.items.map(credential => (
                                            <Tr key={credential.id}>
                                                <Td dataLabel={t("Name")}>{credential.name}</Td>
                                                <Td dataLabel={t("Type")}>
                                                    {labels.kinds[credential.kind]}
                                                    {credential.vault_id && <> <code>{credential.vault_id}</code></>}
                                                </Td>
                                                <Td dataLabel={t("User name")}>{credential.username}</Td>
                                                <Td dataLabel={t("Secrets set")}>
                                                    {Object.entries(credential.secrets).filter(([, isSet]) => isSet).map(([field]) => (
                                                        <Label key={field} isCompact style={{ marginInlineEnd: "0.25rem" }}>{labels.fields[field]}</Label>
                                                    ))}
                                                </Td>
                                                <Td isActionCell>
                                                    {can("credential.update") && (
                                                        <ActionsColumn items={[
                                                            { title: t("Edit"), onClick: () => setEditing(credential) },
                                                            { title: t("Delete"), onClick: () => setDeleting(credential) },
                                                        ]} />
                                                    )}
                                                </Td>
                                            </Tr>
                                        ))}
                                    </Tbody>
                                </Table>
                                {paged.pages("bottom")}
                            </>
                        )}
                    </>
                )}
            </ListState>
            {creating && <CredentialModal onClose={() => setCreating(false)} onDone={list.reload} />}
            {editing && <CredentialModal credential={editing} onClose={() => setEditing(null)} onDone={list.reload} />}
            {deleting && (
                <ConfirmDelete name={deleting.name}
                    what={deleting.used_by.length > 0 ? usedBy(deleting) : t("The credential and its secrets are deleted. This cannot be undone.")}
                    isDisabled={deleting.used_by.length > 0}
                    onDelete={() => remove(deleting)} onClose={() => setDeleting(null)} />
            )}
        </>
    );
}
