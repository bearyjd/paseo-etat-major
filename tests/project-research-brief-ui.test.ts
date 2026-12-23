import { test } from "node:test";
import assert from "node:assert/strict";
import * as contracts from "../shared/contracts.ts";
import * as projectBrief from "../shared/project-brief.ts";
import * as viewModel from "../client/view-model.ts";
import { makeStyles } from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, hosts, load, press, texts, type Props } from "./ui-harness.ts";

function panel(reply: unknown, waitForCopy = Promise.resolve(), send: Props | null = null, version?: string) {
  const rt = hookRuntime();
  const calls: string[][] = [];
  const inputs: unknown[] = [];
  const copied: string[] = [];
  const { ProjectResearchBrief } = load("ProjectResearchBrief.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput", Pressable: "Pressable" },
    "@getpaseo/plugin/client": {
      useRpc: (contract: { name: string }) => async (input: { revision: string }) => (inputs.push({ ...input }), calls.push([contract.name, input.revision]), reply),
    },
    "@getpaseo/plugin/client/ui": { copyText: async (value: string) => { copied.push(value); await waitForCopy; } },
    "../shared/contracts.ts": contracts,
    "../shared/project-brief.ts": projectBrief,
    "./controls.tsx": load("controls.tsx"),
    "./view-model.ts": viewModel,
    "./BriefSend.tsx": { BriefSend: (p: Props) => ({ type: "SendStub", props: { project: p.project, text: p.text, host: p.hostId } }) },
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), revision: "1", send, ...(version ? { version } : {}) };
  return { calls, inputs, props, copied, settle: () => rt.settle(ProjectResearchBrief, props) };
}

test("brief is generated only on request and only explicit Copy writes to the clipboard", async () => {
  const text = "# Project competitor research and roadmap brief\n\nProject: harbor\n";
  const p = panel({ ok: true, data: text });
  const initial = await p.settle();
  assert.deepEqual(p.calls, []);
  press(initial, "Generate project brief");
  const preview = await p.settle();
  assert.deepEqual(p.calls, [["etat-major.research-brief.generate", "1"]]);
  assert(preview.some(node => node.type === "TextInput" && node.props.editable === false && node.props.value === text));
  assert.deepEqual(p.copied, []);
  press(preview, "Copy brief");
  assert.deepEqual(p.copied, [text]);
  press(await p.settle(), "Close brief");
  assert(!(await p.settle()).some(node => node.type === "TextInput"));
});

test("an older exporter gives a fixed version message and no Copy action", async () => {
  const p = panel({ ok: false, code: "VERSION_UNSUPPORTED" });
  press(await p.settle(), "Generate project brief");
  const failed = await p.settle();
  assert(texts(failed).includes("Project research briefs require État-major v0.5.1 or newer. This is fixed on the host. Check etat-major --version."));
  assert(!texts(failed).includes("Copy brief"));
});

test("closing a brief discards its pending clipboard notice", async () => {
  let finishCopy!: () => void;
  const p = panel({ ok: true, data: "brief" }, new Promise<void>(resolve => { finishCopy = resolve; }));
  press(await p.settle(), "Generate project brief");
  const preview = await p.settle();
  press(preview, "Copy brief");
  press(preview, "Close brief");
  press(await p.settle(), "Generate project brief");
  finishCopy();
  assert(!texts(await p.settle()).includes("Research brief copied."));
});

test("a refused executable shows its own fixed reason, and no reason shows the general text", async () => {
  for (const reason of ["FILE_WRITABLE", "OWNER_UNKNOWN"] as const) {
    const p = panel({ ok: false, code: "EXE_INVALID", reason });
    press(await p.settle(), "Generate project brief");
    const { sentence, hint } = viewModel.errorView("EXE_INVALID", reason);
    // The card has no Try again button, so its Generate button is named instead.
    assert(texts(await p.settle()).includes(`${sentence} ${hint.replace("tap Try again", "tap Generate project brief again")}`), reason);
  }
  const general = viewModel.errorView("EXE_INVALID");
  const p = panel({ ok: false, code: "EXE_INVALID" });
  press(await p.settle(), "Generate project brief");
  assert(texts(await p.settle()).includes(`${general.sentence} ${general.hint} Close the brainstorm to open Settings.`));
});

test("Send to session is offered only beside a ready brief and only when a project and host navigation are known", async () => {
  const target = { hostId: "host-1", project: "harbor", openAgent: () => {} };
  for (const [send, shown] of [[target, true], [null, false], [{ ...target, project: "" }, false]] as const) {
    const p = panel({ ok: true, data: "brief text" }, Promise.resolve(), send);
    const idle = await p.settle();
    assert(!idle.some(node => node.type === "SendStub"), "not before a brief exists");
    press(idle, "Generate project brief");
    const preview = await p.settle();
    const stub = preview.find(node => node.type === "SendStub");
    assert.equal(Boolean(stub), shown);
    if (stub) assert.deepEqual({ ...stub.props }, { project: "harbor", text: "brief text", host: "host-1" });
    press(preview, "Close brief");
    assert(!(await p.settle()).some(node => node.type === "SendStub"));
  }
});

const KIND_LABELS = ["Competitors and roadmap", "Feature comparison", "Market"];
const kindTabs = (tree: Awaited<ReturnType<ReturnType<typeof panel>["settle"]>>) => tree.filter((n) => n.type === "Pressable" && n.props.accessibilityRole === "tab");
const NEEDS_09 = "Feature comparison and market briefs need État-major 0.9.0 or newer. Update État-major on the host, then refresh Discover. The project brief works as it is.";
const NEEDS_051 = "Project research briefs need État-major 0.5.1 or newer, and feature comparison and market briefs need 0.9.0 or newer. Update État-major on the host, then refresh Discover.";

test("with exporter 0.9.0 the brief kinds are a fixed choice, and choosing one asks and sends nothing", async () => {
  const target = { hostId: "host-1", project: "harbor", openAgent: () => {} };
  const p = panel({ ok: true, data: "market text" }, Promise.resolve(), target, "0.9.0");
  let tree = await p.settle();
  assert.deepEqual(kindTabs(tree).map((n) => [texts(hosts(n.props.children))[0], (n.props.accessibilityState as { selected: boolean }).selected]),
    KIND_LABELS.map((label, i) => [label, i === 0]));
  assert(!tree.some((n) => n.type === "TextInput"), "no free text field for the kind");
  assert(!texts(tree).includes(NEEDS_09));
  press(tree, "Market");
  tree = await p.settle();
  assert.deepEqual(p.inputs, []);
  assert(!tree.some((n) => n.type === "SendStub"));
  press(tree, "Generate project brief");
  tree = await p.settle();
  assert.deepEqual(p.inputs, [{ revision: "1", kind: "market" }]);
  assert(texts(tree).includes("Project research brief: Market"));
  assert(tree.some((n) => n.type === "TextInput" && n.props.value === "market text"));
  assert.equal(kindTabs(tree).length, 0, "the kind cannot change under a brief on screen");
  assert.deepEqual({ ...tree.find((n) => n.type === "SendStub")!.props }, { project: "harbor", text: "market text", host: "host-1" });
  assert.deepEqual(p.copied, []);
});

test("the current brief is asked for exactly as before, with no kind", async () => {
  const p = panel({ ok: true, data: "brief" }, Promise.resolve(), null, "0.9.0");
  press(await p.settle(), "Generate project brief");
  await p.settle();
  assert.deepEqual(p.inputs, [{ revision: "1" }]);
});

test("an exporter from 0.5.1 to 0.8.x keeps the current brief, offers no kind and says what the other two need", async () => {
  for (const version of ["0.5.1", "0.8.9"]) {
    const p = panel({ ok: true, data: "brief" }, Promise.resolve(), null, version);
    const tree = await p.settle();
    assert.equal(kindTabs(tree).length, 0, version);
    assert(texts(tree).includes(NEEDS_09), version);
    assert(!texts(tree).includes(NEEDS_051), version);
    press(tree, "Generate project brief");
    await p.settle();
    assert.deepEqual(p.inputs, [{ revision: "1" }], version);
  }
});

test("an exporter below 0.5.1 is not told the project brief works, and its refusal agrees", async () => {
  for (const version of ["0.1.0", "0.5.0"]) {
    const p = panel({ ok: false, code: "VERSION_UNSUPPORTED" }, Promise.resolve(), null, version);
    const tree = await p.settle();
    assert.equal(kindTabs(tree).length, 0, version);
    assert(texts(tree).includes(NEEDS_051), version);
    assert(!texts(tree).some((text) => text.includes("works as it is")), version);
    assert.deepEqual(p.inputs, [], version);
    press(tree, "Generate project brief");
    const failed = await p.settle();
    assert.deepEqual(p.inputs, [{ revision: "1" }], version);
    assert(texts(failed).includes("Project research briefs require État-major v0.5.1 or newer. This is fixed on the host. Check etat-major --version."), version);
    assert(!texts(failed).includes("Copy brief"), version);
  }
});

test("exporter 0.9.0 offers the kinds and shows neither version message", async () => {
  const tree = await panel({ ok: true, data: "brief" }, Promise.resolve(), null, "0.9.0").settle();
  assert.equal(kindTabs(tree).length, 3);
  assert(!texts(tree).includes(NEEDS_09));
  assert(!texts(tree).includes(NEEDS_051));
});

test("the message follows the exporter version of the export now on screen", async () => {
  const p = panel({ ok: true, data: "brief" }, Promise.resolve(), null, "0.5.0");
  assert(texts(await p.settle()).includes(NEEDS_051));
  p.props.version = "0.5.1";
  let tree = await p.settle();
  assert(texts(tree).includes(NEEDS_09));
  assert(!texts(tree).includes(NEEDS_051));
  p.props.version = "0.9.0";
  tree = await p.settle();
  assert(!texts(tree).includes(NEEDS_09));
  assert(!texts(tree).includes(NEEDS_051));
});

test("a kind chosen before the exporter went back to 0.8.x is not asked for", async () => {
  const p = panel({ ok: true, data: "brief" }, Promise.resolve(), null, "0.9.0");
  press(await p.settle(), "Market");
  p.props.version = "0.8.0";
  press(await p.settle(), "Generate project brief");
  await p.settle();
  assert.deepEqual(p.inputs, [{ revision: "1" }]);
});

test("where the exporter version is not known (Brainstorm) there is no choice and no message", async () => {
  const tree = await panel({ ok: true, data: "brief" }).settle();
  assert.equal(kindTabs(tree).length, 0);
  assert(!texts(tree).includes(NEEDS_09));
  assert(!texts(tree).includes(NEEDS_051));
});

test("a new kind refused for the exporter version says 0.9.0, not 0.5.1, and choosing again clears it", async () => {
  const p = panel({ ok: false, code: "VERSION_UNSUPPORTED" }, Promise.resolve(), null, "0.9.0");
  press(await p.settle(), "Feature comparison");
  press(await p.settle(), "Generate project brief");
  const message = "This brief needs État-major 0.9.0 or newer, in the range this plugin supports. This is fixed on the host. Check etat-major --version.";
  assert(texts(await p.settle()).includes(message));
  press(await p.settle(), "Market");
  assert(!texts(await p.settle()).includes(message));
});
