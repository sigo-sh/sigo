// 导入（SIGLA-2495，ADR-0307 §2 / §5 / §11）——全屏预览屏 `/bot-skill-import`：粘贴 SKILL.md 或用系统文件选择器选 `.md` / `.zip` / `.skill` → 即时预览（frontmatter 字段、
// 正文、参考资料、已忽略字段、已丢弃文件、扫描结果、容量占用与超出量）→ 确认后落库为**停用**、不可信。预览与 DO 用同一份纯函数
// （`parseSkillUpload` / `parseSkillMarkdown` / `validateSkillDraft` / `scanSkillDraft`），服务端为准。撞名：改名（建议名 `-2`）或覆盖同名生成新版本。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useBotSkill,
  useBotSkills,
  useBotSkillUsage,
  useImportBotSkill,
  type SkillSummary,
  type SkillUploadParse,
} from "@sigla/skills";
import {
  BotSkillError,
  parseSkillMarkdown,
  parseSkillUpload,
  scanSkillDraft,
  skillContentChars,
  skillImportCapacity,
  skillTextLength,
  suggestSkillName,
  validateSkillDraft,
} from "@sigla/skills/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Button,
  Card,
  Field,
  FieldError,
  FormScrollView,
  Header,
  Screen,
  SettingsGroup,
  SettingsRow,
  TextareaField,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import {
  SKILL_IGNORED_REASON_COPY,
  SKILL_IMPORT_ISSUE_COPY,
  SKILL_ISSUE_COPY,
  skillFailureText,
  skillScanFindingText,
} from "./skillCopy";
import { bytesToBase64, pickSkillFile, type SkillUploadSource } from "./skillFiles";

/** 粘贴文本 / 上传文件 → 解析结果（粘贴没有「已丢弃」）；什么都没给 → null。 */
function parseSource(upload: SkillUploadSource | null, text: string): SkillUploadParse | null {
  if (upload !== null) {
    return upload.bytes === null
      ? { ok: false, issue: "too_large" }
      : parseSkillUpload(upload.name, upload.bytes);
  }
  if (text.trim() === "") return null;
  const parsed = parseSkillMarkdown(text);
  return parsed.ok
    ? { ok: true, parsed: { ...parsed.parsed, dropped: [], droppedReferenced: [] } }
    : parsed;
}

/** 库里同名（不分大小写）的 skill；没有 → null。 */
function findByName(library: readonly SkillSummary[], name: string): SkillSummary | null {
  const lower = name.trim().toLowerCase();
  return lower === ""
    ? null
    : (library.find((skill) => skill.name.toLowerCase() === lower) ?? null);
}

export function SkillImportScreen() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const library = useBotSkills(session, demand).data ?? [];
  const usage = useBotSkillUsage(session, demand).data ?? null;
  const importSkill = useImportBotSkill(session);
  const [text, setText] = useState("");
  const [upload, setUpload] = useState<SkillUploadSource | null>(null);
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [overwrite, setOverwrite] = useState(false);

  const parsed = parseSource(upload, text);
  const fileDraft = parsed?.ok === true ? parsed.parsed.draft : null;
  const name = nameEdit ?? fileDraft?.name ?? "";
  const draft = fileDraft === null ? null : { ...fileDraft, name };
  const validation = draft === null ? null : validateSkillDraft(draft);
  const scan =
    validation?.ok === true ? scanSkillDraft(validation.draft, { trusted: false }) : null;
  const existing = findByName(library, name);
  const overwriting = existing !== null && overwrite;
  // 覆盖同名时拿被覆盖 skill 的当前内容量算导入后的库容量
  const replaced = useBotSkill(session, overwriting ? existing.skillId : null, demand).data;
  const capacity =
    draft === null || usage === null
      ? null
      : skillImportCapacity({
          draft,
          usage,
          replacedChars: overwriting
            ? replaced === undefined
              ? 0
              : skillContentChars(replaced)
            : null,
        });
  const nameIssue =
    validation?.ok === false
      ? (validation.issues.find((issue) => issue.field === "name") ?? null)
      : null;
  const blocking =
    validation === null ||
    !validation.ok ||
    scan?.verdict === "rejected" ||
    (existing !== null && !overwrite);
  const error = importSkill.error instanceof BotSkillError ? importSkill.error : null;

  const resetTarget = () => {
    setNameEdit(null);
    setOverwrite(false);
    importSkill.reset();
  };

  const chooseFile = async () => {
    const outcome = await pickSkillFile();
    if (outcome.kind === "ready") {
      setUpload(outcome.source);
      resetTarget();
    } else if (outcome.kind === "failed") {
      notify(t`Couldn’t open that file. Try another one.`, "error");
    }
  };

  const submit = () => {
    if (draft === null) return;
    const source =
      upload?.bytes != null
        ? { file: { name: upload.name, base64: bytesToBase64(upload.bytes) } }
        : { text };
    importSkill.mutate(
      {
        ...source,
        ...(nameEdit === null ? {} : { name }),
        ...(overwriting && existing !== null
          ? { overwrite: { skillId: existing.skillId, baseVersion: existing.currentVersion } }
          : {}),
      },
      {
        onSuccess: (skill) => {
          notify(
            i18n._(
              msg({ message: `Imported ${skill.name}. It’s turned off until you review it.` }),
            ),
            "success",
          );
          router.replace({ pathname: "/bot-skill", params: { skill: skill.skillId } });
        },
        onError: (failure) => {
          // 服务端撞名（列表还没刷到）：带建议名，改名后再导
          if (failure instanceof BotSkillError && failure.suggestedName !== null) {
            setNameEdit(failure.suggestedName);
          }
        },
      },
    );
  };

  return (
    <Screen surface="grouped" testID="bot-skill-import-screen">
      <Header title={t`Import a skill`} border={false} />
      <FormScrollView contentContainerClassName="gap-[20px] px-gutter pb-10 pt-[12px]">
        <Text className="text-label text-text-3">
          {t`Choose a .md, .zip or .skill file, or paste a SKILL.md. Imported skills are marked Unverified and start turned off: your bots treat them as outside text, and anything they do with money always waits for your confirmation.`}
        </Text>
        {upload === null ? (
          <>
            <Button
              variant="secondary"
              leftIcon="document-text-outline"
              testID="bot-skill-import-pick"
              onPress={() => void chooseFile()}
            >
              {t`Choose a file`}
            </Button>
            <TextareaField
              testID="bot-skill-import-text"
              label={t`Or paste SKILL.md`}
              placeholder={t`Paste the full SKILL.md here, starting with the --- block.`}
              value={text}
              onChangeText={(value) => {
                setText(value);
                resetTarget();
              }}
            />
          </>
        ) : (
          <SettingsGroup caption={t`File`}>
            <SettingsRow
              testID="bot-skill-import-file"
              label={upload.name}
              last
              control={
                <Button
                  size="small"
                  variant="secondary"
                  testID="bot-skill-import-file-remove"
                  onPress={() => {
                    setUpload(null);
                    resetTarget();
                  }}
                >
                  {t`Remove`}
                </Button>
              }
            />
          </SettingsGroup>
        )}
        {parsed?.ok === false && (
          <FieldError>{i18n._(SKILL_IMPORT_ISSUE_COPY[parsed.issue])}</FieldError>
        )}

        {draft !== null && parsed?.ok === true && (
          <View className="gap-4" testID="bot-skill-import-preview">
            <Field
              testID="bot-skill-import-name"
              label={t`Name`}
              mono={false}
              autoCapitalize="none"
              autoCorrect={false}
              value={name}
              onChangeText={setNameEdit}
            />
            {nameIssue !== null && (
              <FieldError>{i18n._(SKILL_ISSUE_COPY[nameIssue.code])}</FieldError>
            )}
            {existing !== null && (
              <View className="gap-2" testID="bot-skill-import-name-taken">
                <Text className="text-label text-text-3">
                  {t`You already have a skill with this name. Rename this one, or replace that skill’s content with a new version.`}
                </Text>
                <Button
                  variant="secondary"
                  testID="bot-skill-import-suggest"
                  onPress={() => {
                    setNameEdit(
                      suggestSkillName(
                        name,
                        (candidate) => findByName(library, candidate) !== null,
                      ),
                    );
                    setOverwrite(false);
                  }}
                >
                  {t`Use a new name`}
                </Button>
                <SettingsGroup>
                  <SettingsRow
                    testID="bot-skill-import-overwrite"
                    label={t`Replace it with a new version`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: overwrite }}
                    {...(overwrite ? { value: "✓" } : {})}
                    last
                    onPress={() => setOverwrite((current) => !current)}
                  />
                </SettingsGroup>
              </View>
            )}

            <PreviewBlock label={t`Description (as written in the file)`}>
              <Text testID="bot-skill-import-description" className="text-body text-foreground">
                {draft.description || "—"}
              </Text>
            </PreviewBlock>
            {draft.title !== "" && (
              <PreviewBlock label={t`Title`}>
                <Text className="text-body text-foreground">{draft.title}</Text>
              </PreviewBlock>
            )}
            <PreviewBlock label={t`Instructions`}>
              <Text className="font-mono text-label text-foreground">{draft.body}</Text>
            </PreviewBlock>
            {draft.references.length > 0 && (
              <PreviewBlock label={t`References`}>
                {draft.references.map((reference) => (
                  <Text
                    key={reference.path}
                    className="text-label text-foreground"
                  >{`${reference.path} · ${i18n._(msg({ message: `${i18n.number(skillTextLength(reference.content))} characters` }))}`}</Text>
                ))}
              </PreviewBlock>
            )}
            {validation?.ok === false &&
              validation.issues.flatMap((issue) =>
                issue.field === "name"
                  ? []
                  : [
                      <FieldError
                        key={`${issue.field}-${issue.code}-${issue.path ?? issue.connector ?? issue.key ?? ""}`}
                      >
                        {`${issue.path ?? issue.key ?? issue.field}: ${i18n._(SKILL_ISSUE_COPY[issue.code])}`}
                      </FieldError>,
                    ],
              )}
            {parsed.parsed.ignored.length > 0 && (
              <PreviewBlock label={t`Ignored`}>
                {parsed.parsed.ignored.map((item) => (
                  <Text key={item.key} className="text-label text-foreground">
                    {`${item.key} · ${i18n._(SKILL_IGNORED_REASON_COPY[item.reason])}`}
                  </Text>
                ))}
              </PreviewBlock>
            )}
            {parsed.parsed.dropped.length > 0 && (
              <PreviewBlock label={t`Not imported`}>
                <Text className="text-label text-text-3">
                  {t`Skills only keep SKILL.md and text files in references/ (.md, .txt, .csv, .json). These files were left out:`}
                </Text>
                {parsed.parsed.dropped.map((path) => (
                  <Text key={path} className="text-label text-foreground">
                    {path}
                  </Text>
                ))}
                {parsed.parsed.droppedReferenced.length > 0 && (
                  <Text className="text-label text-warning">
                    {i18n._(
                      msg({
                        message: `The instructions mention files that won’t be imported: ${parsed.parsed.droppedReferenced.join(", ")}. Your bots won’t be able to open them.`,
                      }),
                    )}
                  </Text>
                )}
              </PreviewBlock>
            )}
            {scan !== null && <ScanPreview scan={scan} />}
            {capacity !== null && <CapacityPreview capacity={capacity} />}
          </View>
        )}

        {importSkill.isError && (
          <View className="gap-1">
            <FieldError>
              {error?.importIssue == null
                ? skillFailureText(i18n, error)
                : i18n._(SKILL_IMPORT_ISSUE_COPY[error.importIssue])}
            </FieldError>
            {error?.findings.map((finding) => (
              <FieldError key={`${finding.rule}-${finding.location}-${String(finding.line)}`}>
                {skillScanFindingText(i18n, finding)}
              </FieldError>
            ))}
          </View>
        )}
        <Button
          variant="primary"
          disabled={blocking}
          loading={importSkill.isPending}
          testID="bot-skill-import-confirm"
          onPress={submit}
        >
          {overwriting ? t`Import as new version` : t`Import`}
        </Button>
      </FormScrollView>
    </Screen>
  );
}

/** 导入前的确定性扫描结论（ADR-0307 §5.5）。 */
function ScanPreview({ scan }: { readonly scan: ReturnType<typeof scanSkillDraft> }) {
  const { t, i18n } = useLingui();
  return (
    <PreviewBlock label={t`Safety check`}>
      {scan.findings.length === 0 ? (
        <Text className="text-label text-foreground">{t`Nothing found.`}</Text>
      ) : (
        scan.findings.map((finding) => (
          <Text
            key={`${finding.rule}-${finding.location}-${String(finding.line)}`}
            className={`text-label ${finding.tier === "warn" ? "text-warning" : "text-short"}`}
          >
            {`${finding.tier === "warn" ? t`Note` : t`Blocked`} · ${skillScanFindingText(i18n, finding)}`}
          </Text>
        ))
      )}
    </PreviewBlock>
  );
}

/** 导入后的单 skill / 库容量占用。 */
function CapacityPreview({
  capacity,
}: {
  readonly capacity: NonNullable<ReturnType<typeof skillImportCapacity>>;
}) {
  const { t, i18n } = useLingui();
  return (
    <PreviewBlock label={t`Space`}>
      {[
        {
          line: capacity.skill,
          text: i18n._(
            msg({
              message: `This skill: ${i18n.number(capacity.skill.used)} of ${i18n.number(capacity.skill.limit)} characters`,
            }),
          ),
        },
        {
          line: capacity.count,
          text: i18n._(
            msg({
              message: `After import: ${i18n.number(capacity.count.used)} of ${i18n.number(capacity.count.limit)} skills`,
            }),
          ),
        },
        {
          line: capacity.contentChars,
          text: i18n._(
            msg({
              message: `After import: ${i18n.number(capacity.contentChars.used)} of ${i18n.number(capacity.contentChars.limit)} characters in your library`,
            }),
          ),
        },
      ].map((item) => (
        <Text
          key={item.text}
          className={`text-label ${item.line.over > 0 ? "text-short" : "text-text-3"}`}
        >
          {item.line.over > 0
            ? `${item.text} · ${i18n._(msg({ message: `${i18n.number(item.line.over)} over the limit` }))}`
            : item.text}
        </Text>
      ))}
    </PreviewBlock>
  );
}

function PreviewBlock({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <View className="gap-1.5">
      <Text className="text-label text-text-3">{label}</Text>
      <Card pad="md" className="gap-1">
        {children}
      </Card>
    </View>
  );
}
