// The brainstorm walk's draft and limits. Pure. The draft is held only by the open screen: nothing here stores or sends it.

export const STEPS = ["What exists", "Research brief", "Import findings", "Approaches", "Questions", "Why this order", "Proposals", "Link findings", "Patch"] as const;

// What each step feeds, one line under the step title. Read against what the walk sends: only the pasted answer (once its
// import is previewed), the proposals text and the ticked links reach the patch builder; approaches, questions and the
// order rationale reach only notesText. tests/brainstorm-feeds.test.ts checks every line against that behaviour.
export const STEP_LINES = [
  "Reference only. Not in the patch or the notes.",
  "Reference only. Not in the patch or the notes.",
  "Goes into the patch once you preview the import. Optional.",
  "Notes only, not in the patch. Optional.",
  "Notes only, not in the patch. Optional.",
  "Notes only, not in the patch. Optional.",
  "Goes into the patch. Needed to prepare it.",
  "Goes into the patch, as research links. Optional.",
  "The patch is built from Import findings, Proposals and Link findings. Your notes come from Approaches, Questions and Why this order.",
] as const;

export const MIN_APPROACHES = 2;
export const MAX_APPROACHES = 3;
export const MAX_QUESTIONS = 5;

export interface Approach {
  readonly name: string;
  readonly summary: string;
  readonly tradeoffs: string;
  readonly whyNot: string;
}
export interface Question {
  readonly question: string;
  readonly answer: string;
}
export interface Draft {
  readonly approaches: readonly Approach[];
  // Index into approaches, or null while none is picked.
  readonly picked: number | null;
  readonly questions: readonly Question[];
  readonly rationale: string;
  readonly proposal: string;
  // The pasted research answer, for the import preview. Nothing sends it anywhere but the plugin's own preview.
  readonly answer: string;
}

const APPROACH: Approach = { name: "", summary: "", tradeoffs: "", whyNot: "" };

export const emptyDraft = (): Draft => ({ approaches: [APPROACH, APPROACH], picked: null, questions: [], rationale: "", proposal: "", answer: "" });

export const addApproach = (d: Draft): Draft =>
  d.approaches.length >= MAX_APPROACHES ? d : { ...d, approaches: [...d.approaches, APPROACH] };

export function removeApproach(d: Draft, at: number): Draft {
  if (d.approaches.length <= MIN_APPROACHES) return d;
  const picked = d.picked === null || d.picked === at ? null : d.picked > at ? d.picked - 1 : d.picked;
  return { ...d, picked, approaches: d.approaches.filter((_, i) => i !== at) };
}

export const addQuestion = (d: Draft): Draft =>
  d.questions.length >= MAX_QUESTIONS ? d : { ...d, questions: [...d.questions, { question: "", answer: "" }] };

export const hasDraft = (d: Draft): boolean =>
  [d.rationale, d.proposal, d.answer, ...d.approaches.flatMap((a) => Object.values(a)), ...d.questions.flatMap((q) => Object.values(q))]
    .some((text) => text.trim() !== "");

// Keeps a value that runs over several lines under its label.
const indent = (text: string) => text.trim().replaceAll("\n", "\n   ");
const line = (label: string, text: string): string[] => (text.trim() === "" ? [] : [`   ${label}: ${indent(text)}`]);

/** The approaches, answers and rationale as plain text for a commit message or pull request description. Empty when there are none. */
export function notesText(project: string, d: Draft): string {
  const approaches = d.approaches.flatMap((a, i) => {
    if (d.picked !== i && Object.values(a).every((text) => text.trim() === "")) return [];
    const state = d.picked === null ? "" : d.picked === i ? " (picked)" : " (not picked)";
    return [
      `${i + 1}. ${indent(a.name) || "Unnamed approach"}${state}`,
      ...line("Summary", a.summary),
      ...line("Trade-offs", a.tradeoffs),
      ...(d.picked === i ? [] : line("Why not", a.whyNot)),
    ];
  });
  // Empty slots are left out, and the others keep the numbers shown on screen.
  const questions = d.questions.flatMap((q, i) => (q.question.trim() === "" && q.answer.trim() === "" ? [] : [
    `${i + 1}. ${indent(q.question) || "Question not written"}`,
    q.answer.trim() === "" ? "   Open: no answer yet" : `   Answer: ${indent(q.answer)}`,
  ]));
  const sections = [
    ...(approaches.length ? [["Approaches", ...approaches]] : []),
    ...(questions.length ? [["Clarifying questions", ...questions]] : []),
    ...(d.rationale.trim() ? [["Why this order", d.rationale.trim()]] : []),
  ];
  return sections.length ? [`Brainstorm notes: ${project}`, ...sections.map((s) => s.join("\n"))].join("\n\n") : "";
}

/** Says which pasted record a field error is about. The builder counts from 0. */
export function recordHint(message: string): string | null {
  const hit = /^Field '(milestones|features)\.(\d{1,2})\b/.exec(message);
  return hit ? `That is ${hit[1] === "features" ? "feature" : "milestone"} ${Number(hit[2]) + 1} in your list.` : null;
}
