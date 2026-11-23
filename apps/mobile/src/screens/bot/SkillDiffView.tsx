// 两个 skill 版本按字段的统一格式（unified）行 diff（SIGLA-2495，ADR-0307 §7.3）：History 的 Compare / 恢复预览与编辑器保存冲突共用。
// diff 本身是 `@sigla/bot` 的纯函数，这里只渲染（竖排，一行一段，窄屏不横滚）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { SkillDiffHunk, SkillDiffSide, SkillFieldDiff } from "@sigla/skills";
import { diffSkillVersions, skillReferenceFileName } from "@sigla/skills/shell";

import { Card, Tag } from "../../ui";

const LINE_CLASS = {
  context: "text-text-3",
  removed: "bg-short-wash text-short",
  added: "bg-long-wash text-long",
} as const;

const LINE_PREFIX = { context: " ", removed: "-", added: "+" } as const;

export function SkillDiffView({
  older,
  newer,
  testID,
}: {
  readonly older: SkillDiffSide;
  readonly newer: SkillDiffSide;
  readonly testID?: string;
}) {
  const { t } = useLingui();
  const fields = diffSkillVersions(older, newer);
  if (fields.length === 0) {
    return (
      <Text className="text-label text-text-3" {...(testID === undefined ? {} : { testID })}>
        {t`No differences.`}
      </Text>
    );
  }
  return (
    <View className="gap-4" {...(testID === undefined ? {} : { testID })}>
      {fields.map((field) => (
        <FieldDiff key={`${field.field}:${field.path ?? ""}`} field={field} />
      ))}
    </View>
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
    <View className="gap-1.5" testID="bot-skill-diff-field">
      <View className="flex-row items-center gap-2">
        <Text className="text-label font-semibold text-foreground">{label}</Text>
        {field.change === "added" && <Tag tone="up">{t`Added`}</Tag>}
        {field.change === "removed" && <Tag tone="down">{t`Removed`}</Tag>}
      </View>
      <Card pad="none" className="overflow-hidden">
        {field.hunks.map((hunk) => (
          <Hunk key={`${String(hunk.oldStart)}:${String(hunk.newStart)}`} hunk={hunk} />
        ))}
      </Card>
    </View>
  );
}

function Hunk({ hunk }: { readonly hunk: SkillDiffHunk }) {
  return (
    <View>
      <Text className="bg-fill-2 px-2 py-0.5 font-mono text-caption text-text-3">
        {`@@ -${String(hunk.oldStart)} +${String(hunk.newStart)} @@`}
      </Text>
      {hunk.lines.map((line, index) => (
        <Text
          // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- 行在 hunk 内的位置即身份：diff 结果不可变、不重排不过滤
          key={index}
          className={`px-2 font-mono text-caption ${LINE_CLASS[line.kind]}`}
        >
          {`${LINE_PREFIX[line.kind]} ${line.text}`}
        </Text>
      ))}
    </View>
  );
}
