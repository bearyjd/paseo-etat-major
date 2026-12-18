import { FindingId, ResearchId } from "../shared/research-import-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";

// Pure helpers for the Link findings step. The links the person ticks are kept by the position of the feature in the
// pasted proposals; the pasted text itself is never edited in place.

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

/**
 * The proposals with `research:<id>#fN` added to each ticked feature's `research` list. With nothing ticked the pasted text
 * is returned unchanged. Null when the text cannot take them (not JSON, a repeated key, a `research` that is not a list, a
 * position that does not exist, or an id that is not a research id and finding id). État-major checks every link.
 */
export function withResearchLinks(text: string, researchId: string, links: Links): string | null {
  const chosen = Object.entries(links).filter(([, ids]) => ids.length > 0);
  if (chosen.length === 0) return text;
  if (!ResearchId.safeParse(researchId).success) return null;
  const parsed = parseFeatures(text);
  if (typeof parsed === "string") return null;
  for (const [position, ids] of chosen) {
    const feature = parsed.features[Number(position)];
    if (!feature || ids.some((id) => !FindingId.safeParse(id).success)) return null;
    const existing = feature.research;
    if (existing !== undefined && (!Array.isArray(existing) || existing.some((r) => typeof r !== "string"))) return null;
    const added = [...ids].sort((a, b) => findingNumber(a) - findingNumber(b)).map((id) => `research:${researchId}#${id}`);
    feature.research = [...new Set([...((existing as string[] | undefined) ?? []), ...added])];
  }
  return JSON.stringify(parsed.root, null, 2);
}
