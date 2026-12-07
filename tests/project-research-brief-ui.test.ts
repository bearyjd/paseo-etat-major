import { test } from "node:test";
import assert from "node:assert/strict";
import * as contracts from "../shared/contracts.ts";
import { makeStyles } from "../client/styles.ts";
import { sentinelTheme } from "./sentinel-theme.ts";
import { hookRuntime, load, press, texts, type Props } from "./ui-harness.ts";

function panel(reply: unknown, waitForCopy = Promise.resolve()) {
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
  });
  const props: Props = { styles: makeStyles(sentinelTheme, { compact: true }), revision: "1" };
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
  assert(texts(failed).includes("Project research briefs require État-major v0.5.1 or newer."));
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
