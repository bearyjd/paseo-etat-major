import * as researchSend from "../client/research-send.ts";
import * as decisionDraft from "../client/decision-draft.ts";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as decisionQueue from "../client/decision-queue.ts";
import * as discoverModel from "../client/discover-view-model.ts";
import * as sanitizeModule from "../shared/sanitize.ts";
import * as proposalsModel from "../client/proposals.ts";
import * as findingDraft from "../client/finding-draft.ts";
import * as reviewChangesModel from "../client/review-changes-model.ts";
import * as mergedNote from "../client/merged-note.ts";
import * as unseen from "../shared/unseen.ts";

// Node cannot load .tsx or react-native, so real client source is transpiled and run in a vm with
// stubbed modules, then expanded into a tree of host elements. This checks what is put on screen
// and what the handlers do, not how a client draws it.
export type Props = Record<string, unknown> & { children?: unknown };
export type Node = { type: unknown; props: Props };

const jsx = (type: unknown, props: Props) => ({ type, props });

// What the real FixTemplate copied in any screen that did not stub it, in order.
export const fixCopies: string[] = [];

export function load(file: string, modules: Record<string, unknown> = {}, globals: Record<string, unknown> = {}): Record<string, unknown> {
  const src = readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const stubs: Record<string, unknown> = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": { Text: "Text", View: "View", Pressable: "Pressable" },
    "./merged-note.ts": mergedNote,
    // The real sentence on patches without a draft offer. Where drafts go is asked of the host, so a test loads that itself.
    ...(!["PatchOnlyNote.tsx", "FixTemplate.tsx", "controls.tsx"].includes(file) ? { "./PatchOnlyNote.tsx": load("PatchOnlyNote.tsx") } : {}),
    ...(file === "SettingsPage.tsx" ? { "./PublishingNote.tsx": { PublishingNote: () => null } } : {}),
    "../shared/unseen.ts": unseen,
    "./finding-draft.ts": findingDraft,
    // The Planning screen's queue card and module, for tests that predate them and stub only the rest.
    ...(file === "PlanningScreen.tsx" ? {
      "./planning-features.ts": { PlanningFeatures: (props: Props) => props.children },
      "./decision-queue.ts": decisionQueue,
      "./discover-view-model.ts": discoverModel,
      "./proposals.ts": proposalsModel,
      "./TabBar.tsx": load("TabBar.tsx"),
      "./NeedsYouCard.tsx": load("NeedsYouCard.tsx", { react: modules.react, "../shared/sanitize.ts": sanitizeModule, "./controls.tsx": modules["./controls.tsx"] ?? load("controls.tsx") }),
    } : {}),
    // The real command-hint block, unless a test stubs it. Without hooks (a screen called as a plain function) it has no state.
    ...(file !== "FixTemplate.tsx" && file !== "controls.tsx" && file !== "PatchOnlyNote.tsx" && !("./FixTemplate.tsx" in modules) ? {
      "./FixTemplate.tsx": load("FixTemplate.tsx", {
        react: modules.react ?? { useState: (init: unknown) => [init, () => {}] },
        "@getpaseo/plugin/client/ui": { copyText: async (text: string) => void fixCopies.push(text) },
        "./controls.tsx": modules["./controls.tsx"] ?? load("controls.tsx"),
      }),
    } : {}),
    // The real "changed since review" block on the two screens that show it, and no context pack unless a test loads it.
    ...(file === "DiscoverBoard.tsx" || file === "PlanningScreen.tsx" ? {
      "./ReviewChangesBlock.tsx": load("ReviewChangesBlock.tsx", {
        react: modules.react ?? { useState: (init: unknown) => [init, () => {}] },
        "./controls.tsx": modules["./controls.tsx"] ?? load("controls.tsx"), "./review-changes-model.ts": reviewChangesModel,
      }),
      "./TaskContextPack.tsx": { TaskContextPack: () => null },
    } : {}),
    ...(file === "DiscoverView.tsx" ? {
      "./AdviceCard.tsx": { AdviceCard: () => null },
      "./planning-features.ts": { useExportLane: () => (job: () => Promise<unknown>) => job() },
    } : {}),
    ...(file === "DecisionPropose.tsx" ? {
      "./decision-draft.ts": decisionDraft,
      "./planning-features.ts": { usePlanningFeatures: () => [] },
      "./research-send.ts": researchSend,
      "./NextSteps.tsx": load("NextSteps.tsx"),
    } : {}),
    ...modules,
  };
  vm.runInNewContext(js, { ...globals, module: mod, exports: mod.exports, require: (id: string) => {
    if (!(id in stubs)) throw new Error(`unexpected import: ${id}`);
    return stubs[id];
  } });
  return mod.exports;
}

export function hosts(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(hosts);
  if (!node || typeof node !== "object") return [];
  const n = node as Node;
  if (typeof n.type === "function") return hosts((n.type as (p: Props) => unknown)(n.props));
  return [n, ...hosts(n.props.children)];
}
export const textOf = (n: Node): string => [n.props.children].flat(Infinity).filter((c) => typeof c === "string").join("");
export const texts = (tree: Node[]) => tree.filter((n) => n.type === "Text").map(textOf);

export function press(tree: Node[], label: string): void {
  // A control drawn as a glyph (the Settings gear) is found by its accessibility label.
  const hit = tree.find((n) => n.type === "Pressable" && (texts(hosts(n.props.children)).includes(label) || n.props.accessibilityLabel === label));
  if (!hit) throw new Error(`no pressable labelled ${label}`);
  (hit.props.onPress as () => void)();
}

// Just enough of React's hooks for one stateful component: slots are matched by call order, and
// effects run after a render when their dependencies changed. Stateful children must be stubbed.
export function hookRuntime() {
  const slots: unknown[] = [];
  const cleanups: Array<(() => void) | void> = [];
  let pending: Array<() => void> = [];
  let at = 0;
  const slot = <T>(init: () => T): [number, T] => {
    const i = at++;
    if (!(i in slots)) slots[i] = init();
    return [i, slots[i] as T];
  };
  const react = {
    useState(init: unknown) {
      const [i, value] = slot(() => (typeof init === "function" ? (init as () => unknown)() : init));
      return [value, (next: unknown) => void (slots[i] = typeof next === "function" ? (next as (v: unknown) => unknown)(slots[i]) : next)];
    },
    useRef: (init: unknown) => slot(() => ({ current: init }))[1],
    useCallback: (fn: unknown) => slot(() => fn)[1],
    useMemo(compute: () => unknown, deps: readonly unknown[]) {
      const [, memo] = slot(() => ({ deps: null as readonly unknown[] | null, value: undefined as unknown }));
      if (!memo.deps || !deps.every((d, k) => Object.is(d, memo.deps![k]))) {
        memo.deps = deps;
        memo.value = compute();
      }
      return memo.value;
    },
    useEffect(effect: () => (() => void) | void, deps: readonly unknown[]) {
      const [i, seen] = slot(() => ({ deps: null as readonly unknown[] | null }));
      if (seen.deps && deps.every((d, k) => Object.is(d, seen.deps![k]))) return;
      seen.deps = deps;
      pending.push(() => {
        cleanups[i]?.();
        cleanups[i] = effect();
      });
    },
  };
  function render(component: unknown, props: Props): Node[] {
    at = 0;
    const tree = hosts({ type: component, props });
    const due = pending;
    pending = [];
    due.forEach((run) => run());
    return tree;
  }
  // Renders, lets effects and resolved promises finish, and renders again.
  async function settle(component: unknown, props: Props): Promise<Node[]> {
    render(component, props);
    await new Promise((r) => setImmediate(r));
    return render(component, props);
  }
  // Runs every effect's cleanup, as the host does when the screen goes away.
  function unmount(): void {
    cleanups.forEach((clean, i) => { clean?.(); cleanups[i] = undefined; });
  }
  return { react, render, settle, unmount };
}
