// 两个 skill 版本按字段的统一格式（unified）行 diff（SIGLA-2484，ADR-0307 §7.3）：History 的 Compare / 恢复预览与编辑器保存冲突共用。
// diff 本身是 `@sigla/bot` 的纯函数，这里只渲染。视觉以设计稿票为准。
import { useLingui } from "@lingui/react/macro";

import type { SkillDiffHunk, SkillDiffSide, SkillFieldDiff } from "@sigla/skills";
import { diffSkillVersions, skillReferenceFileName } from "@sigla/skills/shell";
import { cn } from "@sigla/uikit/lib/utils";
import { Badge } from "@sigla/uikit/ui/badge";

const LINE_CLASS = {
  context: "text-muted-foreground",
  removed: "bg-destructive/10 text-destructive",
  added: "bg-success/15 text-success",
} as const;

const LINE_PREFIX = { context: " ", removed: "-", added: "+" } as const;

export function SkillDiffView({
  older,
  newer,
  testId,
}: {
  readonly older: SkillDiffSide;
  readonly newer: SkillDiffSide;
  readonly testId?: string;
}) {
  const { t } = useLingui();
  const fields = diffSkillVersions(older, newer);
  if (fields.length === 0) {
    return (
      <p className="text-muted-foreground text-label" data-testid={testId}>
        {t`No differences.`}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-testid={testId}>
      {fields.map((field) => (
        <FieldDiff key={`${field.field}:${field.path ?? ""}`} field={field} />
      ))}
    </div>
  );
}

function FieldDiff({ field }: { readonly field: SkillFieldDiff }) {
  const { t } = useLingui();
  const label =
    field.field === "title"
      ? t`Title`
      : field.field === "description"
        ? t`Description`
        : field.field === "body"
          ? t`Instructions`
          : (skillReferenceFileName(field.path ?? "") ?? field.path ?? "");
  return (
    <section className="flex flex-col gap-1.5" data-testid="bot-skill-diff-field">
      <h4 className="text-label flex items-center gap-2 font-medium">
        {label}
        {field.change === "added" && <Badge variant="secondary">{t`Added`}</Badge>}
        {field.change === "removed" && <Badge variant="secondary">{t`Removed`}</Badge>}
      </h4>
      <div className="border-border rounded-container overflow-x-auto border">
        {field.hunks.map((hunk) => (
          <Hunk key={`${String(hunk.oldStart)}:${String(hunk.newStart)}`} hunk={hunk} />
        ))}
      </div>
    </section>
  );
}

function Hunk({ hunk }: { readonly hunk: SkillDiffHunk }) {
  return (
    <pre className="text-caption border-border font-mono not-first:border-t">
      <div className="text-muted-foreground bg-fill-2 px-2 py-0.5">
        {`@@ -${String(hunk.oldStart)} +${String(hunk.newStart)} @@`}
      </div>
      {hunk.lines.map((line, index) => (
        <div
          // 行在 hunk 内的位置即身份（diff 结果不可变）
          key={index}
          className={cn("px-2 break-all whitespace-pre-wrap", LINE_CLASS[line.kind])}
          data-kind={line.kind}
        >
          {`${LINE_PREFIX[line.kind]} ${line.text}`}
        </div>
      ))}
    </pre>
  );
}
