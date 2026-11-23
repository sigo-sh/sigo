// 可折叠的运行详情（SIGLA-1897，SIG-247 抽出独立卡片）：标题行与花费读消息上的摘要（同帧到达、不二次撑高），
// 展开才懒加载完整 Run（来源 / 状态 / tool / 网页来源 / 诊断）。
import { useState } from "react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown, ChevronRight, Copy } from "lucide-react";

import { useBotRun, type BotOwnerSession, type RunSummaryMetadata, type RunView } from "@sigla/bot";
import { runDiagnostics, runSourceDomains } from "@sigla/bot/shell";
import { isSubscriptionProvider } from "@sigla/model-access/shell";
import { withThousands } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

import {
  useResearchToolLabel,
  useRunFailureMessage,
  useRunSourceLabel,
  useRunStatusLabel,
} from "./chatCopy";
import { formatRunCost } from "./runCost";

/** token 数是整数计数（非金额），只加千分位（随用户的数字格式偏好，ADR-0168）。 */
function formatCount(value: number): string {
  return withThousands(String(value));
}

/** 「6.1s」：Run 的墙钟耗时；没有（0）→ null。 */
function runSeconds(durationMs: number): string | null {
  // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display, quote-format-gate/no-manual-quote-rounding -- 耗时秒数，不是金额也无千分位
  return durationMs > 0 ? `${(durationMs / 1000).toFixed(1)}s` : null;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-label flex items-baseline justify-between gap-4 py-1 leading-4">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  );
}

export function RunDetails({
  session,
  botId,
  summary,
}: {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly summary: RunSummaryMetadata;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const detail = useBotRun(session, botId, summary.runId, open);
  const tools = summary.toolCount;
  const seconds = runSeconds(summary.durationMs);
  const title = [
    t`Run details`,
    ...(tools > 0 ? [plural(tools, { one: "# tool", other: "# tools" })] : []),
    ...(seconds ? [seconds] : []),
  ].join(" · ");

  return (
    <div data-testid={`bot-run-${summary.runId}`} className="flex flex-col gap-1">
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        data-testid={`bot-run-toggle-${summary.runId}`}
        onClick={() => setOpen((value) => !value)}
        className="text-muted-foreground hover:text-foreground text-label h-auto w-fit gap-1 p-0 leading-4 font-normal hover:bg-transparent"
      >
        {title}
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      </Button>
      {open && (
        <div className="bg-fill-2/60 rounded-container flex max-w-[560px] flex-col px-3 py-1.5">
          {detail.data !== undefined ? (
            <RunDetailRows run={detail.data} />
          ) : detail.isError ? (
            <span className="text-muted-foreground text-label py-1 leading-4">
              {t`Couldn’t reach Bot. Check your connection and try again.`}
            </span>
          ) : (
            <Spinner className="text-muted-foreground my-1 size-4" aria-label={t`Loading`} />
          )}
        </div>
      )}
    </div>
  );
}

function RunDetailRows({ run }: { run: RunView }) {
  const { t } = useLingui();
  const sourceLabel = useRunSourceLabel();
  const statusLabel = useRunStatusLabel();
  const failureMessage = useRunFailureMessage();
  const toolLabel = useResearchToolLabel();
  const [copied, setCopied] = useState(false);
  const sourceDomains = runSourceDomains(run);
  const cost = formatRunCost(run.costEstimateUsd);
  // 订阅套餐的 Run 不显示「约花费」：占套餐额度约多少（ADR-0287 §8）
  const planAllowance = formatRunCost(run.planAllowanceUsd);
  const input = formatCount(run.inputTokens);
  const output = formatCount(run.outputTokens);
  const cached = formatCount(run.cachedTokens);
  const tools = run.toolCalls.length;

  const copy = () => {
    void navigator.clipboard.writeText(runDiagnostics(run)).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => undefined,
    );
  };

  return (
    <>
      <Row label={t`Source`}>{sourceLabel(run.source)}</Row>
      <Row label={t`Status`}>
        <span className={run.status === "failed" ? "text-short" : undefined}>
          {statusLabel(run.status)}
        </span>
        {run.failureReason !== null && (
          <span className="text-muted-foreground block">{failureMessage(run.failureReason)}</span>
        )}
      </Row>
      <Row label={t`Tokens`}>
        <Trans>
          In {input} · out {output} · cached {cached}
        </Trans>
      </Row>
      {tools > 0 && (
        <Row label={t`Tools`}>
          {run.toolCalls
            .map(
              (call) =>
                `${toolLabel(call.tool)}${call.ok ? "" : ` (${call.errorCode ?? "error"})`}`,
            )
            .join(" · ")}
        </Row>
      )}
      {sourceDomains.length > 0 && <Row label={t`Web sources`}>{sourceDomains.join(" · ")}</Row>}
      {run.provider === null || !isSubscriptionProvider(run.provider) ? (
        <Row label={t`Estimated cost`}>{cost ?? t`Unavailable`}</Row>
      ) : (
        <Row label={t`Plan allowance used`}>{planAllowance ?? t`Unavailable`}</Row>
      )}
      <Button
        type="button"
        size="small"
        variant="ghost"
        leftIcon={<Copy />}
        className="my-1 self-start"
        data-testid={`bot-run-copy-${run.runId}`}
        onClick={copy}
      >
        {copied ? t`Copied` : t`Copy diagnostics`}
      </Button>
    </>
  );
}
