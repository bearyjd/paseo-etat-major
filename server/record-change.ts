import { applyPatch } from "diff";
import { parts, same } from "./discover-proposals.ts";
import { patchModifiesOnly } from "./record-patch.ts";
import type { ReviewPatch } from "./review-patch.ts";
import { TASK_LIMIT, readFeatureSource, readTaskSource } from "./task-source.ts";

/**
 * The file change a draft pull request would carry for one task or feature edit, rebuilt from État-major's patch and the
 * workspace file. The patch must modify only that file, set the edited lists to what was asked, and leave every other
 * front matter key and the body as they are, so a status or an acceptance record can never be published here. Undefined
 * when anything differs or the file cannot be read; the patch can then still be copied. Never writes.
 */
export async function prepareRecordDraftChange(
  workspace: string, kind: "task" | "feature", project: string, local: string, set: Record<string, unknown>, patch: string,
): Promise<ReviewPatch | undefined> {
  try {
    const source = await (kind === "task" ? readTaskSource : readFeatureSource)(workspace, project, `${project}/${local}`);
    if (!source || !patchModifiesOnly(patch, source.path)) return;
    const { original, path } = source;
    const proposed = applyPatch(original, patch);
    if (typeof proposed !== "string" || proposed === original || Buffer.byteLength(proposed) > TASK_LIMIT) return;
    const before = parts(original);
    const after = parts(proposed);
    if (!before || !after || after.body !== before.body) return;
    // An emptied list may be written as an empty list or left out.
    const wanted = { ...before.front, ...set };
    const written = { ...after.front, ...Object.fromEntries(Object.keys(set).map((key) => [key, after.front[key] ?? []])) };
    return same(wanted, written) ? { path, original, proposed, patch } : undefined;
  } catch {
    return;
  }
}
