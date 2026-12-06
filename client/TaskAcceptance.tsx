import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { reviewDetails, type TaskReviewDetails } from "../shared/review-contract.ts";
import type { Styles } from "./styles.ts";

export function TaskAcceptance({ styles, taskId, exportedAt }: {
  styles: Styles; taskId: string; exportedAt: string;
}) {
  const request = useRpc(reviewDetails);
  const rpc = useRef(request);
  rpc.current = request;
  const [details, setDetails] = useState<TaskReviewDetails | null>(null);

  useEffect(() => {
    let current = true;
    setDetails(null);
    const apply = (result: TaskReviewDetails) => { if (current) setDetails(result); };
    void rpc.current({ task: taskId }).then(apply, () => apply({ kind: "unavailable" }));
    return () => { current = false; };
  }, [taskId, exportedAt]);

  return (
    <View style={styles.card}>
      <Text style={styles.text.heading}>Acceptance criteria</Text>
      {details?.kind === "available" ? (
        <>
          {details.criteria.length === 0 && details.omitted === 0 ?
            <Text style={styles.text.muted}>No acceptance criteria recorded.</Text> : null}
          {details.criteria.map((text, index) => (
            <Text key={index} style={styles.text.body}>{`• ${text}`}</Text>
          ))}
          {details.omitted > 0 ? <Text style={styles.text.warning}>{`${details.omitted} more criteria unavailable in this view.`}</Text> : null}
          {details.accepted ? (
            <Text style={styles.text.success}>{`Accepted by ${details.accepted.by} · ${details.accepted.on}`}</Text>
          ) : null}
        </>
      ) : details === null ? <Text style={styles.text.muted}>Loading acceptance criteria.</Text>
        : <Text style={styles.text.warning}>The source task could not be matched. Refresh Planning and try again.</Text>}
    </View>
  );
}
