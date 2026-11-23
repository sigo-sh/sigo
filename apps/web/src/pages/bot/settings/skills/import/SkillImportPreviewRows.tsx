// 导入预览的几行（SIGLA-2487，ADR-0307 §2「落库前必经预览」）：参考资料、已丢弃文件（正文提到的单独提示）、扫描结果、容量占用与超出量。只渲染，
// 解析与计算在 `@sigla/bot`（`parseSkillUpload` / `skillImportCapacity`）。
import type { ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  SkillCapacityLine,
  SkillImportCapacity,
  SkillReference,
  SkillScanResult,
} from "@sigla/skills";
import { skillTextLength } from "@sigla/skills/shell";
import { cn } from "@sigla/uikit/lib/utils";
import { Badge } from "@sigla/uikit/ui/badge";

import { skillScanFindingText } from "../skillTrustCopy";

export function PreviewRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground text-label">{label}</span>
      <div className="text-body">{children}</div>
    </div>
  );
}

export function ImportReferencesRow({
  references,
}: {
  readonly references: readonly SkillReference[];
}) {
  const { t, i18n } = useLingui();
  if (references.length === 0) return null;
  return (
    <PreviewRow label={t`References`}>
      <ul className="flex flex-col gap-1" data-testid="bot-skill-import-references">
        {references.map((reference) => (
          <li key={reference.path} className="text-label flex items-center gap-2">
            <code>{reference.path}</code>
            <span className="text-muted-foreground">
              {i18n._(
                msg({ message: `${i18n.number(skillTextLength(reference.content))} characters` }),
              )}
            </span>
          </li>
        ))}
      </ul>
    </PreviewRow>
  );
}

export function ImportDroppedRow({
  dropped,
  referenced,
}: {
  readonly dropped: readonly string[];
  readonly referenced: readonly string[];
}) {
  const { t, i18n } = useLingui();
  if (dropped.length === 0) return null;
  return (
    <PreviewRow label={t`Not imported`}>
      <div className="flex flex-col gap-2" data-testid="bot-skill-import-dropped">
        <span className="text-muted-foreground text-label">
          {t`Skills only keep SKILL.md and text files in references/ (.md, .txt, .csv, .json). These files were left out:`}
        </span>
        <ul className="flex flex-col gap-1">
          {dropped.map((path) => (
            <li key={path} className="text-label">
              <code>{path}</code>
            </li>
          ))}
        </ul>
        {referenced.length > 0 && (
          <p
            className="text-warning text-label"
            role="alert"
            data-testid="bot-skill-import-dropped-referenced"
          >
            {i18n._(
              msg({
                message: `The instructions mention files that won’t be imported: ${referenced.join(", ")}. Your bots won’t be able to open them.`,
              }),
            )}
          </p>
        )}
      </div>
    </PreviewRow>
  );
}

export function ImportScanRow({ scan }: { readonly scan: SkillScanResult }) {
  const { t, i18n } = useLingui();
  return (
    <PreviewRow label={t`Safety check`}>
      {scan.findings.length === 0 ? (
        <span className="text-label" data-testid="bot-skill-import-scan-clean">
          {t`Nothing found.`}
        </span>
      ) : (
        <ul className="flex flex-col gap-1" data-testid="bot-skill-import-scan">
          {scan.findings.map((finding) => (
            <li
              key={`${finding.rule}-${finding.location}-${String(finding.line)}`}
              className="text-label flex items-center gap-2"
            >
              <Badge variant="secondary" color={finding.tier === "warn" ? "orange" : "red"}>
                {finding.tier === "warn" ? t`Note` : t`Blocked`}
              </Badge>
              {skillScanFindingText(i18n, finding)}
            </li>
          ))}
        </ul>
      )}
    </PreviewRow>
  );
}

export function ImportCapacityRow({ capacity }: { readonly capacity: SkillImportCapacity }) {
  const { t, i18n } = useLingui();
  return (
    <PreviewRow label={t`Space`}>
      <ul className="flex flex-col gap-1" data-testid="bot-skill-import-usage">
        <CapacityItem
          line={capacity.skill}
          text={i18n._(
            msg({
              message: `This skill: ${i18n.number(capacity.skill.used)} of ${i18n.number(capacity.skill.limit)} characters`,
            }),
          )}
        />
        <CapacityItem
          line={capacity.count}
          text={i18n._(
            msg({
              message: `After import: ${i18n.number(capacity.count.used)} of ${i18n.number(capacity.count.limit)} skills`,
            }),
          )}
        />
        <CapacityItem
          line={capacity.contentChars}
          text={i18n._(
            msg({
              message: `After import: ${i18n.number(capacity.contentChars.used)} of ${i18n.number(capacity.contentChars.limit)} characters in your library`,
            }),
          )}
        />
      </ul>
    </PreviewRow>
  );
}

/** 容量的一行：超了标红并给超出量。 */
function CapacityItem({ line, text }: { readonly line: SkillCapacityLine; readonly text: string }) {
  const { i18n } = useLingui();
  return (
    <li className={cn("text-label", line.over > 0 ? "text-destructive" : "text-muted-foreground")}>
      {text}
      {line.over > 0 &&
        ` · ${i18n._(msg({ message: `${i18n.number(line.over)} over the limit` }))}`}
    </li>
  );
}
