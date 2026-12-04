// Stable État-major ids, used to join the Planning and Discover exports. A value that is not in
// the exporter's own format is never used as a link (null), so a join is never made on hostile or
// mangled text. The formats are narrow enough that an accepted id needs no sanitizing.

const PROJECT_LOCAL = /^[a-z0-9][a-z0-9_-]{0,127}\/[0-9]{1,32}$/; // features and tasks
const GLOBAL = /^[0-9]{1,32}$/; // research and decisions
const FINDING = /^[A-Za-z0-9_-]{1,64}$/;

const match = (re: RegExp, s: string): string | null => (re.test(s) ? s : null);
export const localId = (s: string): string | null => match(PROJECT_LOCAL, s);
export const globalId = (s: string): string | null => match(GLOBAL, s);
export const findingId = (s: string): string | null => match(FINDING, s);

export interface ResearchTarget {
  readonly researchId: string;
  // Null when the whole record is cited.
  readonly findingId: string | null;
}

// "research:0001" or "research:0001#f1".
export function researchTarget(ref: string): ResearchTarget | null {
  const m = /^research:([0-9]{1,32})(?:#([A-Za-z0-9_-]{1,64}))?$/.exec(ref);
  return m ? { researchId: m[1]!, findingId: m[2] ?? null } : null;
}

export type Found<T> = { readonly kind: "one"; readonly row: T } | { readonly kind: "none" } | { readonly kind: "many" };

// Ids should be unique; when they are not, nothing is picked.
export function findOne<T>(rows: readonly T[], idOf: (row: T) => string | null, id: string): Found<T> {
  const hits = rows.filter((r) => idOf(r) === id);
  return hits.length === 1 ? { kind: "one", row: hits[0]! } : { kind: hits.length === 0 ? "none" : "many" };
}
