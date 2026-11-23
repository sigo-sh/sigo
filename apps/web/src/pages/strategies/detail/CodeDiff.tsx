// 代码弹窗的对比视图（SIGLA-1881，稿 `web-strategy-code` 的 diff）：任选一个旧版本对比当前版本（`sourceDiffOf`：删旧行在前、加新行在后，
// 改动外的长段未改行折叠，点开再看），工具条显示增删行数。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { ArrowRight, ChevronsUpDown } from "lucide-react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useStrategyVersion,
  type DiffLine,
  type SourceDiff,
  type StrategyOwnerSession,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { sourceDiffOf } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { isComment } from "../codeComment";
import type { CodeDialogMode } from "./codeDialogMode";
import { CodeBody, Toolbar } from "./codeDialogParts";

function DiffRow({ line }: { readonly line: DiffLine }) {
  return (
    <div
      className={cn(
        "flex",
        line.kind === "added" && "bg-success/14",
        line.kind === "removed" && "bg-destructive/14",
      )}
    >
      <span className="text-text-3 w-10 shrink-0 pr-2 text-right select-none">
        {line.kind === "added" ? "" : line.oldNumber}
      </span>
      <span className="text-text-3 w-10 shrink-0 pr-2 text-right select-none">
        {line.kind === "removed" ? "" : line.newNumber}
      </span>
      <span
        className={cn(
          "w-4 shrink-0 select-none",
          line.kind === "added" && "text-success",
          line.kind === "removed" && "text-destructive",
        )}
      >
        {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}
      </span>
      <span
        className={cn(
          "whitespace-pre",
          line.kind === "same" && isComment(line.text) && "text-muted-foreground",
        )}
      >
        {line.text === "" ? " " : line.text}
      </span>
    </div>
  );
}

function DiffView({ diff }: { readonly diff: SourceDiff }) {
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  return (
    <div className="text-label min-w-max py-2 pr-4 font-mono leading-5">
      {diff.blocks.map((block, index) =>
        block.kind === "lines" || opened.has(index) ? (
          block.lines.map((line) => (
            <DiffRow
              key={`${line.kind}-${line.kind === "added" ? line.newNumber : line.oldNumber}`}
              line={line}
            />
          ))
        ) : (
          <Button
            // 折叠段的位置在一次对比里固定，按下标区分即可
            key={`fold-${index}`}
            variant="ghost"
            size="small"
            className="bg-fill-3 text-muted-foreground w-full justify-start rounded-none pl-24 font-sans"
            leftIcon={<ChevronsUpDown aria-hidden="true" />}
            onClick={() => setOpened(new Set([...opened, index]))}
          >
            <Plural
              value={block.lines.length}
              one="Show # unchanged line"
              other="Show # unchanged lines"
            />
          </Button>
        ),
      )}
    </div>
  );
}

export function DiffMode({
  session,
  latest,
  versions,
  baseVersionId,
  latestSource,
  onModeChange,
}: {
  readonly session: StrategyOwnerSession;
  readonly latest: StrategyVersionSummary;
  readonly versions: readonly StrategyVersionSummary[];
  readonly baseVersionId: string;
  readonly latestSource: string;
  readonly onModeChange: (mode: CodeDialogMode) => void;
}) {
  const { t, i18n } = useLingui();
  const base = useStrategyVersion(session, baseVersionId, ACTIVE_MARKET_DATA_DEMAND);
  const older = [...versions].reverse().filter((version) => version.id !== latest.id);
  const baseNumber = versions.find((version) => version.id === baseVersionId)?.number;
  const diff = sourceDiffOf(base.data?.source, latestSource);
  return (
    <>
      <Toolbar>
        <span className="text-body font-semibold">{t`Changes`}</span>
        <Select
          value={baseVersionId}
          onValueChange={(next) => onModeChange({ kind: "diff", baseVersionId: next })}
        >
          <SelectTrigger size="sm" className="w-auto" aria-label={t`Compare from version`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {older.map((version) => (
                <SelectItem key={version.id} value={version.id}>{`v${version.number}`}</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <ArrowRight className="text-text-3 size-3.5" aria-hidden="true" />
        <span className="text-label">
          {i18n._(msg({ message: `v${ph({ number: latest.number })} · Current` }))}
        </span>
        {diff === null ? null : (
          <span className="text-label flex gap-1.5 font-mono">
            <span className="text-success">{`+${diff.added}`}</span>
            <span className="text-destructive">{`−${diff.removed}`}</span>
          </span>
        )}
        <span className="flex-1" />
        <Button variant="ghost" size="small" onClick={() => onModeChange({ kind: "view" })}>
          {t`Back to code`}
        </Button>
      </Toolbar>
      <CodeBody testId="strategy-code-diff">
        {diff === null ? (
          <p className="text-muted-foreground text-label m-0 px-5 py-4">{t`Loading…`}</p>
        ) : (
          <div
            role="region"
            aria-label={i18n._(
              msg({
                message: `Changes from v${ph({ base: baseNumber ?? "?" })} to v${ph({ target: latest.number })}`,
              }),
            )}
          >
            <DiffView diff={diff} />
          </div>
        )}
      </CodeBody>
    </>
  );
}
