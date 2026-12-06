import type { PlanningPayload } from "../shared/planning-schema.ts";
import type { ArchitectureEvidence } from "../shared/understand-schema.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";

type Link = PlanningPayload["features"][number]["architecture"][number];
type Component = PlanningPayload["components"][number];

const ref = (value: string) => sanitizeText(value, CAPS.ref);
const title = (value: string) => sanitizeText(value, CAPS.title);
const COMPONENT_ID = /^[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*)*$/;
const PATH_LIMIT = 12;

function componentView(row: Component, recording: ArchitectureEvidence | undefined) {
  const evidence = recording?.status === "recorded" ? recording.data : null;
  const matches = evidence?.components.filter((item) => item.id === row.id) ?? [];
  const match = matches.length === 1 ? matches[0] : undefined;
  const counts = evidence?.coverage.inventory === "available"
    && match?.paths.length === row.paths.length
    && match.paths.every((path, index) => path !== "[redacted location]" && path === row.paths[index])
    ? { files: match.files, symbols: evidence.artifacts[1].status === "present" ? match.symbols : null }
    : null;
  return {
    id: ref(row.id),
    label: title(row.label),
    kind: title(row.kind),
    provenance: title(row.provenance),
    parent: row.parent === null ? null : ref(row.parent),
    paths: row.paths.slice(0, PATH_LIMIT).map(ref),
    omittedPaths: Math.max(0, row.paths.length - PATH_LIMIT),
    summary: row.summary === null ? null : sanitizeText(row.summary, CAPS.prose, { allowNewline: true }),
    summaryProvenance: row.summary_provenance === null ? null : title(row.summary_provenance),
    reviewed: row.reviewed,
    recording: recording?.status,
    coverage: evidence?.coverage,
    artifacts: evidence?.artifacts,
    issues: evidence ? evidence.issues.length + evidence.omitted_issues : 0,
    counts,
  };
}

export type ComponentVm = ReturnType<typeof componentView>;
type Inspection = { kind: "resolved"; component: ComponentVm } | { kind: "unavailable"; message: string };

export interface ArchitectureRow {
  readonly ref: string;
  readonly relation: string;
  readonly state: string;
  readonly provenance: string;
  readonly inspection?: Inspection;
}

export function buildArchitectureMapper(data: Pick<PlanningPayload, "project" | "components" | "sources">, recording?: ArchitectureEvidence) {
  const prefix = `${data.project}/`;
  const declaration = data.sources.find(({ label }) => label === "Component declarations")?.status;
  const components = new Map<string, Component | null>();
  const validId = (id: string) => {
    const name = id.slice(prefix.length);
    return id.startsWith(prefix) && name.length <= 256 && COMPONENT_ID.test(name);
  };
  for (const row of data.components) {
    if (validId(row.id)) components.set(row.id, components.has(row.id) ? null : row);
  }

  function inspect(link: Link): Inspection {
    const id = link.ref.slice("component:".length);
    if (!validId(id) || (link.target !== null && link.target !== id)) {
      return { kind: "unavailable", message: "The component reference cannot be resolved for this project." };
    }
    if (declaration === "invalid" || declaration === "missing") {
      return { kind: "unavailable", message: `Component declarations are ${declaration}.` };
    }
    const row = components.get(id);
    if (row === null) return { kind: "unavailable", message: "More than one declaration has this component ID." };
    if (row === undefined || link.target === null || link.state !== "existing") {
      return { kind: "unavailable", message: "The Planning export did not resolve this component." };
    }
    return { kind: "resolved", component: componentView(row, recording) };
  }

  return (link: Link): ArchitectureRow => ({
    relation: title(link.relation), ref: ref(link.ref), state: title(link.state), provenance: title(link.provenance),
    ...(link.ref.startsWith("component:") ? { inspection: inspect(link) } : {}),
  });
}
