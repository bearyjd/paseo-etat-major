import { Text, TextInput, View } from "react-native";
import { ANSWER_LIMIT, type ImportFinding, type ImportPreviewResult } from "../shared/research-import-contract.ts";
import { utf8Length } from "../shared/roadmap-preview-contract.ts";
import { CAPS, sanitizeText } from "../shared/sanitize.ts";
import { Button } from "./controls.tsx";
import type { FeatureList, Links } from "./research-links.ts";
import type { WalkStyles } from "./styles.ts";

// The Import findings and Link findings steps of the brainstorm walk. Neither holds state: BrainstormWalk owns it.
// Nothing here is sent anywhere but the plugin's own preview, and nothing is written.

type Failed = Extract<ImportPreviewResult, { ok: false }>;
export type Imported =
  | { readonly kind: "idle" | "busy" }
  | { readonly kind: "ok"; readonly id: string; readonly patch: string; readonly findings: readonly ImportFinding[] }
  | ({ readonly kind: "failed" } & Omit<Failed, "ok">);

export const IMPORT_FAILURES: Record<Failed["code"], string> = {
  refused: "État-major did not accept the answer.",
  "too-large": "The answer is over the 128 KiB limit.",
  "exporter-too-old": "Importing findings needs État-major 0.8.0 or newer. Update État-major to use this step. The other steps work as they are.",
  "settings-changed": "The settings changed, so nothing was previewed. Preview the import again.",
  unavailable: "The import could not be previewed. Check the connection and Settings, then try again.",
};

// Hidden and reordering characters are shown as a marker; copying keeps what was returned.
const visible = (text: string) => text.replace(/(?![­‌‍])[\p{C}\p{Zl}\p{Zp}]/gu, (char) => ("\r\n\t".includes(char) ? char : "�"));

export function ImportStep({ styles, answer, imported, blocked, canCopy, copyFailed, notice, onAnswer, onPreview, onCopy }: {
  styles: WalkStyles; answer: string; imported: Imported; blocked: boolean; canCopy: boolean; copyFailed: boolean; notice: string;
  onAnswer: (answer: string) => void; onPreview: () => void; onCopy: (text: string) => void;
}) {
  const tooBig = utf8Length(answer) > ANSWER_LIMIT;
  const busy = imported.kind === "busy";
  return (
    <View style={styles.loose}>
      <View style={styles.card}>
        <Text style={styles.text.muted}>Paste the findings from the research answer: only the `### F&lt;n&gt;` blocks, with no other text. Nothing is sent from here and nothing is written. The preview shows the patch that would record them as ai-generated and unreviewed findings.</Text>
        <Text style={styles.text.warning}>Open every source link yourself before you rely on a finding. A finding without a source URL and date stays unsourced.</Text>
        <Text style={styles.text.strong}>Research answer</Text>
        <TextInput accessibilityLabel="Research answer" multiline autoCapitalize="none" autoCorrect={false} spellCheck={false}
          value={answer} onChangeText={onAnswer} placeholder={"### F1\nClaim: ...\nSource URL: ...\nDate: YYYY-MM-DD"}
          placeholderTextColor={styles.text.muted.color} style={[styles.area, styles.text.patch]} />
        {tooBig ? <Text accessibilityRole="alert" style={styles.text.warning}>This text is over the 128 KiB limit. Paste only the findings.</Text> : null}
        {blocked ? <Text style={styles.text.warning}>The settings changed. Acknowledge the change above before you preview.</Text> : null}
        <Button styles={styles} label={busy ? "Previewing import" : "Preview import"} disabled={busy || blocked || tooBig || answer.trim() === ""} onPress={onPreview} />
      </View>
      {imported.kind === "failed" ? (
        <View accessibilityRole="alert" style={styles.cardDanger}>
          <Text style={styles.text.dangerStrong}>{IMPORT_FAILURES[imported.code]}</Text>
          {imported.message ? <Text style={styles.text.body}>{sanitizeText(imported.message, CAPS.prose)}</Text> : null}
          {imported.code === "refused" ? <Text style={styles.text.body}>Correct the answer and preview again.</Text> : null}
        </View>
      ) : null}
      {imported.kind === "ok" ? (
        <View style={styles.card}>
          <Text style={styles.text.heading}>{`Research ${imported.id} would be created with ${imported.findings.length} ${imported.findings.length === 1 ? "finding" : "findings"}.`}</Text>
          <Text style={styles.text.muted}>The findings are ai-generated and unreviewed until you check their sources and record that review.</Text>
          {imported.findings.map((f) => <Text key={f.id} style={styles.text.body}>{`${f.id}: ${sanitizeText(f.text, CAPS.prose)}`}</Text>)}
          <Text style={styles.text.muted}>On the next steps you can link these findings to the features you propose.</Text>
          {canCopy ? <Button styles={styles} label="Copy import patch" onPress={() => onCopy(imported.patch)} /> : null}
          {notice ? <Text accessibilityLiveRegion="polite" style={styles.text.muted}>{notice}</Text> : null}
          <Text selectable={visible(imported.patch) === imported.patch || !canCopy || copyFailed} style={styles.text.patch}>{visible(imported.patch)}</Text>
        </View>
      ) : null}
    </View>
  );
}

const FEATURE_PROBLEMS: Record<Extract<FeatureList, { ok: false }>["reason"], string> = {
  invalid: "The proposals are not a JSON object with a features list. Go back to Proposals and correct them.",
  none: "There are no features in the proposals yet. Go back to Proposals and paste the JSON object.",
  "too-many": "The proposals hold more than 20 features. Go back to Proposals and split them.",
  "repeated-key": "The proposals repeat a key, so the walk will not rewrite them to add links. Go back to Proposals and remove the repeated key.",
};

export function LinkStep({ styles, imported, features, links, onToggle }: {
  styles: WalkStyles; imported: Imported; features: FeatureList; links: Links; onToggle: (feature: number, finding: string) => void;
}) {
  if (imported.kind !== "ok") {
    return <Text style={styles.text.muted}>Preview the import first. The findings it lists are what you can link here. If you have no research answer, skip this step.</Text>;
  }
  if (!features.ok) return <Text style={styles.text.warning}>{FEATURE_PROBLEMS[features.reason]}</Text>;
  const total = Object.values(links).reduce((sum, ids) => sum + ids.length, 0);
  return (
    <View style={styles.loose}>
      <Text style={styles.text.muted}>Tick the findings that support each feature's own claim. A link says a finding backs the feature; it does not make the finding reviewed. État-major refuses a link that does not resolve.</Text>
      <View style={styles.card}>
        <Text style={styles.text.heading}>{`Findings in research ${imported.id}`}</Text>
        {imported.findings.map((f) => <Text key={f.id} style={styles.text.body}>{`${f.id}: ${sanitizeText(f.text, CAPS.prose)}`}</Text>)}
      </View>
      {features.features.map((feature, at) => {
        const chosen = links[at] ?? [];
        const n = at + 1;
        return (
          <View key={at} style={styles.card}>
            <Text style={styles.text.heading}>{`Feature ${n}: ${feature.title || "Untitled"}${feature.id ? ` (${feature.id})` : ""}`}</Text>
            <Text style={styles.text.muted}>{chosen.length ? `Linked: ${chosen.join(", ")}` : "No findings linked."}</Text>
            {imported.findings.map((f) => (
              <Button key={f.id} styles={styles} label={chosen.includes(f.id) ? `Unlink ${f.id} from feature ${n}` : `Link ${f.id} to feature ${n}`} onPress={() => onToggle(at, f.id)} />
            ))}
          </View>
        );
      })}
      <Text accessibilityLiveRegion="polite" style={styles.text.strong}>{`${total} ${total === 1 ? "link" : "links"} will be added as research:${imported.id}#fN.`}</Text>
    </View>
  );
}
