// 云电脑终端卡（SIGLA-2210，规格 `docs/bot/computer.md` §9.1；视觉照 Sigla Design `mobile-bot-chat-computer-states`）：
// 头部一行 = 状态图标 + `$ <command>`（过长省略）+ 状态 / 耗时；运行中显示固定 8 行的等宽尾部输出（贴底、自动滚动，
// 实时流只给人看、不进模型）；结束后折叠成一行摘要，点开看截断后的输出；非零退出码 / 超时默认展开带出错尾部。
// Stop 点击 = 取消所在 Run（`onStop` → `chat.stop()`，即取消整次回复），卡片当场切到「Stopped by you」；刷新 / 换设备后
// Run 摘要 status = cancelled 也回到这个状态。
// Computer unavailable（熔断 / 容量 / 封禁 / 起机失败合并；`computer_busy` 加「Try again later」）是另一张卡，不给操作项。
// 待机与恢复：状态行（待机 / 启动中 / 环境已重建）是一行灰字、不当错误；意外停机（`computer_interrupted`）是一张说明卡。
// 连接代理（SIGLA-2407，ADR-0300 §2）：命令经 `sigla connectors` 读过连接时，卡下沿一行「Read Notion (work) · 12 calls」。
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import type {
  ComputerExecTruncation,
  ComputerExecView,
  ComputerOutputLine,
  ComputerRebuildReason,
  DesktopCommandCard,
} from "@sigla/execution-target";
import { withThousands } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, Icon, Spinner, type IconName } from "../../../../../ui";
import { BotExecutionTargetLabel } from "../BotExecutionTargetLabel";
import { ConnectorReadsLine } from "./ConnectorReadsLine";

/** 运行中尾部固定显示的行数（设计稿：8 行 × 16 px）。 */
const TAIL_ROWS = 8;
const TAIL_LINE_HEIGHT = 16;

/** 「6.8s」：命令耗时（秒，一位小数）。 */
function seconds(durationMs: number): string {
  // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display, quote-format-gate/no-manual-quote-rounding -- 耗时秒数，不是金额也无千分位
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/** 运行中的耗时走字：本地从第一次看到「运行中」起算（重连后重新起算，最终耗时以结果为准）。 */
function useRunningClock(active: boolean): { elapsedMs: number; measure: () => number } {
  const startedAt = useRef<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!active) {
      startedAt.current = null;
      return;
    }
    // 挂载 / 刷新恢复时已经开始跑：从看到它的这一刻起算
    if (startedAt.current === null) startedAt.current = Date.now();
    const update = () => setElapsed(Math.max(0, Date.now() - (startedAt.current ?? Date.now())));
    const timer = setInterval(update, 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return {
    elapsedMs: elapsed,
    measure: () => Math.max(0, Date.now() - (startedAt.current ?? Date.now())),
  };
}

/** 实时尾部文本 → 最后几行（按到达顺序；空行保留成一行空白，和终端一样）。`key` = 在尾部文本里的起始字符位。 */
function tailLines(text: string | undefined): { key: string; text: string }[] {
  if (text === undefined || text === "") return [];
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines: { key: string; text: string }[] = [];
  let offset = 0;
  const segments = normalized.split("\n");
  if (segments.at(-1) === "") segments.pop();
  for (const line of segments) {
    lines.push({ key: String(offset), text: line });
    offset += line.length + 1;
  }
  return lines.slice(-TAIL_ROWS);
}

export function BotComputerExecCard({
  view,
  liveTail,
  starting = false,
  stoppedByRun = false,
  onStop,
  side,
  byName,
  showTargetLabel = true,
  leftoverProcesses,
}: {
  view: ComputerExecView;
  /** 实时尾部输出（运行中才有意义；结束态以线程里的最终结果为准）。 */
  liveTail?: string | undefined;
  /** 云电脑正在冷启动（服务端只在超过 ~2 s 时发）：运行中的卡前显示「启动中」一行。 */
  starting?: boolean;
  /** 所在 Run 已被用户取消（线程里的 Run 摘要 status = cancelled）：刷新 / 换设备后仍显示「Stopped by you」。 */
  stoppedByRun?: boolean;
  /** 点 Stop：取消所在 Run（客户端 = `chat.stop()`，即取消整次回复）。 */
  onStop?: () => void;
  /** 桌面节点（SIGLA-2255）：这条命令由谁放行（电脑 / 手机 / 已信任）。云电脑不传。 */
  side?: DesktopCommandCard["side"];
  /** 放行手机的设备名（「Allowed on iPhone 17 Pro」）；旧卡没有名字时回落「your phone」。 */
  byName?: string | null;
  /** 一次工具调用只出一行「On <名字>」（SIGLA-2265）：确认卡与结果卡共用第一张卡的标签。 */
  showTargetLabel?: boolean;
  /** 桌面节点：结束后扫到并杀掉的残留进程数（> 0 才显示）。 */
  leftoverProcesses?: number;
}) {
  const card =
    view.status === "unavailable" ? (
      <ComputerUnavailableCard busy={view.busy} />
    ) : view.status === "interrupted" ? (
      <ComputerInterruptedCard />
    ) : (
      <TerminalCard
        view={view}
        liveTail={liveTail}
        stoppedByRun={stoppedByRun}
        {...(onStop === undefined ? {} : { onStop })}
      />
    );
  const status =
    view.status === "running" && !stoppedByRun && starting
      ? "starting"
      : view.environmentRebuilt !== null
        ? "rebuilt"
        : null;
  const desktopLine = side !== undefined || (leftoverProcesses ?? 0) > 0;
  return (
    <View className="gap-[6px]">
      {showTargetLabel && <BotExecutionTargetLabel target={view.executionTarget} />}
      {status !== null && (
        <BotComputerStatusLine
          status={status}
          {...(view.environmentRebuilt === null ? {} : { rebuiltReason: view.environmentRebuilt })}
        />
      )}
      {card}
      {view.connectorReads.length > 0 && <ConnectorReadsLine reads={view.connectorReads} />}
      {desktopLine && (
        <DesktopCommandFooter
          side={side}
          byName={byName ?? null}
          executionTarget={view.executionTarget}
          leftoverProcesses={leftoverProcesses}
        />
      )}
    </View>
  );
}

/** 桌面节点终端卡的脚注（SIGLA-2255 / 2265）：点名电脑 / 手机，已信任写出电脑名，再缀残留进程数。 */
function DesktopCommandFooter({
  side,
  byName,
  executionTarget,
  leftoverProcesses = 0,
}: {
  side: DesktopCommandCard["side"] | undefined;
  byName: string | null;
  executionTarget: ComputerExecView["executionTarget"];
  leftoverProcesses: number | undefined;
}) {
  const { t } = useLingui();
  const name = executionTarget.kind === "desktop" ? executionTarget.name : t`this computer`;
  const sideLabel =
    side === "desktop" ? (
      <Trans>Allowed on {name}</Trans>
    ) : side === "phone" ? (
      byName === null ? (
        t`Allowed on your phone`
      ) : (
        <Trans>Allowed on {byName}</Trans>
      )
    ) : side === "trusted" ? (
      <Trans>Ran without asking ({name} is trusted)</Trans>
    ) : null;
  return (
    <View className="flex-row flex-wrap gap-x-2 px-1">
      {sideLabel !== null && (
        <Text testID="bot-desktop-command-side" className="text-caption text-text-3">
          {sideLabel}
        </Text>
      )}
      {leftoverProcesses > 0 && (
        <Text testID="bot-desktop-command-leftovers" className="text-caption text-text-3">
          <Plural
            value={leftoverProcesses}
            one="# leftover process was stopped"
            other="# leftover processes were stopped"
          />
        </Text>
      )}
    </View>
  );
}

/** 云电脑状态行（规格 §9.1）：一行灰字，不当错误；启动中带转圈，其余带圆点。 */
export function BotComputerStatusLine({
  status,
  rebuiltReason = "snapshot_expired",
}: {
  status: "starting" | "idle" | "rebuilt";
  /** 环境重建的原因（仅 `rebuilt` 用）：`reset` = 所有者重置、文件已清；其余两种文件仍在。 */
  rebuiltReason?: ComputerRebuildReason;
}) {
  const { t } = useLingui();
  return (
    <View
      accessibilityRole="status"
      testID={`bot-computer-status-${status}`}
      className="flex-row items-center gap-[6px] px-1"
    >
      {status === "starting" ? (
        <Spinner tone="neutral" />
      ) : (
        <View className="size-[6px] shrink-0 rounded-full bg-text-3" />
      )}
      <Text className="flex-1 text-label text-text-3">
        {status === "starting"
          ? t`Starting computer…`
          : status === "idle"
            ? t`Computer is idle. Your files are kept.`
            : rebuiltReason === "reset"
              ? t`Environment rebuilt. Its files were cleared.`
              : t`Environment rebuilt. Your files are still there.`}
      </Text>
    </View>
  );
}

type TerminalView = Exclude<ComputerExecView, { status: "unavailable" | "interrupted" }>;

function TerminalCard({
  view,
  liveTail,
  stoppedByRun,
  onStop,
}: {
  view: TerminalView;
  liveTail?: string | undefined;
  stoppedByRun: boolean;
  onStop?: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const running = view.status === "running";
  // 点过 Stop：当场切到「Stopped by you」，不等服务端把线程刷成 cancelled；之后服务端回 exit 137 也不翻回「exited」。
  const [stopRequestedMs, setStopRequestedMs] = useState<number | null>(null);
  const killedByStop = stoppedByRun && view.status === "exited" && view.exitCode === 137;
  const stopped = stopRequestedMs !== null || (running && stoppedByRun) || killedByStop;
  const clock = useRunningClock(running && !stopped);
  const failed = !stopped && view.status === "exited" && view.failed;
  const stoppedDurationMs = stopRequestedMs ?? (view.status === "exited" ? view.durationMs : null);
  const hasBody = view.status === "exited" || view.status === "timeout" || stopped;
  // 用户点过以用户为准；没点过按读模型的 `defaultOpen`（出错 / 超时 / 被 Stop 展开，成功折叠）。
  const [toggled, setToggled] = useState<boolean | null>(null);
  const defaultOpen =
    view.status === "exited" || view.status === "timeout" ? view.defaultOpen : true;
  const open = hasBody && (toggled ?? (stopped ? true : defaultOpen));

  return (
    <View
      testID={`bot-computer-exec-${view.toolCallId}`}
      className="overflow-hidden rounded-card bg-card"
    >
      <View className="min-h-[44px] flex-row items-center gap-2 pl-[14px] pr-1.5">
        <StatusIcon view={view} stopped={stopped} />
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 font-mono text-body text-foreground"
          testID="bot-computer-exec-command"
        >
          <Text className="text-text-3">{"$ "}</Text>
          {view.command}
        </Text>
        <Text
          numberOfLines={1}
          className={`shrink-0 text-label ${
            failed ? "text-short" : view.status === "timeout" ? "text-warning" : "text-text-3"
          }`}
          testID="bot-computer-exec-status"
        >
          {stopped ? (
            <StoppedStatus durationMs={stoppedDurationMs} />
          ) : running ? (
            `${String(Math.floor(clock.elapsedMs / 1000))}s`
          ) : (
            <StatusText view={view} />
          )}
        </Text>
        {running && !stopped && onStop !== undefined && (
          <Button
            variant="secondary"
            size="small"
            leftIcon="stop"
            accessibilityLabel={t`Stop this reply`}
            onPress={() => {
              setStopRequestedMs(clock.measure());
              onStop();
            }}
          >
            {t`Stop`}
          </Button>
        )}
        {hasBody && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={open ? t`Hide output` : t`Show output`}
            accessibilityState={{ expanded: open }}
            onPress={() => setToggled(!open)}
            hitSlop={8}
            className="size-8 shrink-0 items-center justify-center"
          >
            <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
              <Icon name="chevron-down" size={14} color={colors.text3} />
            </View>
          </Pressable>
        )}
      </View>
      {running && !stopped && (
        <View
          testID="bot-computer-exec-live"
          style={{ height: TAIL_ROWS * TAIL_LINE_HEIGHT }}
          className="justify-end overflow-hidden border-t border-hair bg-fill-3 px-[14px] py-2"
        >
          {tailLines(liveTail).map((line) => (
            <Text
              // 临时展示：只留最后 8 行；key = 行首在尾部文本里的字符位（文本只追加，位置稳定，不重排）。
              key={line.key}
              numberOfLines={1}
              className="font-mono text-caption leading-[16px] text-foreground"
            >
              {line.text === "" ? " " : line.text}
            </Text>
          ))}
        </View>
      )}
      {stopped && open && (
        <View
          testID="bot-computer-exec-output"
          className="gap-1.5 border-t border-hair bg-fill-3 px-[14px] py-2"
        >
          {view.status === "exited" && view.truncated !== null && (
            <Text className="text-caption text-text-3">
              <TrimmedNote truncated={view.truncated} />
            </Text>
          )}
          <OutputLines lines={view.status === "exited" ? view.lines : errorLinesOf(liveTail)} />
          <Text className="text-caption text-muted-foreground">
            <Trans>You stopped this reply.</Trans>
          </Text>
        </View>
      )}
      {!stopped && open && (view.status === "exited" || view.status === "timeout") && (
        <View
          testID="bot-computer-exec-output"
          className="gap-1.5 border-t border-hair bg-fill-3 px-[14px] py-2"
        >
          {view.truncated !== null && (
            <Text className="text-caption text-text-3">
              <TrimmedNote truncated={view.truncated} />
            </Text>
          )}
          <OutputLines lines={view.lines} />
          {view.status === "timeout" && (
            <Text className="text-caption text-muted-foreground">
              <TimeoutNote timeoutSec={view.timeoutSec} />
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

/** 被 Stop 的卡显示「Stopped · 3.1s」：耗时只有本地点过 Stop 时才知道；刷新后只显示「Stopped」。 */
function StoppedStatus({ durationMs }: { durationMs: number | null }) {
  if (durationMs === null) return <Trans>Stopped</Trans>;
  const duration = seconds(durationMs);
  return <Trans>Stopped · {duration}</Trans>;
}

/** 实时尾部文本 → 输出行（只做 Stop 后的展示；出错行同样标红）。 */
function errorLinesOf(text: string | undefined): ComputerOutputLine[] {
  return tailLines(text).map((line) => ({
    text: line.text,
    error: /Error|Traceback/.test(line.text),
  }));
}

/** 头部状态：运行中 / exit N · 耗时 / 超时 · 上限 / 没跑成。 */
function StatusText({ view }: { view: TerminalView }) {
  switch (view.status) {
    case "running":
      return <Trans>Running</Trans>;
    case "exited": {
      const exitCode = String(view.exitCode);
      const duration = seconds(view.durationMs);
      return (
        <Trans>
          exit {exitCode} · {duration}
        </Trans>
      );
    }
    case "timeout": {
      const limit = String(view.timeoutSec);
      return <Trans>Timed out · {limit}s</Trans>;
    }
    case "failed":
      return <Trans>Didn&apos;t run</Trans>;
  }
}

function TrimmedNote({ truncated }: { truncated: ComputerExecTruncation }) {
  if (truncated.shownLines !== null) {
    const shown = withThousands(String(truncated.shownLines));
    const total = withThousands(String(truncated.totalLines));
    return (
      <Trans>
        Output trimmed · showing {shown} of {total} lines
      </Trans>
    );
  }
  const shown = withThousands(String(truncated.shownChars));
  const total = withThousands(String(truncated.totalChars));
  return (
    <Trans>
      Output trimmed · showing {shown} of {total} characters
    </Trans>
  );
}

function TimeoutNote({ timeoutSec }: { timeoutSec: number }) {
  const limit = String(timeoutSec);
  return <Trans>Stopped at the {limit} s limit. Above is what it printed before that.</Trans>;
}

function OutputLines({ lines }: { lines: readonly ComputerOutputLine[] }) {
  const { t } = useLingui();
  if (lines.length === 0) {
    return <Text className="font-mono text-caption text-text-3">{t`No output`}</Text>;
  }
  return (
    <ScrollView style={{ maxHeight: 320 }} nestedScrollEnabled>
      {lines.map((line, index) => (
        <Text
          // 输出行没有稳定 id，按位置 + 文本即身份（只读、不重排）。
          key={`${String(index)}:${line.text}`}
          selectable
          className={`font-mono text-caption leading-[16px] ${
            line.error ? "text-short" : "text-foreground"
          }`}
        >
          {line.text === "" ? " " : line.text}
        </Text>
      ))}
    </ScrollView>
  );
}

const STATUS_ICON: Record<
  Exclude<TerminalView["status"], "running">,
  { readonly name: IconName; readonly tone: "long" | "short" | "warning" | "muted" }
> = {
  exited: { name: "checkmark", tone: "long" },
  timeout: { name: "time-outline", tone: "warning" },
  failed: { name: "close", tone: "muted" },
};

function StatusIcon({ view, stopped }: { view: TerminalView; stopped: boolean }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  if (stopped) {
    return <Icon name="stop" size={14} color={colors.text3} accessibilityLabel={t`Stopped`} />;
  }
  if (view.status === "running") return <Spinner tone="neutral" />;
  const glyph =
    view.status === "exited" && view.exitCode !== 0
      ? { name: "close" as const, tone: "short" as const }
      : STATUS_ICON[view.status];
  const color =
    glyph.tone === "long"
      ? colors.long
      : glyph.tone === "short"
        ? colors.short
        : glyph.tone === "warning"
          ? colors.warning
          : colors.text3;
  return <Icon name={glyph.name} size={14} color={color} />;
}

function ComputerUnavailableCard({ busy }: { busy: boolean }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View
      accessibilityRole="status"
      testID="bot-computer-unavailable"
      className="flex-row items-start gap-[10px] rounded-card bg-card px-[14px] py-3"
    >
      <View className="pt-px">
        <Icon name="cloud-offline-outline" size={18} color={colors.text3} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="text-title font-semibold text-foreground">{t`Computer unavailable`}</Text>
          {busy && (
            <View className="rounded-full bg-fill-2 px-2 py-px">
              <Text className="text-caption text-muted-foreground">{t`Try again later`}</Text>
            </View>
          )}
        </View>
        <Text className="text-label text-muted-foreground">
          {busy
            ? t`Your other bots are using all of your computer right now.`
            : t`This step didn't run. Your bot will answer without it.`}
        </Text>
      </View>
    </View>
  );
}

/** 意外停机（`computer_interrupted`，ADR-0254 §6）：说明已回到上次待机的现场，不给操作项。 */
function ComputerInterruptedCard() {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View
      accessibilityRole="status"
      testID="bot-computer-interrupted"
      className="flex-row items-start gap-[10px] rounded-card bg-card px-[14px] py-3"
    >
      <View className="pt-px">
        <Icon name="alert-circle-outline" size={18} color={colors.warning} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-title font-semibold text-foreground">
          {t`Computer stopped unexpectedly`}
        </Text>
        <Text className="text-label text-muted-foreground">
          {t`It’s back to how it was when it last went idle. Changes after that weren’t saved.`}
        </Text>
      </View>
    </View>
  );
}
