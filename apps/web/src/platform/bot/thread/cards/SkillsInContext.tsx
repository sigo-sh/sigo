// 在场 skill（SIGLA-2488，ADR-0307 §6.3）：确认卡与自动执行回执上的「Skills in this run」一行——本次写意图生成时影响过模型的 skill 版本，
// 点开看该版本只读正文（不论是否污染）；以及污染来源里 `skill` 项的名字展示（ref 是 `<skillId>@<version>`）。名字与正文按钉住的版本现取。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Sparkles } from "lucide-react";

import { skillVersionKey, type SkillInContext, type TaintSource } from "@sigla/agent-tooling";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useBotSkillVersionLookups,
  type SkillVersionLookup,
  type SkillVersionRef,
} from "@sigla/skills";
import { SKILL_MENTION_REMOVED, skillVersionRefOfTaint } from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { useApprovalSession } from "./approvalSession";
import { useTaintSourcesText } from "./taintSourcesCopy";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function useVersionLookups(refs: readonly SkillVersionRef[]) {
  return useBotSkillVersionLookups(useApprovalSession(), refs, DEMAND);
}

/** 版本的展示名：取到用标题（没有用 name）；已删 / 被裁剪用占位；还在取 / 没有会话退回 id。 */
function versionLabel(lookup: SkillVersionLookup | undefined, skillId: string): string {
  if (lookup === "removed") return SKILL_MENTION_REMOVED;
  return lookup === undefined ? skillId : (lookup.title ?? lookup.name);
}

export function SkillsInContextRow({ items }: { readonly items: readonly SkillInContext[] }) {
  const { t } = useLingui();
  const lookups = useVersionLookups(items);
  return (
    <div data-testid="approval-source-skills" className="flex items-start gap-2">
      <Sparkles className="text-muted-foreground mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-label leading-4 font-semibold">{t`Skills in this run`}</span>
        <span className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <SkillInContextChip
              key={skillVersionKey(item.skillId, item.version)}
              item={item}
              lookup={lookups.get(skillVersionKey(item.skillId, item.version))}
            />
          ))}
        </span>
      </span>
    </div>
  );
}

function SkillInContextChip({
  item,
  lookup,
}: {
  readonly item: SkillInContext;
  readonly lookup: SkillVersionLookup | undefined;
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const view = lookup === undefined || lookup === "removed" ? null : lookup;
  const untrusted = item.trust === "untrusted";
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="small"
        disabled={view === null}
        data-testid={`approval-skill-${item.skillId}-${String(item.version)}`}
        className="bg-fill rounded-control text-label h-6 gap-1.5 px-2"
        onClick={() => setOpen(true)}
      >
        <span>{versionLabel(lookup, item.skillId)}</span>
        <span className="text-muted-foreground">{`v${String(item.version)}`}</span>
        {untrusted && <span className="text-warning">{t`Unverified`}</span>}
      </Button>
      {view !== null && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent size="lg" data-testid="approval-skill-dialog">
            <DialogHeader>
              <DialogTitle>{view.title ?? view.name}</DialogTitle>
              <DialogDescription>
                {untrusted
                  ? i18n._(
                      msg({
                        message: `The version your bot used for this request (v${ph({ version: view.version })}). It came from outside your own edits, so it is unverified. Read-only.`,
                      }),
                    )
                  : i18n._(
                      msg({
                        message: `The version your bot used for this request (v${ph({ version: view.version })}). Read-only.`,
                      }),
                    )}
              </DialogDescription>
            </DialogHeader>
            <pre className="text-body max-h-[60vh] overflow-auto leading-6 break-words whitespace-pre-wrap">
              {view.body}
            </pre>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** 污染来源一句话；含 `skill` 项时现取版本名字替换 ref（没有 skill 项时与 `useTaintSourcesText` 等价，不发请求）。 */
export function TaintSourcesDetail({
  sources,
  fallback,
  className,
}: {
  readonly sources: readonly TaintSource[];
  /** 没有来源时显示的（老服务端退回读过的网页域名）；null = 不出这一行。 */
  readonly fallback: string | null;
  readonly className: string;
}) {
  const refs = sources.flatMap((source) => {
    const ref = skillVersionRefOfTaint(source);
    return ref === null ? [] : [ref];
  });
  return refs.length === 0 ? (
    <PlainTaintSources sources={sources} fallback={fallback} className={className} />
  ) : (
    <NamedTaintSources sources={sources} refs={refs} fallback={fallback} className={className} />
  );
}

function PlainTaintSources({
  sources,
  fallback,
  className,
}: {
  readonly sources: readonly TaintSource[];
  readonly fallback: string | null;
  readonly className: string;
}) {
  const text = useTaintSourcesText()(sources) ?? fallback;
  return text === null ? null : (
    <span data-testid="approval-source-taint" className={className}>
      {text}
    </span>
  );
}

function NamedTaintSources({
  sources,
  refs,
  fallback,
  className,
}: {
  readonly sources: readonly TaintSource[];
  readonly refs: readonly SkillVersionRef[];
  readonly fallback: string | null;
  readonly className: string;
}) {
  const lookups = useVersionLookups(refs);
  const text =
    useTaintSourcesText()(sources, (source) => {
      const ref = skillVersionRefOfTaint(source);
      if (ref === null) return null;
      const lookup = lookups.get(skillVersionKey(ref.skillId, ref.version));
      return lookup === undefined
        ? null
        : `${versionLabel(lookup, ref.skillId)} v${String(ref.version)}`;
    }) ?? fallback;
  return text === null ? null : (
    <span data-testid="approval-source-taint" className={className}>
      {text}
    </span>
  );
}
