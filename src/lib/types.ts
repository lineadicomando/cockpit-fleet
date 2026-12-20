export type Role = "viewer" | "operator" | "admin";

export interface Session {
    user: string;
    // None for an approver who has no role: such a session only approves.
    role: Role | null;
    // Rights apart from the role: "approve", from cockpit-fleet-approver.
    rights: string[];
    version: string;
    // Names of the backend commands this role and these rights may call.
    commands: string[];
    // Whether config.toml names an agent for the chat page.
    chat: boolean;
}

export interface ChatAgentInfo {
    name: string;
    label: string;
    // What to type in a terminal to log the agent in to its model.
    login: string;
    installed: boolean;
    // What an administrator of the machine runs to install it, when known.
    setup: string;
}

export interface ChatGuide {
    installed: boolean;
    configured: boolean;
    mcp_enabled: boolean;
    command: string;
    login: string;
}

export interface ChatInfo {
    agents: ChatAgentInfo[];
    // Why the chat cannot be used, or an empty string.
    unavailable: string;
    // How far this machine is from a chat with Claude, and the line that goes the rest of the way.
    guide: ChatGuide;
    max_role: Role;
    // The profiles of the assistant enabled, the one named by default, and
    // those whose risks the user has yet to accept (chat.accept).
    profiles: string[];
    default_profile: string;
    to_accept: string[];
    // The profiles in which the user may let the agent act without asking,
    // and the mode of each: autonomous (in assisted, held by Fleet's limits)
    // or unattended (in administrator).
    unattended: string[];
    modes: Record<string, string>;
    // What holds an agent in the mode autonomous.
    autonomous_runs: number;
    autonomous_dry_run: boolean;
    web: string;
    web_domains: string[];
    max_sessions: number;
    open_sessions: number;
}

// What an agent launched in a conversation (chat.session): launches that
// went through, those allowed without asking in assisted, and its runs not ended.
export interface ChatSessionRun {
    id: string;
    title: string;
    status: string;
}

export interface ChatSessionRuns {
    launched: number;
    allowed: number;
    granted: number;
    not_ended: ChatSessionRun[];
    // The last that have ended, oldest first.
    ended: ChatSessionRun[];
}

// A draft an agent left in a managed project or inventory (draft.list).
export interface DraftInfo {
    id: string;
    name: string;
    kind: "project" | "inventory";
    draft: string;
    revision: string;
    author: string;
    time: number;
    changes: number;
    conflicts: number;
    // Which ones, when the drafts of one project or inventory are asked for.
    files?: { path: string; conflict: boolean }[];
}

export interface DraftChange {
    path: string;
    status: "added" | "changed" | "deleted";
    directory: boolean;
    conflict: boolean;
}

export interface DraftCheck {
    run_id: string;
    path: string;
    status: RunStatus;
    revision: string;
    // Whether it checked the draft as it is now.
    current: boolean;
    lint?: string | null;
}

export interface DraftDiff {
    draft: string;
    revision: string;
    author: string;
    time: number;
    changes: DraftChange[];
    text: string;
    cut: boolean;
    checks: DraftCheck[];
}

export type CheckStatus = "ok" | "warn" | "fail";

export interface Check {
    id: string;
    status: CheckStatus;
    detail: string;
}

export type AuditOutcome = "ok" | "denied" | "error";

// An object a record's parameters name: no name when it is gone.
export interface AuditObject {
    field: string;
    id: string;
    kind: string;
    name: string;
}

export interface AuditEntry {
    id: number;
    ts: number;
    user: string;
    role: Role | null;
    command: string;
    params: string;
    outcome: AuditOutcome;
    detail: string;
    // What the call came through when it was not the interface: an agent.
    via: string;
    // The profile of the assistant an agent's call was held to, and the mode
    // without questions it was made in ("" when its person was asked).
    profile: string;
    mode?: string;
    objects?: AuditObject[];
}

export type CredentialKind = "machine" | "vault" | "source";

export interface Credential {
    id: string;
    name: string;
    kind: CredentialKind;
    username: string;
    // For a vault credential: the label Ansible matches encrypted data against.
    vault_id: string;
    // Which secret fields are set; values are never sent to the browser.
    secrets: Record<string, boolean>;
    secret_names: Record<string, string>;
    // What uses it: it cannot be deleted until they are changed.
    used_by: { kind: "project" | "inventory" | "template" | "check"; name: string }[];
}

// What project.files offers to choose a playbook or an inventory from.
export interface ProjectPaths {
    files: string[];
    directories: string[];
}

export interface Project {
    id: string;
    name: string;
    // "managed": written in the interface, each change a commit.
    // "archive": uploaded as a whole, its revision the digest of the archive.
    kind: "local" | "git" | "managed" | "archive";
    path: string;
    url: string;
    ref: string;
    credential_id: string | null;
    revision: string;
    synced_at: number | null;
    sync_error: string;
    // Where its reference stands on its server, when last asked (project.check).
    remote: { revision: string; checked_at: number | null; error: string };
    // What its requirements file asks for: "none" when it has no such file,
    // "missing" until a job has installed what the file lists now.
    collections: { file: string; state: "none" | "installed" | "missing"; installed_at: number | null; error: string };
    // Kept as a starter: offered by starter.list, used by no run.
    starter: boolean;
}

export interface ProjectFiles {
    files: { path: string; size: number; executable?: boolean }[];
    directories: string[];
    truncated: boolean;
    editable: boolean;
    // What a change of several files says it was made on.
    revision: string;
}

export interface FileContent {
    path: string;
    content: string;
    // What a write quotes, so that a change made meanwhile is not overwritten.
    sha256: string;
    // Not text: shown, never edited.
    binary?: boolean;
    size?: number;
}

export interface Commit {
    revision: string;
    author: string;
    time: number;
    subject: string;
}

export interface InventoryHost {
    name: string;
    address: string;
    port: number | null;
    connection: string;
    groups: string[];
}

export interface Inventory {
    id: string;
    name: string;
    kind: "file" | "managed";
    project_id: string | null;
    path: string;
    format: "yaml" | "ini";
    vault_credential_id: string | null;
    // The machine credential of a run whose template has none, of a check
    // with none, and the one an ad-hoc command is offered.
    machine_credential_id: string | null;
    // The sets of variables every job on it takes, in order.
    variable_set_ids: string[];
    parsed_at: number | null;
    parse_error: string;
    host_count: number;
    hosts?: InventoryHost[];
    content?: string;
    // The commit its tree is at, for one written here.
    revision: string;
    // Kept as a starter: offered by starter.list, used by no run.
    starter: boolean;
}

// An inventory that has a host, and the name it gives the host there.
export interface HostKeyInventory {
    id: string;
    name: string;
    host: string;
}

export interface HostKey {
    id: number;
    // As known_hosts names it: "address", or "[address]:port".
    host: string;
    key_type: string;
    fingerprint: string;
    added_by: string;
    added_at: number;
    inventories: HostKeyInventory[];
}

// A host of an inventory, reached over SSH, with no trusted key.
export interface UntrustedHost {
    host: string;
    inventories: HostKeyInventory[];
}

export interface ScannedKey {
    host: string;
    key_type: string;
    key: string;
    fingerprint: string;
    // "changed": a different key of this type is trusted for this host.
    state: "new" | "trusted" | "changed";
}

export type SurveyType = "text" | "number" | "choice" | "boolean" | "secret";
export type SurveyValue = string | number | boolean;

// One question a template asks at launch; the answer becomes a variable.
export interface SurveyField {
    name: string;
    label?: string;
    help?: string;
    type: SurveyType;
    required?: boolean;
    default?: SurveyValue;
    // Text: bounds of its length. Number: bounds of its value.
    min_length?: number;
    max_length?: number;
    min?: number;
    max?: number;
    choices?: string[];
}

export interface VariableSet {
    id: string;
    name: string;
    description: string;
    variables: Record<string, unknown>;
    // Its secret variables: whether each has a value, never the value.
    secrets: VariableSecret[];
    // The job templates, the inventories and the workflows that take it.
    templates: { id: string; name: string }[];
    inventories: { id: string; name: string }[];
    workflows?: { id: string; name: string }[];
    updated_at: number;
}

export interface VariableSecret {
    name: string;
    // What fleet-secret stores its value under.
    secret_name: string;
    set: boolean;
}

export interface Template {
    id: string;
    name: string;
    // What it is for, plain text (line breaks kept).
    description: string;
    project_id: string;
    playbook: string;
    // The inventory of a launch that chooses none (null: every launch chooses
    // one); the others it allows; or any.
    inventory_id: string | null;
    inventory_ids: string[];
    any_inventory: boolean;
    // null: the machine credential of the inventory a run is on.
    machine_credential_id: string | null;
    vault_credential_ids: string[];
    limit_hosts: string;
    tags: string[];
    skip_tags: string[];
    extra_vars: Record<string, unknown>;
    // Sets of variables taken before its own, in order: a later one wins.
    variable_set_ids: string[];
    survey: SurveyField[];
    forks: number | null;
    verbosity: number;
    become: boolean;
    // Whether each run waits for an approval, and from whom.
    approval: ApprovalMode;
    // approval other than none: what it was before approval had modes.
    needs_approval: boolean;
    // Its latest run on any inventory, a step of a workflow included; null when never launched.
    last_run: TemplateRun | null;
    // Its latest run on each inventory, by inventory id.
    last_runs: Record<string, TemplateRun>;
}

// A run of a template as its list gives it: inventory_id is the one chosen at
// launch, null if that inventory was deleted since.
export interface TemplateRun {
    id: string;
    status: RunStatus;
    warnings?: number;
    created_at: number;
    finished_at: number | null;
    inventory_id: string | null;
}

// What a launch or a schedule sets in place of its template's values: only
// what it gave. Tags given empty run every task, skip_tags given empty skip none.
export interface Overrides {
    tags?: string[];
    skip_tags?: string[];
    forks?: number;
    verbosity?: number;
}

export type StepCondition = "success" | "failure" | "always";

// None; confirm, which who launched the run may give too; other, another person.
export type ApprovalMode = "none" | "confirm" | "other";

export interface WorkflowNode {
    id: string;
    name: string;
    template_id: string;
    limit: string;
    // The workflow's limit does not narrow this step (a report on localhost).
    ignore_limit?: boolean;
    // Of this step alone: they win over the workflow's and the launch's.
    forks?: number;
    verbosity?: number;
    answers: Record<string, SurveyValue>;
    approval: ApprovalMode;
    needs_approval: boolean;
}

export interface WorkflowEdge {
    from: string;
    to: string;
    condition: StepCondition;
}

export interface Workflow {
    id: string;
    name: string;
    description: string;
    // What it takes all its steps from, each if it has one: null is anywhere.
    project_id: string | null;
    inventory_id: string | null;
    // The inventories it lists for a launch to choose from, each allowed by every step; [] none.
    launch_inventory_ids: string[];
    // The inventories a launch may choose (those listed, else those all steps allow); null: any.
    inventory_ids: string[] | null;
    // A launch chooses one: it lists some, or a step has no default inventory.
    needs_inventory: boolean;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    // Taken by every step after its template's: its own extra variables, its sets in order.
    extra_vars: Record<string, unknown>;
    variable_set_ids: string[];
    // Its defaults for every step: forks and verbosity in place of the
    // templates' (null: theirs), a limit that narrows each step ("" none).
    forks: number | null;
    verbosity: number | null;
    limit: string;
    created_at: number;
    updated_at: number;
    last_run: WorkflowRun | null;
    // Its last run on each inventory, by id: the one chosen at launch or its own; "" on each step's own.
    last_runs: Record<string, WorkflowRun>;
}

export interface WorkflowRun {
    id: string;
    status: RunStatus;
    warnings?: number;
    created_at: number;
}

// active, success and failure: the step has a run (or could not start: failure);
// ready: it starts now; waiting: for the steps before it; skipped: none of its links held.
export type StepState = "active" | "success" | "failure" | "ready" | "waiting" | "skipped";

export interface WorkflowProgress {
    run: Run;
    // inventory: the one the step ran on, or its template's for one not started.
    nodes: (WorkflowNode & { state: StepState; run: Run | null; carried: boolean; error: string; inventory_id: string | null; inventory: string })[];
    edges: WorkflowEdge[];
    resumed_from: string | null;
    // The projects whose steps ran at different revisions, in the order the steps started.
    mixed_revisions: { project_id: string; project: string; revisions: string[] }[];
}

export type Overlap = "skip" | "queue" | "cancel";

export interface Schedule {
    id: string;
    name: string;
    // What it launches: a job template or a workflow, one of the two.
    template_id: string | null;
    workflow_id: string | null;
    // The inventory it launches on; null: the template's default (or each step's).
    inventory_id: string | null;
    // Their names, "" for the one it does not launch.
    template: string;
    workflow: string;
    inventory: string;
    calendar: string;
    timezone: string;
    enabled: boolean;
    limit: string;
    check: boolean;
    diff: boolean;
    answers: Record<string, SurveyValue>;
    overlap: Overlap;
    catch_up: boolean;
    priority: number;
    random_delay: number;
    overrides: Overrides;
    next_at: number | null;
    last_at: number | null;
    last_outcome: "" | "launched" | "skipped" | "missed" | "error";
    last_error: string;
    last_run_id: string | null;
    last_status: RunStatus | "";
    created_by: string;
}

export interface SchedulePreview {
    calendar: string;
    normalized: string;
    next: number[];
}

export type RunStatus = "pending_approval" | "queued" | "running" | "successful" | "failed" | "canceled" | "error" | "rejected" | "expired";

export interface Approval {
    run_id: string;
    requested_by: string;
    requested_at: number;
    expires_at: number;
    decision: "" | "approved" | "rejected" | "expired";
    decided_by: string;
    decided_at: number | null;
    comment: string;
    // What it waits for: a confirmation, or another person.
    mode: "confirm" | "other";
    // Whether the caller may approve or reject it now.
    can_decide?: boolean;
}

// A run as approval.list gives it: with its approval and the names of what it uses.
export interface ApprovalEntry extends Run {
    approval: Approval;
    template: string;
    project: string;
    inventory: string;
    can_decide: boolean;
}

export interface HostStats {
    ok?: number;
    changed?: number;
    failures?: number;
    unreachable?: number;
    skipped?: number;
    rescued?: number;
    ignored?: number;
}

export interface Run {
    id: string;
    kind: "playbook" | "adhoc" | "inventory" | "sync" | "syntax" | "unpack" | "galaxy" | "check" | "workflow" | "download" | "copy" | "netscan";
    status: RunStatus;
    title: string;
    template_id: string | null;
    project_id: string | null;
    inventory_id: string | null;
    created_by: string;
    created_at: number;
    // The schedule that launched it, when one did.
    schedule_id: string | null;
    priority: number;
    started_at: number | null;
    finished_at: number | null;
    // When its output was deleted, [runs] keep_days after it ended.
    pruned_at: number | null;
    // run.get only, for a run of a template that needs approval.
    approval?: Approval;
    // A workflow run: its workflow. A step of one: the workflow run, and which step.
    workflow_id: string | null;
    workflow_run_id: string | null;
    workflow_node: string;
    // Successful, and something let pass: hosts of a playbook run (rescued,
    // or errors ignored), steps of a workflow run. 0 otherwise.
    warnings?: number;
    rc: number | null;
    revision: string;
    error: string;
    options: {
        limit?: string; check?: boolean; diff?: boolean; answers?: Record<string, SurveyValue>; secret_answers?: string[];
        // The sets of variables a run of a template took, by name as they were then.
        variable_sets?: { id: string; name: string }[];
        // A syntax check: the playbook, and what ansible-lint said if it is installed.
        // An installation of collections: the requirements file.
        path?: string; lint?: "clean" | "findings";
        // An uploaded archive.
        filename?: string; size?: number; sha256?: string;
        // An ad-hoc command: the module and its arguments, as those of a task.
        module?: string; free_form?: string; args?: Record<string, unknown>; become?: boolean;
        // Launched in series: it waits for the runs on its inventory before it.
        serial?: boolean;
        // What replaced the template's values for this run.
        overrides?: Overrides;
        // A step of a workflow: the workflow's limit, which narrowed its hosts.
        workflow_limit?: string;
        // A scan of a subnet: which, whether it is the controller's own
        // segment, and once it ended how many hosts it found, whether ICMP
        // could be used and whether it ran to the end.
        subnet?: string; on_link?: boolean; hosts?: number; icmp?: boolean; complete?: boolean;
    };
    stats: Record<string, HostStats>;
    cursor?: number;
    // run.get and run.list: what a queued run in series waits for.
    waiting_for?: { id: string; title: string } | null;
}

// What ansible-doc says of a module: module.help.
export interface ModuleOption {
    name: string;
    type: string;
    required: boolean;
    default: unknown;
    choices: string[];
    aliases: string[];
    description: string;
    text?: string[];
    suboptions?: ModuleOption[];
}

export interface ModuleReturn {
    name: string;
    type: string;
    returned: string;
    text: string[];
    sample: unknown;
    contains: ModuleReturn[];
}

export interface ModuleHelp {
    name: string;
    collection: string;
    version_added: string;
    description: string;
    text: string[];
    requirements: string[];
    notes: string[];
    options: ModuleOption[];
    examples: string;
    returns: ModuleReturn[];
}

// What config.import did with each thing of the document.
export interface ImportReport {
    report: { section: string; name: string; outcome: "created" | "exists" | "failed"; detail: string }[];
    created: number;
    exists: number;
    failed: number;
}

export interface Chunk {
    text: string;
    offset: number;
    more: boolean;
}

export type ChannelKind = "telegram" | "webhook" | "smtp" | "matrix";
export type RunEvent = "failed" | "warned" | "changed" | "succeeded" | "canceled" | "approval";
// What the states of checks give.
export type CheckEvent = "problem" | "recovery" | "reminder";
// What the controller says of itself: check cycles falling behind, and back on
// time; that cannot be prepared, and can again.
export type SystemEvent = "late" | "caught_up" | "unprepared" | "prepared";
// What the controller says of its database: for everything only.
export type DatabaseEvent = "damaged" | "backup_failed";
export type NotifyEvent = RunEvent | CheckEvent | SystemEvent | DatabaseEvent;
export type RuleScope = "all" | "project" | "template" | "schedule" | "inventory" | "group" | "check";
export type NotificationState = "pending" | "sent" | "failed";

export interface Channel {
    id: string;
    name: string;
    kind: ChannelKind;
    // What the kind needs, never the secret: see src/lib/notify.ts.
    settings: Record<string, unknown>;
    language: "en" | "it";
    enabled: boolean;
    // Seconds to wait for more events, to send them as one message.
    window: number;
    max_per_hour: number;
    secret: boolean;
    secret_name: string;
    secret_required: boolean;
    pending: number;
    failed: number;
}

export interface NotifyRule {
    id: string;
    name: string;
    channel_id: string;
    channel: string;
    events: NotifyEvent[];
    scope: RuleScope;
    scope_id: string | null;
    scope_name: string;
    // The group of the inventory, for the scope group.
    group: string;
    enabled: boolean;
}

export interface Notification {
    id: number;
    channel_id: string;
    channel: string;
    event: NotifyEvent | "test";
    run_id: string | null;
    host_id: string | null;
    check_id: string | null;
    title: string;
    state: NotificationState;
    attempts: number;
    next_at: number;
    error: string;
    created_at: number;
    sent_at: number | null;
}

// --- checks ---------------------------------------------------------------------

export type CheckKind = "reachability" | "disk" | "cpu" | "memory" | "services" | "uptime" | "certificates" | "clock" | "cmdb" | "updates"
    | "playbook" | "compliance";
export type StateName = "ok" | "warning" | "critical" | "unknown";

export interface Thresholds {
    [metric: string]: { warning: number | null; critical: number | null };
}

export interface CatalogEntry {
    name: CheckKind;
    description: string;
    // Each parameter is a list, of paths or of names, or a flag.
    params: Record<string, { kind: "paths" | "names" | "flag"; help: string }>;
    required: string[];
    thresholds: Thresholds;
    // In cycles of its own, with a longer time limit; and the interval it suggests.
    slow: boolean;
    interval: number;
}

export interface StateCounts {
    ok: number;
    warning: number;
    critical: number;
    unknown: number;
    // Not checked yet.
    pending: number;
    // On a host that cannot be reached and may be off: expected, apart.
    unreachable: number;
}

export interface CheckDef {
    id: string;
    name: string;
    kind: CheckKind;
    inventory_id: string;
    inventory: string;
    group: string;
    interval: number;
    retry_interval: number;
    max_attempts: number;
    params: Record<string, string[] | boolean>;
    // What the check sets, and those with the defaults of the catalog.
    thresholds: Thresholds;
    effective_thresholds: Thresholds;
    machine_credential_id: string | null;
    // A check of the kind playbook or compliance: where its playbook is.
    project_id: string | null;
    playbook: string;
    become: boolean;
    enabled: boolean;
    // Turned off: until when (null: until turned on), by whom, when and why.
    resume_at: number | null;
    disabled_by: string;
    disabled_at: number | null;
    disabled_note: string;
    states: StateCounts;
    // How many of its results are stale (CheckState.stale).
    stale: number;
    // Whether a cycle holds it now, and its last cycle, queued, running or ended.
    checking: boolean;
    last_cycle: { id: string; status: RunStatus; created_at: number; started_at: number | null; finished_at: number | null } | null;
}

// What one check cycle found on each host, for each check it held.
export interface CycleOutcome {
    run_id: string;
    status: RunStatus;
    results: { host: string; check_id: string; check: string; state: StateName; summary: string }[];
}

export interface Metric {
    name: string;
    value: number;
    unit: string;
    instance?: string;
    min?: number;
    max?: number;
}

export interface CheckState {
    host_id: string;
    check_id: string;
    host: string;
    check: string;
    kind: CheckKind;
    inventory_id: string;
    // The last result; null until the first.
    state: StateName | null;
    hard_state: StateName;
    state_type: "soft" | "hard";
    attempt: number;
    max_attempts: number;
    summary: string;
    metrics: Metric[];
    details: Record<string, unknown>;
    checked_at: number | null;
    changed_at: number | null;
    next_at: number | null;
    running: boolean;
    flapping: boolean;
    acknowledged: boolean;
    ack_by: string;
    ack_at: number | null;
    ack_comment: string;
    in_maintenance: boolean;
    // In a maintenance window that keeps its checks from running.
    paused: boolean;
    // The host cannot be reached and that is expected (checks.OFF of the
    // backend): the check could not run, or a reachability check says its
    // hosts may be off. Shown as unreachable, never a problem, not told about.
    suppressed: boolean;
    // Confirmed (hard), not ok, on a host not known to be unreachable: what the
    // Overview counts as an open problem.
    open_problem: boolean;
    // Due again for longer than its interval (at least 5 minutes): its cycles
    // are late, cannot start or fail, and the result may no longer hold.
    stale: boolean;
}

export interface FleetHost {
    id: string;
    inventory_id: string;
    inventory: string;
    name: string;
    address: string;
    groups: string[];
    platform: string;
    os: string;
    facts: Record<string, string>;
    facts_at: number | null;
    reachable: boolean | null;
    states: StateCounts;
    // Whether some check that is on looks after it: the Overview counts it.
    checked: boolean;
}

export interface StateChange {
    check_id: string;
    check: string;
    ts: number;
    state: StateName;
    state_type: "soft" | "hard";
    summary: string;
}

// A check's page: its state on each of its hosts, the changes on them.
export interface CheckDetail extends CheckDef {
    hosts: CheckState[];
    changes: (Omit<StateChange, "check_id" | "check"> & { host_id: string; host: string })[];
}

export interface HostDetail extends FleetHost {
    checks: CheckState[];
    changes: StateChange[];
    in_maintenance: boolean;
}

export interface Maintenance {
    id: string;
    inventory_id: string;
    inventory: string;
    host_id: string | null;
    host: string;
    group: string;
    starts_at: number;
    ends_at: number;
    comment: string;
    created_by: string;
    // Its hosts' checks do not run while it lasts.
    pause_checks: boolean;
}

// --- the inventory of hosts (CMDB) -------------------------------------------------

export interface Disk {
    name: string;
    size: number;
    model: string;
}

export interface NetworkInterface {
    name: string;
    mac: string;
    addresses: string[];
}

// Empty until a cmdb or updates check has reported on the host.
export interface Hardware {
    vendor?: string;
    model?: string;
    serial?: string;
    bios?: string;
    virtual?: string;
    cpu_model?: string;
    cpus?: number | null;
    memory?: number | null;
    boot_at?: number | null;
    collected_at?: number | null;
    package_manager?: string;
    updates_at?: number | null;
    update_manager?: string;
    disks?: Disk[];
    interfaces?: NetworkInterface[];
}

export interface CmdbHost {
    id: string;
    name: string;
    inventory_id: string;
    inventory: string;
    groups: string[];
    platform: string;
    os: string;
    os_id: string;
    os_version: string;
    kernel: string;
    arch: string;
    reachable: boolean | null;
    hardware: Hardware;
    packages: number;
    services: number;
    updates: number;
    security_updates: number;
    // Null when no compliance check has a result for it.
    compliant: boolean | null;
    // Whether some check that is on looks after it: the Overview counts it.
    checked: boolean;
}

export interface Package {
    name: string;
    version: string;
    arch: string;
}

export interface Service {
    name: string;
    state: string;
    enabled: string;
}

export interface Update {
    name: string;
    current: string;
    available: string;
    security: boolean;
    source: string;
}

export interface CmdbChange {
    ts: number;
    area: "hardware" | "network" | "package" | "service";
    name: string;
    before: string;
    after: string;
}

export interface CmdbDetail extends CmdbHost {
    package_list: Package[];
    service_list: Service[];
    update_list: Update[];
    changes: CmdbChange[];
}

export interface PackageHit extends Package {
    host_id: string;
    host: string;
    inventory: string;
}

export interface Drift {
    check_id: string;
    check: string;
    ts: number;
    changes: { task: string; diff: string; note?: string }[];
}

// A group of check cycles of an inventory, as system.health reads it.
export interface HealthGroup {
    inventory: string;
    inventory_id: string;
    // "" for the checks that go together, a slow kind, or the id of a check of the user.
    group: string;
    runs: "checks" | "slow" | "own";
    // The kind for a slow one, the name of the check for one of the user.
    name: string;
    interval: number;
    checks: number;
    cycles: number;
    unsuccessful: number;
    duration_median: number | null;
    duration_max: number | null;
    memory_peak: number | null;
    skipped: number;
    last: { status: string; started_at: number; finished_at: number; hosts: number; forks: number; duration: number } | null;
    active: number;
    behind: { streak: number; since: number; told: boolean } | null;
    unprepared: { reason: string; since: number } | null;
    sizing: { forks: number; shard_size: number; basis: "configured" | "measured"; seconds_per_host?: number };
}

export interface HealthLane {
    lane: "runs" | "diagnostic" | "checks" | "slow" | "downloads";
    limit: number;
    running: number;
    queued: number;
    oldest_wait: number | null;
}

export interface Health {
    now: number;
    window: number;
    late_after: number;
    memory: { budget: number; configured_mb: number; cycles_at_once: number };
    groups: HealthGroup[];
    queue: HealthLane[];
    database: {
        bytes: number; free_bytes: number; wal_bytes: number; incremental: boolean;
        integrity: Integrity | null; backup: BackupOutcome | null; backups_kept: number;
    };
}

// The last backup the controller tried of itself (backups.py).
export interface BackupOutcome {
    at: number;
    ok: boolean;
    error: string;
    path: string;
    bytes: number;
    seconds: number;
    deleted?: string[];
    told: boolean;
}

export interface BackupList {
    files: { path: string; bytes: number; modified: number }[];
    bytes: number;
    dir: string;
    hour: number;
    keep: number;
    last: BackupOutcome | null;
}

// The last check of the database (integrity.py): quick at the tick, full when asked.
export interface Integrity {
    checked_at: number;
    mode: "quick" | "full";
    sound: boolean;
    seconds: number;
    // The first lines of what SQLite found, when not sound.
    errors: string[];
    told: boolean;
}

// archive.list: the files of old runs, state changes and audit records, and
// the days each table keeps its rows before archiving them (0: never).
export type ArchiveTable = "audit" | "state_changes" | "runs";

export interface ArchiveFile {
    path: string;
    table: ArchiveTable;
    month: string;
    bytes: number;
    modified: number;
}

export interface ArchiveList {
    files: ArchiveFile[];
    bytes: number;
    days: Record<ArchiveTable, number>;
}

// Ready-made content a new managed project, managed inventory or playbook
// begins with: the package's ("package") or the administrator's ("local").
export interface Starter {
    kind: "project" | "inventory" | "playbook";
    // saved: a project or an inventory of this controller kept as a starter.
    source: "package" | "local" | "saved";
    name: string;
    // What project.create and inventory.create take: SOURCE/NAME.
    ref: string;
    title: string;
    description: string;
    files: string[];
    // Why it cannot be used, if it cannot.
    error: string;
    // An inventory's: the format of its main file, "" if it has none.
    format?: "yaml" | "ini" | "";
    // A saved inventory's: the file or directory of its tree Ansible reads.
    path?: string;
    // A playbook's text.
    content?: string;
}

// A subnet a scan may cover: netscan.subnets.
export interface ScanSubnet {
    subnet: string;
    source: "connected" | "config";
    interface: string;
}

export interface ScanSubnets {
    subnets: ScanSubnet[];
    max_addresses: number;
    ports: number[];
}

// A host of an inventory that a host found by a scan may be.
export interface ScanKnown {
    inventory_id: string;
    inventory: string;
    host: string;
    by: "address" | "name";
}

// A host a scan found: netscan.result.
export interface ScanHost {
    address: string;
    mac: string;
    mac_source: "" | "arp" | "netbios";
    dns_name: string;
    netbios_name: string;
    workgroup: string;
    ports: number[];
    seen: ("tcp" | "icmp" | "arp")[];
    self: boolean;
    known: ScanKnown[];
}

export interface ScanResult {
    run: Run;
    done: boolean;
    subnet: string;
    on_link: boolean;
    hosts: ScanHost[];
}

// What became of a host of an inventory: netscan.macs.
export interface MacOutcome {
    host: string;
    mac: string;
    path: string;
    result: "written" | "unchanged" | "skipped";
    reason?: string;
    // A file of the host's variables moved into host_vars/HOST/.
    moved?: { from: string; to: string };
}

export interface MacsAnswer {
    hosts: MacOutcome[];
    subnet: string;
    revision: string | null;
    draft: string | null;
}

export type ProbeFinding = "unresolved" | "ipv6" | "silent" | "segment_only" | "port_closed" | "mac_differs" | "address_moved" | "netbios_differs";

// One host of an inventory as netscan.probe found it.
export interface ProbedHost {
    name: string;
    target: string;
    address: string;
    connection_port: number;
    seen: ("tcp" | "icmp" | "arp")[];
    ports: number[];
    mac: string;
    dns_name: string;
    netbios_name: string;
    on_link: boolean;
    self: boolean;
    // What the CMDB last saw of it, if it saw it.
    cmdb: { macs: string[]; addresses: string[]; collected_at: number | null } | null;
    // The other hosts the CMDB knows with the MAC address seen.
    mac_of: string[];
    findings: ProbeFinding[];
}

export interface ProbeAnswer {
    inventory: { id: string; name: string };
    parsed_at: number | null;
    icmp: boolean;
    ports: number[];
    hosts: ProbedHost[];
}
