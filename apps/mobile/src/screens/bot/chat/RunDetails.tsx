// 可折叠的运行详情（原 `BotMessage` 内联，SIG-248 抽出）：摘要随消息同帧到达（标题行不二次撑高），
// 展开才懒加载完整 Run（SIGLA-1897）。统一界面按卡片插槽渲染。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useBotRun, type BotOwnerSession, type RunSummaryMetadata, type RunView } from "@sigla/bot";
import { runDiagnostics, runSourceDomains } from "@sigla/bot/shell";
import { isSubscriptionProvider } from "@sigla/model-access/shell";
import { withThousands } from "@sigla/shared-kernel";
import { botRunDmCardOf, shareDmCard } from "@sigla/social/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Icon, Row, Spinner, useCopy } from "../../../ui";
import { useRunFailureMessage, useRunStatusLabel } from "../runCopy";
import { useResearchToolLabel, useRunSourceLabel } from "./chatCopy";
import { formatRunCost } from "./run/runCost";

/** token 数是整数计数（非金额），只加千分位（随用户的数字格式偏好，ADR-0168）。 */
function formatCount(value: number): string {
  return withThousands(String(value));
}

export function RunDetails({
  session,
  botId,
  botName,
  summary,
}: {
  session: BotOwnerSession;
  botId: string;
  botName: string;
  summary: RunSummaryMetadata;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [open, setOpen] = useState(false);
  const detail = useBotRun(session, botId, summary.runId, open);

  return (
    <View testID={`bot-run-${summary.runId}`}>
      <Pressable
        testID={`bot-run-toggle-${summary.runId}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        // 左缩进 16 与气泡文字对齐（稿 `mobile-bot-chat`）
        className="min-h-8 flex-row items-center gap-[4px] self-start pl-[16px]"
      >
        <Text className="text-caption text-text-3">{t`Run details`}</Text>
        <Icon name={open ? "chevron-down" : "chevron-forward"} size={11} color={colors.text3} />
      </Pressable>
      {open && (
        <View className="rounded-lg bg-fill-2 px-3 py-1">
          {detail.data !== undefined ? (
            <RunDetailRows run={detail.data} botId={botId} botName={botName} />
          ) : detail.isError ? (
            <Text className="py-1 text-caption text-muted-foreground">
              {t`Couldn’t reach Bot. Check your connection and try again.`}
            </Text>
          ) : (
            <View className="items-start py-1">
              <Spinner tone="neutral" accessibilityLabel={t`Loading`} />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function RunDetailRows({ run, botId, botName }: { run: RunView; botId: string; botName: string }) {
  const { t } = useLingui();
  const statusLabel = useRunStatusLabel();
  const { copy, isCopied } = useCopy();
  const sourceLabel = useRunSourceLabel();
  const failureMessage = useRunFailureMessage();
  const toolLabel = useResearchToolLabel();
  const diagnostics = runDiagnostics(run);
  const sourceDomains = runSourceDomains(run);
  const cost = formatRunCost(run.costEstimateUsd);
  // 订阅套餐的 Run 不显示「约花费」：占套餐额度约多少（ADR-0287 §8）
  const planAllowance = formatRunCost(run.planAllowanceUsd);
  const input = formatCount(run.inputTokens);
  const output = formatCount(run.outputTokens);
  const cached = formatCount(run.cachedTokens);

  return (
    <>
      <Row
        size="sm"
        label={t`Share`}
        value={
          <Button
            variant="link"
            size="small"
            testID={`bot-run-share-${run.runId}`}
            onPress={() => {
              shareDmCard(
                botRunDmCardOf({
                  botId,
                  botName,
                  runId: run.runId,
                  title: sourceLabel(run.source),
                  status: statusLabel(run.status),
                  model: run.modelId ?? run.provider,
                  startedAt: run.startedAt,
                  inputTokens: run.inputTokens,
                  outputTokens: run.outputTokens,
                  costUsd: run.costEstimateUsd,
                  now: new Date().toISOString(),
                }),
              );
            }}
          >
            {t`Share run`}
          </Button>
        }
        mono={false}
      />
      <Row size="sm" label={t`Source`} value={sourceLabel(run.source)} mono={false} />
      <Row
        size="sm"
        label={t`Status`}
        value={statusLabel(run.status)}
        mono={false}
        tone={run.status === "failed" ? "short" : undefined}
        {...(run.failureReason === null ? {} : { sub: failureMessage(run.failureReason) })}
      />
      <Row
        size="sm"
        label={t`Tokens`}
        value={
          <Trans>
            In {input} · out {output} · cached {cached}
          </Trans>
        }
      />
      {run.toolCalls.length > 0 && (
        <Row
          size="sm"
          label={t`Tools`}
          mono={false}
          value={run.toolCalls
            .map(
              (call) =>
                `${toolLabel(call.tool)}${call.ok ? "" : ` (${call.errorCode ?? "error"})`}`,
            )
            .join(" · ")}
        />
      )}
      {sourceDomains.length > 0 && (
        <Row size="sm" label={t`Web sources`} mono={false} value={sourceDomains.join(" · ")} />
      )}
      {run.provider === null || !isSubscriptionProvider(run.provider) ? (
        <Row size="sm" label={t`Estimated cost`} value={cost ?? t`Unavailable`} />
      ) : (
        <Row size="sm" label={t`Plan allowance used`} value={planAllowance ?? t`Unavailable`} />
      )}
      <Button
        testID={`bot-run-copy-${run.runId}`}
        variant="ghost"
        size="regular"
        leftIcon={isCopied(diagnostics) ? "checkmark" : "copy-outline"}
        className="my-1 self-start"
        onPress={() => copy(diagnostics)}
      >
        {t`Copy diagnostics`}
      </Button>
    </>
  );
}
