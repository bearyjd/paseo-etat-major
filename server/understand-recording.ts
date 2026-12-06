import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { UnderstandRecording, type ArchitectureEvidence } from "../shared/understand-schema.ts";
import { MAX_INPUT_BYTES } from "./validate-input.ts";

export async function readUnderstandRecording(path: string, project: string): Promise<ArchitectureEvidence> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size > MAX_INPUT_BYTES) return { status: "invalid" };
      const bytes = Buffer.alloc(before.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      const after = await file.stat();
      if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) return { status: "invalid" };
      const parsed = UnderstandRecording.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length))));
      if (!parsed.success) return { status: "invalid" };
      if (parsed.data.project !== project) return { status: "project-mismatch" };
      return { status: "recorded", data: parsed.data };
    } finally {
      await file.close();
    }
  } catch (error) {
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
    return { status: code === "ENOENT" ? "missing" : "invalid" };
  }
}
