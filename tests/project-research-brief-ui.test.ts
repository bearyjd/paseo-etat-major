import { test } from "node:test";
import assert from "node:assert/strict";
import * as contracts from "../shared/contracts.ts";
import * as viewModel from "../client/view-model.ts";
import { makeStyles } from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

function panel(reply: unknown, waitForCopy = Promise.resolve(), send: Props | null = null) {
  const rt = hookRuntime();
  const calls: string[][] = [];
  const copied: string[] = [];
  const { ProjectResearchBrief } = load("ProjectResearchBrief.tsx", {
    react: rt.react,
    "react-native": { Text: "Text", View: "View", TextInput: "TextInput" },
    "@getpaseo/plugin/client": {
      useRpc: (contract: { name: string }) => async (input: { revision: string }) => (calls.push([contract.name, input.revision]), reply),
    },
    "@getpaseo/plugin/client/ui": { copyText: async (value: string) => { copied.push(value); await waitForCopy; } },
    "../shared/contracts.ts": contracts,
    "./controls.tsx": load("controls.tsx"),
    "./view-model.ts": viewModel,
    "./BriefSend.tsx": { BriefSend: (p: Props) => ({ type: "SendStub", props: { project: p.project, text: p.text, host: p.hostId } }) },
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), revision: "1", send };
  return { calls, copied, settle: () => rt.settle(ProjectResearchBrief, props) };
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
