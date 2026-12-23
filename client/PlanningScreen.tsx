import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, type ScrollView as ScrollViewHandle } from "react-native";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useRpc, useSettings } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { discoverGet, planningChanges, planningGet, planningRefresh, proposalsPending } from "../shared/contracts.ts";
import { BrainstormView } from "./BrainstormWalk.tsx";
import { PlanningFeatures } from "./planning-features.ts";
import { DiscoverView } from "./DiscoverView.tsx";
import type { Citation } from "./finding-draft.ts";
import { FeatureArchitecture } from "./FeatureArchitecture.tsx";
import { MilestoneView } from "./MilestoneView.tsx";
import { SettingsPage } from "./SettingsPage.tsx";
import { ProjectSwitcher } from "./ProjectSwitcher.tsx";
import { selectionKey } from "./project-switch.ts";
import { clientSettings } from "./settings-def.ts";
import { TaskTraceSection } from "./TraceSections.tsx";
import { TaskSessionAction } from "./TaskSessionAction.tsx";
import { TaskReviewWorkflow } from "./TaskReviewWorkflow.tsx";
import { TaskAcceptance } from "./TaskAcceptance.tsx";
import { TaskContextPack } from "./TaskContextPack.tsx";
import { ReviewChangesBlock } from "./ReviewChangesBlock.tsx";
import { Button, Pill } from "./controls.tsx";
import { MILESTONES_REASON, TabBar, WAITING_REASON, type TopPage } from "./TabBar.tsx";
import { FixTemplate } from "./FixTemplate.tsx";
import { buildDecisionQueue, planningNeedCount, type QueueRow } from "./decision-queue.ts";
import { FAILED, NOT_CHECKED, isCurrentLoad, proposalsFrom, shownProposals, type ProposalsLoaded } from "./proposals.ts";
import { NeedsYouCard, type DiscoverState } from "./NeedsYouCard.tsx";
import { buildDiscoverVm, type DiscoverVm } from "./discover-view-model.ts";
import { makeStyles, type Styles } from "./styles.ts";
import { publishSummary } from "./summary-store.ts";
import { findOne, localId } from "./links.ts";
import { acceptance, allTasks } from "./trace-view-model.ts";
import {
  LOAD_ERROR_VIEW,
  buildPlanningVm,
  errorView,
  footerSummary,
  freshness,
  refreshLabel,
  settleLoad,
  type Loaded,
  type LaneVm,
  type PlanningVm,
  type TaskRow,
} from "./view-model.ts";

// Every string below is either a fixed literal or comes out of view-model.ts already sanitized,
// and is rendered as plain Text: no Markdown, no links, no images.

const TICK_MS = 60_000;
// The server answers BUSY while another export runs. The queue's Discover load tries once more after this.
const BUSY_RETRY_MS = 1500;

// Exporters run one at a time. Every export call on this screen goes through one lane, so the Planning
// export, the changes check and Discover loads never overlap.
function makeLane() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T,>(job: () => Promise<T>): Promise<T> => {
    const next = tail.then(job, job);
    tail = next.then(() => undefined, () => undefined);
    return next;
  };
}

// The Discover export loaded for the queue, tied to the Planning export it was loaded after.
interface DiscoverSlot {
  readonly for: PlanningVm;
  readonly reload: number;
  readonly state: "ok" | "failed";
  readonly vm: DiscoverVm | null;
}

// The proposal PR states loaded for the queue, tied to the Planning export they were loaded after.
interface ProposalsSlot {
  readonly for: PlanningVm;
  readonly reload: number;
  readonly loaded: ProposalsLoaded;
}

function Section({ styles, title, children }: { styles: Styles; title: string; children: ReactNode }) {
  return (
    <View style={styles.stack}>
      <Text style={styles.text.heading}>{title}</Text>
      {children}
    </View>
  );
}

type OpenTask =
  | { readonly by: "link" | "return"; readonly value: string }
  | { readonly by: "key"; readonly value: string; readonly snapshot: PlanningVm }
  | null;

// Said in the human block on every task: a merged pull request or a delivered state is never acceptance.
export const NOT_ACCEPTANCE = "Human acceptance is a separate human record. A merged pull request or a delivered state is not human acceptance.";

// What the "n of 7" count counts, from the export's own rung names.
function evidenceCount(task: TaskRow): string {
  const names = (unverified: boolean) => {
    const list = task.evidence.filter((e) => e.unverified === unverified).map((e) => e.label.toLowerCase());
    return list.length === 0 ? "none" : list.join(", ");
  };
  const done = task.evidence.filter((e) => !e.unverified).length;
  return `${done} of ${task.evidence.length} evidence steps verified. Verified: ${names(false)}. Not verified: ${names(true)}.`;
}

function TaskDetail({ styles, task, lane, onBack, trace, review, criteria, pack, outdated }: {
  styles: Styles; task: TaskRow; lane: string; onBack: () => void; trace: ReactNode; review: ReactNode; criteria: ReactNode; pack: ReactNode; outdated: boolean;
}) {
  const accepted = acceptance(task);
  return (
    <View style={styles.stack}>
      <Button styles={styles} label="Back to list" onPress={onBack} />
      <Text style={styles.text.detailTitle}>{task.title}</Text>
      <Text style={styles.text.muted}>{`${task.id} · ${lane}`}</Text>
      {trace}
      <Section styles={styles} title="What the evidence shows">
        <Text style={styles.text.body}>{evidenceCount(task)}</Text>
        {task.evidence.map((e) => (
          <View key={e.key} style={styles.card}>
            <Text style={styles.text.strong}>{e.label}</Text>
            {e.unverified ? <Pill styles={styles} text="unverified" /> : e.refs.map((r, i) => <Text key={`${r}:${i}`} style={styles.text.body}>{r}</Text>)}
            <Text style={styles.text.muted}>{e.unverified ? "Not verified: nothing is recorded for this step." : "Verified: recorded in the export."}</Text>
          </View>
        ))}
        <View style={accepted.warning === null ? styles.card : styles.cardWarning}>
          <Text style={styles.text.strong}>{accepted.text}</Text>
          {accepted.warning === null ? null : <Text style={styles.text.warning}>{accepted.warning}</Text>}
        </View>
        <ReviewChangesBlock key={task.key} styles={styles} changes={task.changes} outdated={outdated} />
      </Section>
      <Section styles={styles} title="What still needs a human">
        <Text style={styles.text.muted}>{NOT_ACCEPTANCE}</Text>
        {criteria}
        {review}
      </Section>
      {pack}
    </View>
  );
}

function Lane({ styles, lane, onOpen }: { styles: Styles; lane: LaneVm; onOpen: (task: TaskRow) => void }) {
  if (lane.count === 0) return <Text style={styles.text.muted}>{lane.emptyLine}</Text>;
  return (
    <View style={styles.tight}>
      {lane.tasks.map((t) => (
        <Pressable key={t.key} accessibilityRole="button" accessibilityLabel={`${t.title}, ${t.unverifiedCount} of 7 unverified`} onPress={() => onOpen(t)} style={styles.taskRow}>
          <Text style={styles.text.strong}>{t.title}</Text>
          <Text style={styles.text.muted}>{`${t.id} · ${t.unverifiedCount} of 7 unverified`}</Text>
        </Pressable>
      ))}
    </View>
  );
}

interface BoardProps {
  readonly styles: Styles;
  readonly vm: PlanningVm;
  readonly picked: string | null;
  readonly open: OpenTask;
  readonly onPick: (lane: string) => void;
  readonly onOpen: (open: OpenTask) => void;
  // The lane to start on when none was picked (Review when a task needs a human), or null.
  readonly defaultLane: string | null;
  // Draws the "Needs you" card; it gets a way to open a queue row with the same state a lane row uses.
  readonly needsYou: (openRow: (row: QueueRow) => void) => ReactNode;
  readonly trace: (task: TaskRow) => ReactNode;
  readonly session: (taskId: string) => ReactNode;
  readonly nowMs: number;
  // The export is old, could not be refreshed, or records changed after it.
  readonly outdated: boolean;
}

function Board({ styles, vm, picked, open, onPick, onOpen, defaultLane, needsYou, trace, session, nowMs, outdated }: BoardProps) {
  const tasks = allTasks(vm);
  const linkIdOf = (row: (typeof tasks)[number]) => row.task.linkId;
  const validLink = (id: string | null) => {
    return id?.startsWith(`${vm.project}/`) && findOne(tasks, linkIdOf, id).kind === "one" ? id : null;
  };
  const projectTaskId = (task: TaskRow) => validLink(task.linkId);
  const expired = open?.by === "key" && open.snapshot !== vm;
  const found = !open || expired || (open.by === "return" && !open.value.startsWith(`${vm.project}/`))
    ? null
    : findOne(tasks, open.by === "key" ? (row) => row.task.key : linkIdOf, open.value);
  if (found?.kind === "one") {
    const { task, lane } = found.row;
    const eligible = projectTaskId(task);
    return <TaskDetail styles={styles} task={task} lane={lane.label} onBack={() => { onPick(lane.state); onOpen(null); }}
      trace={trace(task)} outdated={outdated}
      pack={eligible ? <TaskContextPack key={eligible} styles={styles} taskId={eligible} exportedAt={vm.exportedAt} nowMs={nowMs} /> : null}
      criteria={eligible && (lane.state === "review" || lane.state === "done")
        ? <TaskAcceptance key={eligible} styles={styles} taskId={eligible} exportedAt={vm.exportedAt} /> : null}
      review={eligible ? <TaskReviewWorkflow key={eligible} styles={styles} taskId={eligible}
        exportedAt={vm.exportedAt} canReview={lane.state === "review"} session={session(eligible)} /> : null} />;
  }
  const lane = vm.lanes.find((l) => l.state === picked)
    ?? vm.lanes.find((l) => l.state === defaultLane) ?? vm.lanes.find((l) => l.count > 0) ?? vm.lanes[0]!;
  // Same opening rule as a lane row. A row names its task by displayed id and title; when that is not one
  // task and there is no valid link, nothing is guessed: the board shows the lane that holds the candidates.
  const openRow = (row: QueueRow) => {
    const same = tasks.filter((t) => t.task.id === row.id && t.task.title === row.title);
    const linked = validLink(row.linkId);
    if (linked) onOpen({ by: "link", value: linked });
    else if (same.length === 1) onOpen({ by: "key", value: same[0]!.task.key, snapshot: vm });
    else if (same.length > 1) { onPick(same[0]!.lane.state); onOpen(null); }
  };
  return (
    <View style={styles.loose}>
      {needsYou(openRow)}
      {expired ? <Text style={styles.text.warning}>Choose the task again after refreshing Planning.</Text> : null}
      {open && open.by !== "key" ? <Text style={styles.text.warning}>{found?.kind === "many" ? `More than one task has the id ${open.value}.` : `Task ${open.value} is not in this planning export.`}</Text> : null}
      <View accessibilityRole="tablist" style={styles.row}>
        {vm.lanes.map((l) => (
          <Pressable key={l.state} accessibilityRole="tab" accessibilityState={{ selected: l.state === lane.state }} onPress={() => { onPick(l.state); onOpen(null); }} style={l.state === lane.state ? styles.tabSelected : styles.tab}>
            <Text style={l.state === lane.state ? styles.text.tabSelected : styles.text.tab}>{`${l.label} ${l.count}`}</Text>
          </Pressable>
        ))}
      </View>
      <Lane styles={styles} lane={lane} onOpen={(task) => {
        const id = projectTaskId(task);
        onOpen(id ? { by: "link", value: id } : { by: "key", value: task.key, snapshot: vm });
      }} />
      <Section styles={styles} title="Features">
        {vm.features.length === 0 ? <Text style={styles.text.muted}>No features.</Text> : vm.features.map((f) => (
          <View key={f.id} style={styles.card}>
            <Text style={styles.text.strong}>{f.title}</Text>
            <Text style={styles.text.muted}>{`${f.id} · ${f.status} · ${f.state}`}</Text>
            {f.outcome ? <Text style={styles.text.body}>{f.outcome}</Text> : null}
            <ReviewChangesBlock styles={styles} changes={f.changes} outdated={outdated} />
            <FeatureArchitecture styles={styles} rows={f.architecture} />
          </View>
        ))}
      </Section>
      <Section styles={styles} title="Sources">
        {vm.sources.length === 0 ? <Text style={styles.text.muted}>No sources.</Text> : vm.sources.map((s, i) => <Text key={`${s.label}:${i}`} style={styles.text.body}>{`${s.label}: ${s.status}`}</Text>)}
      </Section>
    </View>
  );
}

function Issues({ styles, issues }: { styles: Styles; issues: NonNullable<PlanningVm["issues"]> }) {
  const blocking = issues.rows.some((i) => i.blocking);
  return (
    <View accessibilityRole="alert" style={blocking ? styles.cardDanger : styles.cardWarning}>
      <Text style={blocking ? styles.text.dangerStrong : styles.text.warningStrong}>{issues.heading}</Text>
      {issues.rows.map((i, n) => (
        <Text key={n} style={i.blocking ? styles.text.danger : styles.text.warning}>{`${i.blocking ? "Blocking " : ""}${i.severity}: ${i.message} (${i.path}${i.field ? `, ${i.field}` : ""})`}</Text>
      ))}
    </View>
  );
}

// Age text and the stale flag come from the clock at load time; the screen recomputes them at render
// from exportedAt, so they must not make an unchanged export look changed.
function sameExport(a: PlanningVm, b: PlanningVm): boolean {
  const { exportedAtText: _t1, stale: _s1, ...x } = a;
  const { exportedAtText: _t2, stale: _s2, ...y } = b;
  return JSON.stringify(x) === JSON.stringify(y);
}

export function PlanningScreen({ params, theme, layout, host, navigation }: PluginScreenProps) {
  const getRpc = useRpc(planningGet);
  const refreshRpc = useRpc(planningRefresh);
  const changesRpc = useRpc(planningChanges);
  const discoverRpc = useRpc(discoverGet);
  const proposalsRpc = useRpc(proposalsPending);
  const rpcs = useRef({ getRpc, refreshRpc, changesRpc, discoverRpc, proposalsRpc });
  rpcs.current = { getRpc, refreshRpc, changesRpc, discoverRpc, proposalsRpc };
  const alive = useRef(true);
  const mounted = useRef(true);
  const lane = useRef<ReturnType<typeof makeLane> | null>(null);
  lane.current ??= makeLane();
  const exclusive = lane.current;
  const [discover, setDiscover] = useState<DiscoverSlot | null>(null);
  const discoverRef = useRef<DiscoverSlot | null>(null);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [proposals, setProposals] = useState<ProposalsSlot | null>(null);
  const proposalsToken = useRef(0);
  const proposalsRef = useRef<ProposalsSlot | null>(null);
  const [focusMilestone, setFocusMilestone] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const discoverToken = useRef(0);
  const discoverJobs = useRef(0);
  const returnTask = localId(params.task ?? "");
  const [page, setPage] = useState<TopPage>(!returnTask && params.initialPage === "settings" ? "settings" : "planning");
  // The page the brainstorm was opened from, to return to on close.
  const [before, setBefore] = useState<Exclude<TopPage, "brainstorm">>("planning");
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const loadedRef = useRef<Loaded>(loaded);
  const [running, setRunning] = useState(false);
  const [traceRunning, setTraceRunning] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenTask>(returnTask ? { by: "return", value: returnTask } : null);
  const [focusDecision, setFocusDecision] = useState<string | null>(null);
  // A record of a merged proposal, asked for from the board; it may not be in the Discover export yet.
  const [awaited, setAwaited] = useState<{ readonly decision: string | null; readonly research: string | null } | null>(null);
  // The finding a brainstorm was started from: linked in the walk, and shown again when it closes.
  const [cite, setCite] = useState<Citation | null>(null);
  const scroller = useRef<ScrollViewHandle | null>(null);
  const column = useRef<View | null>(null);
  const scrollToFinding = useRef(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (returnTask) {
      setOpen({ by: "return", value: returnTask });
      setPage("planning");
    }
  }, [returnTask]);

  // Freshness is derived at render time from the raw export time, so a screen left open
  // still ages: re-render once a minute.
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Which project's records are configured. Results asked for before a switch are dropped.
  const settings = useSettings(clientSettings);
  const selection = settings.status === "ready" ? selectionKey(settings.values) : null;
  const generation = useRef(0);

  const run = useCallback(async (force: boolean) => {
    const asked = generation.current;
    setRunning(true);
    let next: Loaded;
    try {
      const r = await exclusive(() => (force ? rpcs.current.refreshRpc({}) : rpcs.current.getRpc({})));
      next = r.ok
        ? { kind: "vm", vm: buildPlanningVm(r) }
        : { kind: "error", view: errorView(r.code, r.reason), code: r.code };
    } catch {
      next = { kind: "error", view: LOAD_ERROR_VIEW, code: null };
    }
    if (!alive.current || asked !== generation.current) return;
    const prev = loadedRef.current;
    // Coming back to Planning reloads the same export. Keep the vm already on screen so a task
    // opened by row is not expired by navigation alone; only a refresh or a changed export replaces it.
    const same = !force && prev.kind === "vm" && next.kind === "vm" && sameExport(prev.vm, next.vm);
    // An unchanged reload still succeeded, so it clears a stale-refresh banner; only the vm identity is kept.
    const settled = same && prev.kind === "vm" ? { kind: "vm" as const, vm: prev.vm } : settleLoad(prev, next, force);
    loadedRef.current = settled;
    const vm = settled.kind === "vm" ? settled.vm : null;
    publishSummary(host.id, vm?.project ?? null, footerSummary(vm, planningNeedCount(vm)));
    setLoaded(settled);
    setRunning(false);
  }, [host.id, exclusive]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    alive.current = true;
    if (page === "planning") void run(false);
    return () => {
      alive.current = false;
    };
  }, [page, run]);

  // Another project: forget the board on screen, and everything picked on it, before loading.
  // Undefined until settings have loaded; null when they name no project.
  const loadedSelection = settings.status === "ready" ? selection : undefined;
  const shownSelection = useRef(loadedSelection);
  useEffect(() => {
    const previous = shownSelection.current;
    if (loadedSelection === undefined || loadedSelection === previous) return;
    shownSelection.current = loadedSelection;
    if (previous === undefined) return;
    generation.current += 1;
    loadedRef.current = { kind: "loading" };
    setLoaded(loadedRef.current);
    setRunning(false);
    setPicked(null);
    setOpen(null);
    setFocusDecision(null);
    setAwaited(null);
    // The other project has other findings. An open walk keeps its own copy and says that the project changed.
    setCite(null);
    discoverRef.current = null;
    setDiscover(null);
    // The generation bump above already makes every proposal load asked before the switch stale (isCurrentLoad).
    proposalsRef.current = null;
    setProposals(null);
    setFocusMilestone(null);
    publishSummary(host.id, null, null);
    // Discover's decision form needs the matching feature rows after an in-place switch.
    if (page === "planning" || page === "milestones" || page === "discover") void run(false);
  }, [loadedSelection]);

  // Records changed in the workspace since this export. Checked after each load and with the minute tick; a failed check says nothing.
  const [newer, setNewer] = useState(0);
  const shownExport = loaded.kind === "vm" ? loaded.vm.exportedAt : null;
  useEffect(() => { setNewer(0); }, [shownExport]);
  useEffect(() => {
    // The brainstorm loads its own exports, and one exporter runs at a time.
    if (shownExport === null || page === "settings" || page === "discover" || page === "brainstorm") return;
    let live = true;
    void exclusive(async () => (live ? rpcs.current.changesRpc({}) : null)).then((r) => { if (live && r) setNewer(r.ok ? r.changed : 0); }, () => undefined);
    return () => { live = false; };
  }, [shownExport, page, nowMs, exclusive]);

  // The queue's Discover export: loaded once, after the Planning export has settled and the changes check
  // above has been queued ahead of it, never forced here. BUSY is retried once; any other failure, or a
  // second BUSY, is "failed" and takes nothing away from the rows Planning already gave. A result is
  // dropped if the project changed, another load started, or the screen is gone.
  const vmNow = loaded.kind === "vm" ? loaded.vm : null;
  useEffect(() => {
    if (vmNow === null || page !== "planning") return;
    if (discoverRef.current?.for === vmNow && discoverRef.current.reload === reload) return;
    const token = ++discoverToken.current;
    const asked = generation.current;
    const current = () => isCurrentLoad({ mounted: mounted.current, token, latestToken: discoverToken.current, asked, generation: generation.current });
    const attempt = () => exclusive(async () => (current() ? rpcs.current.discoverRpc({}) : null));
    discoverJobs.current += 1;
    setDiscoverBusy(true);
    void (async () => {
      let slot: DiscoverSlot | null = null;
      try {
        let r = await attempt();
        if (r !== null && !r.ok && r.code === "BUSY") {
          if (current()) await new Promise<void>((done) => setTimeout(done, BUSY_RETRY_MS));
          r = await attempt();
        }
        if (r === null) return;
        slot = r.ok ? { for: vmNow, reload, state: "ok", vm: buildDiscoverVm(r) } : { for: vmNow, reload, state: "failed", vm: null };
      } catch {
        slot = { for: vmNow, reload, state: "failed", vm: null };
      } finally {
        discoverJobs.current -= 1;
        if (mounted.current) setDiscoverBusy(discoverJobs.current > 0);
      }
      if (slot !== null && current()) { discoverRef.current = slot; setDiscover(slot); }
    })();
    return () => { discoverToken.current += 1; };
  }, [vmNow, reload, page, exclusive]);

  // The proposal PR states for the queue (type 4 rows): asked only after the Discover load has settled, never
  // before. It reads the plugin's saved links and asks GitHub about at most a few; it never starts an export.
  // Asked once per settled Planning export, and once more after a forced Try again; going to another tab and
  // back, or opening and closing a task, does not ask again. No retry: the server keeps an unreadable PR for 30
  // seconds, so a retry made a moment later would only read that same answer. A result is dropped if the project
  // changed, another load started, or the screen is gone.
  const discoverSettled = vmNow !== null && discover?.for === vmNow && discover.reload === reload;
  useEffect(() => {
    if (vmNow === null || page !== "planning" || !discoverSettled) return;
    if (proposalsRef.current?.for === vmNow && proposalsRef.current.reload === reload) return;
    const token = ++proposalsToken.current;
    const asked = generation.current;
    const current = () => isCurrentLoad({ mounted: mounted.current, token, latestToken: proposalsToken.current, asked, generation: generation.current });
    void (async () => {
      let loadedNow: ProposalsLoaded | null;
      try {
        const r = await exclusive(async () => (current() ? rpcs.current.proposalsRpc({}) : null));
        loadedNow = r === null ? null : proposalsFrom(r, vmNow);
      } catch {
        loadedNow = FAILED;
      }
      if (loadedNow !== null && current()) {
        const slot: ProposalsSlot = { for: vmNow, reload, loaded: loadedNow };
        proposalsRef.current = slot;
        setProposals(slot);
      }
    })();
    return () => { proposalsToken.current += 1; };
  }, [vmNow, reload, page, discoverSettled, exclusive]);

  const styles = makeStyles(theme, layout);
  const vm = loaded.kind === "vm" ? loaded.vm : null;
  const fresh = vm ? freshness(vm.exportedAt, nowMs) : null;
  // Rows 5 to 9 need the Discover export; until it is loaded the queue is built from Planning alone.
  const slot = vm !== null && discover?.for === vm && discover.reload === reload ? discover : null;
  const discoverState: DiscoverState = vm === null ? "not-loaded" : slot === null ? "loading" : slot.state;
  const proposalSlot = shownProposals(proposals, vm, reload);
  const queue = useMemo(() => {
    const built = buildDecisionQueue(vm, slot?.vm ?? null, proposalSlot.proposals);
    return proposalSlot.incomplete ? { ...built, incomplete: true } : built;
  }, [vm, slot, proposalSlot]);
  // The trace and the Discover tab load their own exports; they wait while the queue's load is under way.
  const exportsBusy = running || discoverBusy || (page === "planning" && discoverState === "loading");
  const openRecord = (row: QueueRow) => {
    setCite(null);
    setAwaited(null);
    setFocusDecision(row.kind === "decision" ? row.linkId : null);
    setPage("discover");
  };
  // A milestone proposal opens that milestone, where its PR link is shown; a review proposal opens its task like any row.
  const openMilestone = (row: QueueRow) => {
    setFocusMilestone(row.linkId);
    setPage("milestones");
  };
  // A merged proposal opens the place its change will show: the record in Discover, or the milestone that holds the task or feature.
  const openMerged = (row: QueueRow) => {
    setCite(null);
    if (row.proposal === "decision" || row.proposal === "research") {
      setAwaited({ decision: row.proposal === "decision" ? row.linkId : null, research: row.proposal === "research" ? row.linkId : null });
      setPage("discover");
      return;
    }
    const holder = vm?.roadmap?.milestones.find((m) => (row.proposal === "task" ? m.tasks : m.features).some((r) => r.id === row.linkId));
    if (!holder && row.proposal === "task" && row.linkId !== null) return openTask(row.linkId);
    setFocusMilestone(holder?.id ?? null);
    setPage("milestones");
  };
  const openTask = (taskId: string) => { setAwaited(null); setCite(null); setOpen({ by: "link", value: taskId }); setPage("planning"); };
  // Tabs. A tab for the page already shown does nothing. Same rules as the buttons they replace:
  // Discover and Brainstorm wait for the queue's Discover load, Milestones needs a loaded board.
  const tabsDisabled: Partial<Record<TopPage, string>> = {
    ...(discoverBusy ? { discover: WAITING_REASON } : {}),
    ...(discoverBusy ? { brainstorm: WAITING_REASON } : {}),
    ...(vm ? {} : { milestones: MILESTONES_REASON }),
  };
  const goTo = (next: TopPage) => {
    if (next === page) return;
    setAwaited(null);
    setCite(null);
    if (next === "discover" || next === "planning") setFocusDecision(null);
    if (next === "milestones") setFocusMilestone(null);
    if (next === "brainstorm") setBefore(page as Exclude<TopPage, "brainstorm">);
    setPage(next);
  };
  // Only Discover calls this, with a finding of a reviewed record. The walk is new each time, so no draft is overwritten.
  const draftFrom = (from: Citation) => {
    setAwaited(null);
    setFocusDecision(null);
    setCite(from);
    setBefore("discover");
    setPage("brainstorm");
    scroller.current?.scrollTo({ y: 0, animated: false });
  };
  const closeBrainstorm = () => {
    scrollToFinding.current = cite !== null;
    setPage(before);
  };
  // Once per return: later layout changes must not move the page under the reader.
  const showFinding = (node: View) => {
    if (!scrollToFinding.current || !column.current) return;
    scrollToFinding.current = false;
    node.measureLayout(column.current, (_x, y) => scroller.current?.scrollTo({ y: Math.max(0, y), animated: false }));
  };
  return (
    <ScrollView ref={scroller} style={styles.screen} contentContainerStyle={styles.content}>
      <View ref={column} style={styles.column}>
        <View style={styles.tight}>
          {/* The brainstorm has no tab bar and its own Close, so that one tap here cannot discard its draft. */}
          {page === "brainstorm" ? null : <TabBar styles={styles} page={page} disabled={tabsDisabled} onGo={goTo} />}
          <Text style={styles.text.title}>{vm ? `État-major · ${vm.project}` : "État-major"}</Text>
          {page === "settings" || page === "brainstorm" ? null : (
            <ProjectSwitcher styles={styles} disabled={running || traceRunning || discoverBusy}
              request={params.root && params.at ? { root: params.root, at: params.at } : null} />
          )}
          {vm && page !== "discover" && page !== "brainstorm" ? <Text style={styles.text.muted}>{`Exported ${fresh!.exportedAtText} · ${vm.version}`}</Text> : null}
          {/* The one Refresh of the board and milestones pages (Discover draws its own, in its own view). */}
          {page === "planning" || page === "milestones" ? <View style={styles.row}>
            <Button styles={styles} label={refreshLabel(running, traceRunning ? "Waiting for Discover" : null, loaded.kind === "error" || (loaded.kind === "vm" && loaded.refreshError !== undefined))}
              disabled={running || traceRunning} onPress={() => {
                const before = loadedRef.current;
                // A forced Planning export re-runs first; Discover then loads again (not forced).
                // A new export does that by itself; when the export did not change, ask for it here.
                void run(true).then(() => {
                  if (before.kind === "vm" && loadedRef.current.kind === "vm" && loadedRef.current.vm === before.vm) setReload((n) => n + 1);
                });
              }} />
          </View> : null}
        </View>
        {page === "settings" ? (
          <SettingsPage styles={styles} onDone={() => setPage("planning")} />
        ) : page === "brainstorm" ? (
          <BrainstormView key={host.id} styles={styles} cite={cite} onClose={closeBrainstorm} />
        ) : page === "discover" ? (
          <PlanningFeatures value={{ planning: shownSelection.current === loadedSelection ? vm : null, runExport: exclusive }}>
            <DiscoverView
              key={selection ?? ""}
              styles={styles}
              nowMs={nowMs}
              onOpenSettings={() => setPage("settings")}
              focusDecision={awaited ? awaited.decision : focusDecision}
              focusResearch={awaited?.research ?? cite?.researchId ?? null}
              focusFinding={awaited ? null : cite?.findingId ?? null}
              onFindingShown={showFinding}
              onDraft={draftFrom}
              awaited={awaited !== null}
              onRefreshed={() => setReload((n) => n + 1)}
              onOpenTask={openTask}
              send={navigation ? { hostId: host.id, openAgent: navigation.openAgent } : null}
            />
          </PlanningFeatures>
        ) : loaded.kind === "loading" ? (
          <Text style={styles.text.muted}>Loading the planning export.</Text>
        ) : loaded.kind === "error" ? (
          <View style={styles.cardDanger}>
            <Text style={styles.text.dangerStrong}>{loaded.view.sentence}</Text>
            <Text style={styles.text.body}>{loaded.view.hint}</Text>
            <FixTemplate styles={styles} lines={loaded.view.template} />
            {loaded.view.fix === "settings" ? <Button styles={styles} label="Open Settings" onPress={() => setPage("settings")} /> : null}
          </View>
        ) : (
          <>
            {loaded.vm.issues ? <Issues styles={styles} issues={loaded.vm.issues} /> : null}
            {loaded.refreshError ? (
              <View accessibilityRole="alert" style={styles.cardDanger}>
                <Text style={styles.text.dangerStrong}>{loaded.refreshError.sentence}</Text>
                <Text style={styles.text.body}>{`${loaded.refreshError.hint} The board below is the last export that loaded.`}</Text>
                <FixTemplate styles={styles} lines={loaded.refreshError.template} />
                {loaded.refreshError.fix === "settings" ? <Button styles={styles} label="Open Settings" onPress={() => setPage("settings")} /> : null}
              </View>
            ) : null}
            {newer > 0 ? (
              <View accessibilityRole="alert" style={styles.cardWarning}>
                <Text style={styles.text.warningStrong}>{`État-major has ${newer} changed ${newer === 1 ? "record" : "records"} since this export.`}</Text>
                <Text style={styles.text.body}>Tap Refresh to load them.</Text>
              </View>
            ) : null}
            {fresh!.stale ? (
              <View style={styles.cardWarning}>
                <Text style={styles.text.warningStrong}>{fresh!.stale.sentence}</Text>
                <Text style={styles.text.body}>{fresh!.stale.hint}</Text>
              </View>
            ) : null}
            {page === "milestones" ? <MilestoneView key={focusMilestone ?? ""} focus={focusMilestone} styles={styles} roadmap={loaded.vm.roadmap} exportedAt={loaded.vm.exportedAt} onOpenTask={openTask} /> : <Board
              key={host.id}
              styles={styles}
              vm={loaded.vm}
              picked={picked}
              nowMs={nowMs}
              outdated={fresh!.stale !== null || loaded.refreshError !== undefined || newer > 0}
              open={open}
              onPick={setPicked}
              onOpen={setOpen}
              defaultLane={queue.rows.some((r) => r.types.includes(2)) ? "review" : null}
              needsYou={(openRow) => (
                <NeedsYouCard styles={styles} queue={queue} discoverState={discoverState} proposalsState={proposalSlot.state} exportedAtText={fresh!.exportedAtText}
                  onOpenRow={(row) => (row.kind === "decision" || row.kind === "feature" || row.kind === "research" ? openRecord(row) : row.proposal === "milestone" ? openMilestone(row) : row.proposal !== null && row.proposal !== "review" ? openMerged(row) : openRow(row))} onOpenPull={async (url) => { await openExternalUrl(url); }} onShowBlocked={() => { setPicked("blocked"); setOpen(null); }} onOpenSettings={() => setPage("settings")} />
              )}
              session={(taskId) => navigation ? (
                <TaskSessionAction key={`${host.id}/${taskId}`} styles={styles} hostId={host.id} taskId={taskId} openAgent={navigation.openAgent} />
              ) : null}
              trace={(task) => (
                <TaskTraceSection
                  key={task.key}
                  styles={styles}
                  nowMs={nowMs}
                  planning={loaded.vm}
                  paused={exportsBusy}
                  onRunningChange={setTraceRunning}
                  task={task}
                  onOpenDecision={(decisionId) => { setAwaited(null); setCite(null); setFocusDecision(decisionId); setPage("discover"); }}
                  onOpenSettings={() => setPage("settings")}
                />
              )}
            />}
          </>
        )}
      </View>
    </ScrollView>
  );
}
