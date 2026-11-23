import { relative } from "node:path";

import type { ArtifactReference } from "./model.types";
import { isRecord } from "./snapshot-schema";

export function toPlaywrightArtifacts(
  results: Array<Record<string, unknown>>,
  repoRoot: string,
): ArtifactReference[] {
  return results.flatMap((result, index) => {
    if (!Array.isArray(result["attachments"])) return [];
    const attempt = typeof result["retry"] === "number" ? result["retry"] : index;
    return result["attachments"].flatMap((attachment) => {
      if (!isRecord(attachment) || typeof attachment["name"] !== "string") return [];
      if (typeof attachment["path"] !== "string") return [];
      return [
        {
          name: attachment["name"],
          path: relative(repoRoot, attachment["path"]).replaceAll("\\", "/"),
          ...(typeof attachment["contentType"] === "string"
            ? { mimeType: attachment["contentType"] }
            : {}),
          role:
            attachment["name"] === "trace"
              ? "trace"
              : typeof attachment["contentType"] === "string" &&
                  attachment["contentType"].startsWith("image/")
                ? "screenshot"
                : "other",
          attempt,
        },
      ];
    });
  });
}
