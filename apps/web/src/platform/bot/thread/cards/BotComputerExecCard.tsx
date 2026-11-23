// 云电脑终端卡（SIGLA-2196 / 2197 / 2205，规格 `docs/bot/computer.md` §9.1；视觉照 Sigla Design `web-bot-computer-cards`，web Bot 独立页与
// 交易页侧栏 Bot tab 共用）。读模型在 `@sigla/bot` 的 `computerExecsOf`，这里只格式化：头部一行 = 状态图标 + `$ <command>`（过长省略）+
// 状态 / 耗时；运行中显示固定 8 行的等宽尾部输出（贴底、自动滚动，实时流只给人看、不进模型）；结束后折叠成一行摘要，点开看截断后的
// 输出；非零退出码 / 超时默认展开带出错尾部。
// Stop（SIGLA-2205）：运行中显示 Stop，点击 = 取消所在 Run（`onStop` → `chat.stop()`，即取消整次回复），卡片当场切到
// 「Stopped by you」；Run 收尾后线程里的 Run 摘要 status = cancelled 也回到这个状态（刷新 / 换设备一致）。
// Computer unavailable（熔断 / 容量 / 封禁 / 起机失败合并；`computer_busy` 加「Try again later」）是另一张卡，不给用户可操作项。
// 待机与恢复（SIGLA-2199）：状态行（待机 / 启动中 / 环境已重建）是一行灰字、不当错误；意外停机（`computer_interrupted`）是一张
// 说明卡（已回到上次待机的现场），也不给操作项。
// 连接代理（SIGLA-2407，ADR-0300 §2）：命令经 `sigla connectors` 读过连接时，卡下沿一行「Read Notion (work) · 12 calls」，所有者看得到这条
// 命令读了哪些连接（代理调用不单独成为 tool part）。
import { useEffect, useRef, useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { AlertCircle, Check, ChevronDown, Clock, CloudOff, Loader2, Square, X } from "lucide-react";

import type {
  ComputerConnectorRead,
  ComputerExecTruncation,
  ComputerExecView,
  ComputerOutputLine,
  ComputerRebuildReason,
} from "@sigla/execution-target";
import { withThousands } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { BotExecutionTargetLabel } from "./BotExecutionTargetLabel";

/** 运行中尾部固定显示的行数（设计稿：8 行 × 18 px）。 */
const TAIL_ROWS = 8;
const TAIL_LINE_HEIGHT_PX = 18;

/** 「6.8s」：命令耗时（秒，一位小数）。 */
function seconds(durationMs: number): string {
  // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display, quote-format-gate/no-manual-quote-rounding -- 耗时秒数，不是金额也无千分位
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/** 运行中的耗时走字：本地从第一次看到「运行中」起算（重连后重新起算，最终耗时以结果为准）。`measure` = 此刻的毫秒数（点 Stop 用）。 */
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
  onOpenComputers,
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
  side?: "desktop" | "phone" | "trusted";
  /** 放行手机的设备名（「Allowed on iPhone 17 Pro」）；旧卡没有名字时回落「your phone」。 */
  byName?: string | null;
  /** 一次工具调用只出一行「On <名字>」（SIGLA-2264）：确认卡与结果卡共用第一张卡的标签。 */
  showTargetLabel?: boolean;
  /** 交易页侧栏：点卡头就地打开 Where bots run。 */
  onOpenComputers?: (() => void) | undefined;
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
  return (
    <div className="flex flex-col gap-1.5">
      {showTargetLabel && (
        <BotExecutionTargetLabel target={view.executionTarget} onOpen={onOpenComputers} />
      )}
      {status !== null && (
        <BotComputerStatusLine
          status={status}
          {...(view.environmentRebuilt === null ? {} : { rebuiltReason: view.environmentRebuilt })}
        />
      )}
      {card}
      {view.connectorReads.length > 0 && <ConnectorReadsLine reads={view.connectorReads} />}
      {(side !== undefined || (leftoverProcesses ?? 0) > 0) && (
        <div className="text-caption text-text-3 flex flex-wrap items-center gap-x-2">
          {side !== undefined && (
            <span data-testid="bot-desktop-command-side" data-side={side}>
              <CommandSideLabel target={view.executionTarget} side={side} byName={byName ?? null} />
            </span>
          )}
          {(leftoverProcesses ?? 0) > 0 && (
            <span data-testid="bot-desktop-command-leftovers">
              <Plural
                value={leftoverProcesses ?? 0}
                one="# leftover process was stopped"
                other="# leftover processes were stopped"
              />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** 终端卡下沿的连接读取汇总（ADR-0300 §2「留痕」）：每个 (connector, 连接) 一段，失败数非零才带。 */
function ConnectorReadsLine({ reads }: { readonly reads: readonly ComputerConnectorRead[] }) {
  return (
    <div
      className="text-caption text-text-3 flex flex-wrap items-center gap-x-2"
      data-testid="bot-computer-exec-connector-reads"
    >
      {reads.map((read) => (
        <span key={`${read.connector}:${read.connection}`}>
          <ConnectorReadLabel read={read} />
        </span>
      ))}
    </div>
  );
}

function ConnectorReadLabel({ read }: { readonly read: ComputerConnectorRead }) {
  const { title, connection, count, errors } = read;
  return (
    <>
      {connection === "" ? (
        <Trans>Read {title}</Trans>
      ) : (
        <Trans>
          Read {title} ({connection})
        </Trans>
      )}
      {" · "}
      <Plural value={count} one="# call" other="# calls" />
      {errors > 0 && (
        <>
          {" · "}
          <Plural value={errors} one="# failed" other="# failed" />
        </>
      )}
    </>
  );
}

/** 终端卡下沿的放行来源（SIGLA-2264）：点名电脑 / 手机，已信任写出电脑名。 */
function CommandSideLabel({
  target,
  side,
  byName,
}: {
  readonly target: ComputerExecView["executionTarget"];
  readonly side: "desktop" | "phone" | "trusted";
  readonly byName: string | null;
}) {
  const { t } = useLingui();
  const name = target.kind === "desktop" ? target.name : t`this computer`;
  if (side === "trusted") return <Trans>Ran without asking ({name} is trusted)</Trans>;
  if (side === "phone") {
    return byName === null ? t`Allowed on your phone` : <Trans>Allowed on {byName}</Trans>;
  }
  return <Trans>Allowed on {name}</Trans>;
}

/** 云电脑状态行（规格 §9.1）：一行灰字，不当错误；启动中带转圈，其余带圆点。 */
export function BotComputerStatusLine({
  status,
  rebuiltReason = "snapshot_expired",
}: {
  status: "starting" | "idle" | "rebuilt";
  /** 环境重建的原因（仅 `rebuilt` 用）：`reset` = 所有者重置、文件已清；其余两种文件仍在（SIGLA-2206）。 */
  rebuiltReason?: ComputerRebuildReason;
}) {
  const { t } = useLingui();
  return (
    <div
      role="status"
      data-testid={`bot-computer-status-${status}`}
      className="text-text-3 text-label flex items-center gap-1.5"
    >
      {status === "starting" ? (
        <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        <span aria-hidden="true" className="bg-text-3 size-1.5 shrink-0 rounded-full" />
      )}
      <span>
        {status === "starting"
          ? t`Starting computer…`
          : status === "idle"
            ? t`Computer is idle. Your files are kept.`
            : rebuiltReason === "reset"
              ? t`Environment rebuilt. Its files were cleared.`
              : t`Environment rebuilt. Your files are still there.`}
      </span>
    </div>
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
  const running = view.status === "running";
  // 点过 Stop：当场切到「Stopped by you」，不等服务端把线程刷成 cancelled；之后服务端回 exit 137 也不翻回「exited」。
  // 没点过（刷新 / 换设备）：Run 摘要 cancelled + 卡还在跑，或本轮被 SIGKILL 收尾（exit 137）都按 Stop 显示。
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
    <div
      data-testid={`bot-computer-exec-${view.toolCallId}`}
      data-status={stopped ? "stopped" : view.status}
      className="rounded-container ring-border flex flex-col overflow-hidden ring-1"
    >
      <div className="flex min-h-9 items-center gap-2 py-1.5 pr-1.5 pl-3">
        <StatusIcon view={view} stopped={stopped} />
        <span
          title={view.command}
          className="text-label font-code min-w-0 flex-1 truncate"
          data-testid="bot-computer-exec-command"
        >
          <span className="text-text-3">{"$ "}</span>
          {view.command}
        </span>
        <span
          className={cn(
            "text-label shrink-0 whitespace-nowrap",
            failed
              ? "text-short"
              : view.status === "timeout"
                ? "text-warning"
                : "text-muted-foreground",
          )}
          data-testid="bot-computer-exec-status"
        >
          {stopped ? (
            <StoppedStatus durationMs={stoppedDurationMs} />
          ) : running ? (
            `${String(Math.floor(clock.elapsedMs / 1000))}s`
          ) : (
            <StatusText view={view} />
          )}
        </span>
        {running && !stopped && onStop !== undefined && (
          <Button
            variant="secondary"
            size="small"
            radius="full"
            aria-label={t`Stop this run`}
            title={t`Stops the whole reply and the command`}
            onClick={() => {
              setStopRequestedMs(clock.measure());
              onStop();
            }}
            className="shrink-0 gap-1 px-2"
          >
            <Square className="size-2.5 fill-current" aria-hidden="true" />
            {t`Stop`}
          </Button>
        )}
        {hasBody && (
          <Button
            variant="ghost"
            size="small"
            iconOnly
            aria-label={open ? t`Hide output` : t`Show output`}
            aria-expanded={open}
            onClick={() => setToggled(!open)}
            className="text-muted-foreground shrink-0"
          >
            <ChevronDown className={cn("size-3.5", open && "rotate-180")} aria-hidden="true" />
          </Button>
        )}
      </div>
      {running && !stopped && (
        <div
          className="bg-fill-3 border-border text-caption font-code flex flex-col justify-end overflow-hidden border-t px-3 pt-2 pb-2.5 leading-[18px]"
          data-testid="bot-computer-exec-live"
          style={{ height: TAIL_ROWS * TAIL_LINE_HEIGHT_PX }}
        >
          {tailLines(liveTail).map((line) => (
            <div
              // 临时展示：只留最后 8 行；key = 行首在尾部文本里的字符位（文本只追加，位置稳定，不重排）。
              key={line.key}
              className={cn("truncate whitespace-pre", line.text.length === 0 && "min-h-[18px]")}
            >
              {line.text}
            </div>
          ))}
        </div>
      )}
      {stopped && open && (
        <div
          className="bg-fill-3 border-border flex flex-col gap-1.5 border-t px-3 pt-2 pb-2.5"
          data-testid="bot-computer-exec-output"
        >
          {view.status === "exited" && view.truncated !== null && (
            <span className="text-text-3 text-caption">
              <TrimmedNote truncated={view.truncated} />
            </span>
          )}
          <OutputLines lines={view.status === "exited" ? view.lines : errorLinesOf(liveTail)} />
          <span className="text-muted-foreground text-caption">
            <Trans>You stopped this reply.</Trans>
          </span>
        </div>
      )}
      {!stopped && open && (view.status === "exited" || view.status === "timeout") && (
        <div
          className="bg-fill-3 border-border flex flex-col gap-1.5 border-t px-3 pt-2 pb-2.5"
          data-testid="bot-computer-exec-output"
        >
          {view.truncated !== null && (
            <span className="text-text-3 text-caption">
              <TrimmedNote truncated={view.truncated} />
            </span>
          )}
          <OutputLines lines={view.lines} />
          {view.status === "timeout" && (
            <span className="text-muted-foreground text-caption">
              <TimeoutNote timeoutSec={view.timeoutSec} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** 被 Stop 的卡显示「Stopped · 3.1s」：耗时只有本地点过 Stop 时才知道；刷新后从 Run 摘要恢复只显示「Stopped」。 */
function StoppedStatus({ durationMs }: { durationMs: number | null }) {
  if (durationMs === null) return <Trans>Stopped</Trans>;
  return <Trans>Stopped · {seconds(durationMs)}</Trans>;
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
    return <span className="text-text-3 text-caption font-code">{t`No output`}</span>;
  }
  return (
    <div className="text-caption font-code max-h-80 overflow-auto leading-[18px]">
      {lines.map((line, index) => (
        <div
          // 输出行没有稳定 id，按位置即身份（只读、不重排）。
          key={index}
          className={cn("whitespace-pre", line.error ? "text-short" : "text-foreground")}
        >
          {line.text === "" ? " " : line.text}
        </div>
      ))}
    </div>
  );
}

function StatusIcon({ view, stopped }: { view: TerminalView; stopped: boolean }) {
  const { t } = useLingui();
  const className = "size-3.5 shrink-0";
  if (stopped) {
    return (
      <Square
        className={cn(className, "text-muted-foreground fill-current")}
        aria-label={t`Stopped`}
      />
    );
  }
  switch (view.status) {
    case "running":
      return (
        <Loader2
          className={cn(className, "text-muted-foreground animate-spin")}
          aria-label={t`Running`}
        />
      );
    case "exited":
      return view.exitCode === 0 ? (
        <Check className={cn(className, "text-success")} aria-label={t`Exited 0`} />
      ) : (
        <X className={cn(className, "text-short")} aria-label={t`Failed`} />
      );
    case "timeout":
      return <Clock className={cn(className, "text-warning")} aria-label={t`Timed out`} />;
    case "failed":
      return <X className={cn(className, "text-muted-foreground")} aria-label={t`Didn't run`} />;
  }
}

function ComputerUnavailableCard({ busy }: { busy: boolean }) {
  const { t } = useLingui();
  return (
    <div
      role="status"
      data-testid="bot-computer-unavailable"
      className="bg-fill-2 rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <CloudOff className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-body font-medium">{t`Computer unavailable`}</span>
          {busy && (
            <span className="bg-fill text-muted-foreground text-caption rounded-control px-1.5">
              {t`Try again later`}
            </span>
          )}
        </span>
        <span className="text-muted-foreground text-label">
          {busy
            ? t`Your other bots are using all of your computer right now.`
            : t`This step didn't run. Your bot will answer without it.`}
        </span>
      </span>
    </div>
  );
}

/** 意外停机（`computer_interrupted`，ADR-0254 §6）：说明已回到上次待机的现场，不给操作项。 */
function ComputerInterruptedCard() {
  const { t } = useLingui();
  return (
    <div
      role="status"
      data-testid="bot-computer-interrupted"
      className="bg-fill-2 rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <AlertCircle className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-medium">{t`Computer stopped unexpectedly`}</span>
        <span className="text-muted-foreground text-label">
          {t`It's back to how it was when it last went idle. Changes after that weren't saved.`}
        </span>
      </span>
    </div>
  );
}
