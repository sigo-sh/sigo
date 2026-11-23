// 代码弹窗（SIGLA-1881，钉稿 `web-strategy-code` @1794276884-2826）：策略页 ⋯ → View code / 版本「Compare」打开，盖在策略页上。
// - view：最新版本源码只读（行号、横滑，注释行弱化）；工具条「Compare with 上一版」「Edit」。
// - edit：文本框 + 行号栏（不引代码编辑器依赖，大佬 2026-11-10 定），保存 = 存成新版本（版本不可改）；校验在保存时由服务端做
//   （「Checked when you save」）。invalid：校验不过——什么都没存，行号栏标出问题行，下方列出全部问题（点一条跳到那一行），可「Fix with
//   AI」回到创建它的 Bot；改了草稿才能再存。
// - diff：任选一个旧版本对比当前版本（`sourceDiffOf`：删旧行在前、加新行在后，改动外的长段未改行折叠，点开再看）。
// 弹窗宽度用 uikit Dialog 的 xl 档（不搬稿的 1040px，大佬 2026-09-19 定），超宽代码横滑。
// 2026-11-18 策略 UI 评审第 3 批：弹窗里不放 ⓘ——「存成新版本」写进编辑态标题行（Editing v7 · Saves as v8），校验规则写成编辑框下
// 一行小字；校验不过的标题写「Couldn’t save · N issues」；Current 用 uikit Badge，查看态副行最多两段。
import { useRef, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { AlertCircle, Bot, GitCompare, Pencil } from "lucide-react";

import type { BotView } from "@sigla/bot";
import { formatDateTime } from "@sigla/shared-kernel";
import {
  useSaveStrategyVersion,
  type ScriptIssue,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { readStrategyError, savedByLabel } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { CodeLines } from "../CodeLines";
import type { CodeDialogMode } from "./codeDialogMode";
import { CodeBody, Toolbar } from "./codeDialogParts";
import { DiffMode } from "./CodeDiff";

export type { CodeDialogMode };

export function CodeDialog({
  session,
  scriptId,
  scriptName,
  versions,
  latestSource,
  rulesBased,
  bots,
  botId,
  mode,
  onModeChange,
  onClose,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly scriptName: string;
  /** 先旧后新。 */
  readonly versions: readonly StrategyVersionSummary[];
  readonly latestSource: string;
  /** 最新版本是规则策略（有结构化定义）：代码只读，改规则走规则编辑页（2026-11-23 策略稿裁决 #2）。 */
  readonly rulesBased: boolean;
  readonly bots: ReadonlyMap<string, BotView>;
  /** 创建这条策略的 Bot（Fix with AI 回那里）；没有为 null。 */
  readonly botId: string | null;
  readonly mode: CodeDialogMode;
  readonly onModeChange: (mode: CodeDialogMode) => void;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const latest = versions.at(-1);
  if (latest === undefined) return null;
  // 规则策略没有编辑态：外面传进 edit 也按查看态画
  const shown: CodeDialogMode = rulesBased && mode.kind === "edit" ? { kind: "view" } : mode;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl" data-testid="strategy-code-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-baseline gap-2">
            {t`Code`}
            <span className="text-muted-foreground text-body font-normal">{scriptName}</span>
          </DialogTitle>
        </DialogHeader>
        {shown.kind === "view" ? (
          <ViewMode
            scriptId={scriptId}
            latest={latest}
            versions={versions}
            source={latestSource}
            rulesBased={rulesBased}
            bots={bots}
            onModeChange={onModeChange}
          />
        ) : shown.kind === "edit" ? (
          <EditMode
            session={session}
            scriptId={scriptId}
            scriptName={scriptName}
            latest={latest}
            source={latestSource}
            botId={botId}
            onCancel={() => onModeChange({ kind: "view" })}
            onSaved={() => onModeChange({ kind: "view" })}
          />
        ) : (
          <DiffMode
            session={session}
            latest={latest}
            versions={versions}
            baseVersionId={shown.baseVersionId}
            latestSource={latestSource}
            onModeChange={onModeChange}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ViewMode({
  scriptId,
  latest,
  versions,
  source,
  rulesBased,
  bots,
  onModeChange,
}: {
  readonly scriptId: string;
  readonly latest: StrategyVersionSummary;
  readonly versions: readonly StrategyVersionSummary[];
  readonly source: string;
  readonly rulesBased: boolean;
  readonly bots: ReadonlyMap<string, BotView>;
  readonly onModeChange: (mode: CodeDialogMode) => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const previous = versions.at(-2);
  const label = savedByLabel(latest.provenance, (botId) => bots.get(botId)?.name ?? null);
  const savedBy =
    "bot" in label
      ? i18n._(msg({ message: `Saved by ${ph({ name: label.bot })}` }))
      : i18n._(label);
  return (
    <>
      <Toolbar>
        <span className="text-body font-semibold">{`v${latest.number}`}</span>
        <Badge variant="secondary" className="text-muted-foreground border-transparent">
          {t({ message: "Current", context: "version-badge" })}
        </Badge>
        <span className="text-muted-foreground text-label truncate">
          {[
            ...(rulesBased ? [t`Generated from your rules`] : []),
            savedBy,
            formatDateTime(latest.createdAt, i18n.locale),
          ].join(" · ")}
        </span>
        <span className="flex-1" />
        {previous === undefined ? null : (
          <Button
            variant="ghost"
            size="small"
            leftIcon={<GitCompare aria-hidden="true" />}
            onClick={() => onModeChange({ kind: "diff", baseVersionId: previous.id })}
          >
            {i18n._(msg({ message: `Compare with v${ph({ number: previous.number })}` }))}
          </Button>
        )}
        {rulesBased ? (
          // 规则策略的代码由规则生成：改代码会悄悄降成纯代码版本（spec §14.10 要用户明确要求），这里只给去规则编辑页
          <Button asChild variant="secondary" size="small" leftIcon={<Pencil aria-hidden="true" />}>
            <Link
              to="/$locale/strategies/$scriptId/edit"
              params={{ locale, scriptId }}
              data-testid="strategy-code-edit-rules"
            >
              {t`Edit rules`}
            </Link>
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="small"
            leftIcon={<Pencil aria-hidden="true" />}
            onClick={() => onModeChange({ kind: "edit" })}
            data-testid="strategy-code-edit"
          >
            {t`Edit`}
          </Button>
        )}
      </Toolbar>
      <CodeBody testId="strategy-code-view">
        <div role="region" aria-label={t`Strategy source`}>
          <CodeLines source={source} />
        </div>
      </CodeBody>
    </>
  );
}

/** 文本里第 line 行第 column 列的下标（都从 1 起）。 */
function offsetOf(text: string, line: number, column: number): number {
  const lines = text.split("\n");
  let offset = 0;
  for (let index = 0; index < line - 1 && index < lines.length; index += 1) {
    offset += (lines[index]?.length ?? 0) + 1;
  }
  return offset + Math.max(0, column - 1);
}

/** 下标所在的行列（都从 1 起）。 */
function caretOf(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
}

function EditMode({
  session,
  scriptId,
  scriptName,
  latest,
  source,
  botId,
  onCancel,
  onSaved,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly scriptName: string;
  readonly latest: StrategyVersionSummary;
  readonly source: string;
  readonly botId: string | null;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const save = useSaveStrategyVersion(session);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(source);
  const [caret, setCaret] = useState({ line: 1, column: 1 });
  /** 校验不过时的问题，连同那一稿；改了草稿就不再标。 */
  const [rejected, setRejected] = useState<{
    readonly draft: string;
    readonly issues: readonly ScriptIssue[];
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const issues = rejected !== null && rejected.draft === draft ? rejected.issues : null;
  const unchanged = draft === source || draft.trim() === "";
  const next = latest.number + 1;
  const lineCount = draft.split("\n").length;
  const flaggedLines = new Set((issues ?? []).map((issue) => issue.line));

  const submit = () => {
    if (unchanged || issues !== null) return;
    setFailure(null);
    void save
      .mutateAsync({ scriptId, input: { source: draft } })
      .then(onSaved)
      .catch((error: unknown) => {
        const { code, issues: found } = readStrategyError(error);
        if (code === "INVALID_SCRIPT" && found.length > 0) {
          setRejected({ draft, issues: found });
        } else {
          setFailure(t`Couldn’t save. Please try again.`);
        }
      });
  };
  const jumpTo = (issue: ScriptIssue) => {
    const node = editor.current;
    if (node === null) return;
    const offset = offsetOf(draft, issue.line, issue.column);
    node.focus();
    node.setSelectionRange(offset, offset);
    setCaret({ line: issue.line, column: issue.column });
  };
  const fixDraft = i18n._(
    msg({ message: `Fix the issues in my strategy “${ph({ name: scriptName })}”: ` }),
  );

  return (
    <>
      <Toolbar>
        <span className="text-body font-semibold">
          {i18n._(msg({ message: `Editing v${ph({ number: latest.number })}` }))}
        </span>
        <span className="text-muted-foreground text-label">
          {unchanged
            ? i18n._(msg({ message: `Saves as v${ph({ next })}` }))
            : i18n._(msg({ message: `Saves as v${ph({ next })} · Unsaved changes` }))}
        </span>
        <span className="flex-1" />
        <Button variant="ghost" size="small" onClick={onCancel} data-testid="strategy-code-cancel">
          {t`Cancel`}
        </Button>
        <Button
          variant="primary"
          size="small"
          disabled={unchanged || issues !== null}
          loading={save.isPending}
          title={issues === null ? t`Save as a new version` : t`Fix the issues to save`}
          onClick={submit}
          data-testid="strategy-code-save"
        >
          {i18n._(msg({ message: `Save as v${ph({ next })}` }))}
        </Button>
      </Toolbar>
      <CodeBody testId="strategy-code-editor">
        <div className="flex min-w-max">
          <div
            aria-hidden="true"
            className="text-text-3 text-label w-12 shrink-0 py-2 pr-3 text-right font-mono leading-5 select-none"
          >
            {Array.from({ length: lineCount }, (_, index) => {
              const flagged = flaggedLines.has(index + 1);
              return (
                <div
                  key={index}
                  className={cn(
                    flagged && "text-destructive font-semibold",
                    caret.line === index + 1 && !flagged && "text-foreground",
                  )}
                >
                  {flagged ? `● ${index + 1}` : index + 1}
                </div>
              );
            })}
          </div>
          <div className="relative flex min-w-0 flex-1">
            {/* 出错行底色（稿 mode=invalid）：textarea 不能逐行上色，垫一层在它后面，行高 / 上下边距与行号栏同为 leading-5 / py-2；
                textarea 底色半透明，透得出来。问题只带行列、不带长度，片段波浪线不画 */}
            {flaggedLines.size === 0 ? null : (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 py-2">
                {Array.from({ length: lineCount }, (_, index) => (
                  <div
                    key={index}
                    className={cn("h-5", flaggedLines.has(index + 1) && "bg-destructive/10")}
                  />
                ))}
              </div>
            )}
            <Textarea
              ref={editor}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onSelect={(event) => setCaret(caretOf(draft, event.currentTarget.selectionStart))}
              aria-label={t`Strategy code`}
              aria-invalid={issues !== null}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              wrap="off"
              className="bg-fill-3 text-label relative min-h-0 min-w-0 flex-1 resize-none rounded-none border-0 py-2 font-mono leading-5 shadow-none"
              data-testid="strategy-code-input"
            />
          </div>
        </div>
      </CodeBody>
      {issues === null ? (
        <div className="text-muted-foreground text-label flex items-center gap-1.5">
          {failure === null ? (
            <span>{t`No imports, network, Date or Math.random. Checked when you save.`}</span>
          ) : (
            <span className="text-destructive">{failure}</span>
          )}
          <span className="flex-1" />
          <span>
            {i18n._(
              msg({
                message: `Ln ${ph({ line: caret.line })}, Col ${ph({ column: caret.column })}`,
              }),
            )}
          </span>
        </div>
      ) : (
        <div role="alert" className="flex flex-col gap-1" data-testid="strategy-code-issues">
          <div className="flex items-center gap-2">
            <AlertCircle className="text-destructive size-4 shrink-0" aria-hidden="true" />
            <span className="text-body font-semibold">
              <Plural
                value={issues.length}
                one="Couldn’t save · # issue"
                other="Couldn’t save · # issues"
              />
            </span>
            <span className="text-muted-foreground text-label">{t`Nothing was saved. Fix the marked lines.`}</span>
            <span className="flex-1" />
            <Button asChild variant="secondary" size="small" leftIcon={<Bot aria-hidden="true" />}>
              {botId === null ? (
                <Link to="/$locale/bot" params={{ locale }}>
                  {t`Fix with AI`}
                </Link>
              ) : (
                <Link
                  to="/$locale/bot/$botId"
                  params={{ locale, botId }}
                  search={{ draft: fixDraft }}
                >
                  {t`Fix with AI`}
                </Link>
              )}
            </Button>
          </div>
          {issues.map((issue) => (
            <Button
              key={`${issue.line}:${issue.column}:${issue.message}`}
              variant="ghost"
              size="small"
              className="h-auto justify-start gap-3 py-1 text-left font-normal whitespace-normal"
              onClick={() => jumpTo(issue)}
            >
              <span className="text-destructive w-10 shrink-0 font-mono font-medium">
                {`${issue.line}:${issue.column}`}
              </span>
              <span className="text-label">{issue.message}</span>
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
