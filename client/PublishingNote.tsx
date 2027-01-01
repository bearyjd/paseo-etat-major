import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Text } from "react-native";
import { PublishingStatus, publishingStatus } from "../shared/publishing-contract.ts";
import type { Styles } from "./styles.ts";

export function publishingText(status: PublishingStatus): string {
  switch (status.kind) {
    case "off": return "Draft pull requests are off: this host has no private GitHub file that the plugin can use. Every proposal is a patch to copy.";
    case "no-repository": return "Draft pull requests are off for this project until you save its repository here. Every proposal is a patch to copy.";
    case "ready": return `Draft pull requests for this project go to ${status.repository}, ${place(status.workspacePath)}.`;
    case "not-listed": return `Draft pull requests are off for this project: the host's private GitHub file does not allow ${status.repository}, ${place(status.workspacePath)}. Add the repository to "repositories" in that file.`;
  }
}
const place = (folder: string) => (folder ? `folder ${folder}` : "main folder");

/** Says where the saved project publishes. Asked again when the settings change. */
export function PublishingNote({ styles, revision }: { styles: Styles; revision: string | null }) {
  const ask = useRpc(publishingStatus);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    ask({}).then((reply) => PublishingStatus.parse(reply)).then((status) => publishingText(status), () => "Could not check where drafts go.")
      .then((found) => { if (current) setText(`Saved settings: ${found}`); });
    return () => { current = false; };
  }, [revision]);
  return text === null ? null : <Text style={styles.text.muted}>{text}</Text>;
}
