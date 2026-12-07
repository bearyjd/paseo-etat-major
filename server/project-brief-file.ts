import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { PROJECT_BRIEF_LIMIT } from "../shared/project-brief.ts";

type ReadBrief = { ok: true; data: string } | { ok: false; code: "EXPORT_FAILED" | "OUTPUT_TOO_LARGE" };

export async function readProjectBrief(path: string): Promise<ReadBrief> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await file.stat();
      if (!before.isFile() || before.uid !== process.getuid?.() || (before.mode & 0o077) !== 0 || before.nlink !== 1) {
        return { ok: false, code: "EXPORT_FAILED" };
      }
      if (before.size > PROJECT_BRIEF_LIMIT) return { ok: false, code: "OUTPUT_TOO_LARGE" };
      const bytes = Buffer.alloc(before.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      const after = await file.stat();
      if (length !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
        return { ok: false, code: "EXPORT_FAILED" };
      }
      return { ok: true, data: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length)) };
    } finally {
      await file.close();
    }
  } catch {
    return { ok: false, code: "EXPORT_FAILED" };
  }
}
