import { FindingId, ResearchId } from "../shared/research-import-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";

// Pure helpers for the Link findings step. The links the person ticks are kept by the position of the feature in the
// pasted proposals; the links are spliced into the pasted text, never re-serialised.

const MAX_FEATURES = 20;

/** Selected finding ids per feature position. */
export type Links = Readonly<Record<number, readonly string[]>>;

export interface ProposedFeature {
  readonly id: string;
  readonly title: string;
}
export type FeatureList =
  | { readonly ok: true; readonly features: readonly ProposedFeature[] }
  | { readonly ok: false; readonly reason: "invalid" | "none" | "too-many" | "repeated-key" };

/**
 * Whether a JSON text that already parses repeats a key in one object. `JSON.parse` keeps the last value, so
 * rewriting the text would silently hide what État-major refuses; the walk refuses to link instead.
 */
export function hasDuplicateKeys(text: string): boolean {
  const stack: Array<{ keys: Set<string> | null; expectKey: boolean }> = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const top = stack[stack.length - 1];
    if (c === "{") stack.push({ keys: new Set(), expectKey: true });
    else if (c === "[") stack.push({ keys: null, expectKey: false });
    else if (c === "}" || c === "]") stack.pop();
    else if (c === "," && top?.keys) top.expectKey = true;
    else if (c === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      if (top?.keys && top.expectKey) {
        const key = JSON.parse(text.slice(i, end + 1)) as string;
        if (top.keys.has(key)) return true;
        top.keys.add(key);
        top.expectKey = false;
      }
      i = end;
    }
  }
  return false;
}

function parseFeatures(text: string): { features: Record<string, unknown>[]; root: Record<string, unknown> } | "invalid" | "repeated-key" {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return "invalid";
  }
  if (typeof root !== "object" || root === null || Array.isArray(root)) return "invalid";
  const features = (root as { features?: unknown }).features ?? [];
  if (!Array.isArray(features) || features.some((f) => typeof f !== "object" || f === null || Array.isArray(f))) return "invalid";
  return hasDuplicateKeys(text) ? "repeated-key" : { features: features as Record<string, unknown>[], root: root as Record<string, unknown> };
}

/** The proposed features, as plain text the person can recognise. */
export function proposedFeatures(text: string): FeatureList {
  const parsed = parseFeatures(text);
  if (typeof parsed === "string") return { ok: false, reason: parsed };
  if (parsed.features.length === 0) return { ok: false, reason: "none" };
  if (parsed.features.length > MAX_FEATURES) return { ok: false, reason: "too-many" };
  return {
    ok: true,
    features: parsed.features.map((f) => ({ id: sanitizeText(f.id, CAPS.ref), title: sanitizeText(f.title, CAPS.title) })),
  };
}

export function toggleLink(links: Links, feature: number, finding: string): Links {
  const current = links[feature] ?? [];
  const next = current.includes(finding) ? current.filter((id) => id !== finding) : [...current, finding];
  const { [feature]: _dropped, ...others } = links;
  return next.length === 0 ? others : { ...others, [feature]: next };
}

export const linkCount = (links: Links): number => Object.values(links).reduce((sum, ids) => sum + ids.length, 0);

const findingNumber = (id: string) => Number(id.slice(1));

interface Span {
  readonly start: number;
  readonly end: number;
}
interface FeatureSpan extends Span {
  readonly research: Span | null;
}

// Offsets of each object in the root `features` array and of its own `research` value. The text already parses and has
// no repeated key, so a plain scan is enough; strings are skipped whole so braces inside them are not read.
function featureSpans(text: string): FeatureSpan[] | null {
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\r\n".includes(text[i]!)) i++;
  };
  const str = (): string => {
    const start = i++;
    while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    return JSON.parse(text.slice(start, ++i)) as string;
  };
  // Skips any value and returns its span.
  const value = (): Span => {
    ws();
    const start = i;
    const c = text[i];
    if (c === '"') str();
    else if (c === "{" || c === "[") {
      let depth = 0;
      do {
        const d = text[i]!;
        if (d === '"') {
          str();
          continue;
        }
        if (d === "{" || d === "[") depth++;
        else if (d === "}" || d === "]") depth--;
        i++;
      } while (depth > 0);
    } else while (i < text.length && !",}] \t\r\n".includes(text[i]!)) i++;
    return { start, end: i };
  };
  // Calls `each` with each key and value span of the object at the cursor.
  const members = (each: (key: string, span: Span) => void) => {
    i++;
    ws();
    while (text[i] !== "}") {
      const key = str();
      ws();
      i++;
      each(key, value());
      ws();
      if (text[i] === ",") i++;
      ws();
    }
    i++;
  };
  ws();
  if (text[i] !== "{") return null;
  let found: FeatureSpan[] | null = null;
  const rootStart = i;
  i = rootStart;
  i++;
  ws();
  while (text[i] !== "}") {
    const key = str();
    ws();
    i++;
    ws();
    if (key === "features" && text[i] === "[") {
      found = [];
      i++;
      ws();
      while (text[i] !== "]") {
        const start = i;
        let research: Span | null = null;
        members((k, span) => {
          if (k === "research") research = span;
        });
        found.push({ start, end: i, research });
        ws();
        if (text[i] === ",") i++;
        ws();
      }
      i++;
    } else value();
    ws();
    if (text[i] === ",") i++;
    ws();
  }
  return found;
}

/**
 * The proposals with `research:<id>#fN` added to each ticked feature's `research` list. With nothing ticked the pasted text
 * is returned unchanged. The links are spliced into the text, so every other byte is kept. Null when the text cannot take
 * them (not JSON, a repeated key, a `research` that is not a list, a position that does not exist, or an id that is not a
 * research id and finding id). État-major checks every link.
 */
export function withResearchLinks(text: string, researchId: string, links: Links): string | null {
  const chosen = Object.entries(links).filter(([, ids]) => ids.length > 0);
  if (chosen.length === 0) return text;
  if (!ResearchId.safeParse(researchId).success) return null;
  const parsed = parseFeatures(text);
  if (typeof parsed === "string") return null;
  const spans = featureSpans(text);
  if (!spans || spans.length !== parsed.features.length) return null;
  const edits: Array<{ at: number; insert: string }> = [];
  for (const [position, ids] of chosen) {
    const feature = parsed.features[Number(position)];
    const span = spans[Number(position)];
    if (!feature || !span || ids.some((id) => !FindingId.safeParse(id).success)) return null;
    const existing = feature.research;
    if (existing !== undefined && (!Array.isArray(existing) || existing.some((r) => typeof r !== "string"))) return null;
    const have = new Set((existing as string[] | undefined) ?? []);
    const added = [...new Set(ids)].sort((a, b) => findingNumber(a) - findingNumber(b)).map((id) => `research:${researchId}#${id}`).filter((r) => !have.has(r));
    if (added.length === 0) continue;
    const items = added.map((r) => JSON.stringify(r)).join(",");
    if (span.research) {
      // Right after the last item, or right after the opening bracket of an empty list.
      let at = span.research.end - 1;
      while (" \t\r\n".includes(text[at - 1]!)) at--;
      edits.push({ at, insert: text[at - 1] === "[" ? items : `,${items}` });
    } else {
      const empty = /^\{\s*\}$/.test(text.slice(span.start, span.end));
      edits.push({ at: span.start + 1, insert: `"research":[${items}]${empty ? "" : ","}` });
    }
  }
  return edits.sort((a, b) => b.at - a.at).reduce((out, e) => out.slice(0, e.at) + e.insert + out.slice(e.at), text);
}
