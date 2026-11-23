// 检查栏（稿 `web-bot-chat` inspector）：Profile / Routines / Runs 三页，这个 bot 建过策略时多一页 Strategies（SIGLA-2190）。
// 宽屏与线程并排，窄屏收进右侧 Sheet（页面决定容器）。
// Profile：头像 + 名字 + 来源模板、Instructions、单 bot 静音开关（静音照常运行、结果照常落进对话，只是不推送）、连接授予（Connections 小节，与连接详情同一控件，SIGLA-2390）、
// 指向 Bot settings 的共享项、删除（确认弹层归 `DeleteBotDialog`：它建的策略还在跑时写明会继续运行、可一起停止）。
// Routines：列表 + 开关 + 新建 / 编辑（弹层归 `routines/RoutineDialog`）。Runs：今天的 token 与约花费合计 + 最近的 Run。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight, Laptop, Plus, Share2 } from "lucide-react";

import {
  useBotModelAccess,
  useBotProfile,
  useBotRuns,
  useSetBotMuted,
  type BotOwnerSession,
  type BotView,
  type RunView,
} from "@sigla/bot";
import { hostedUsageCard, profileUsedPercent } from "@sigla/bot/shell";
import { useConnections } from "@sigla/connectors";
import { connectionLabel } from "@sigla/connectors/shell";
import { useBotDesktopNodes } from "@sigla/execution-target";
import { useBotCredentials, useBotModelSlots } from "@sigla/model-access";
import { credentialLabel, slotCredential } from "@sigla/model-access/shell";
import { useBotRoutines, useUpdateRoutine, type RoutineView } from "@sigla/routines";
import { ACTIVE_MARKET_DATA_DEMAND, formatClockTime, withThousands } from "@sigla/shared-kernel";
import { botRunDmCardOf, shareDmCard } from "@sigla/social/shell";
import { useStrategies } from "@sigla/strategy";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";
import { Switch } from "@sigla/uikit/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { BotAvatar } from "@/platform/bot/BotAvatar";
import {
  useRoutineLastLine,
  useRoutineWhenLine,
  useRunSourceLabel,
  useRunStatusLabel,
} from "@/platform/bot/thread/chatCopy";
import { formatRunCost } from "@/platform/bot/thread/runCost";
import { dragRegionProps } from "@/platform/shell-adapter/titleBar";

import { templateCopyOf } from "../botCopy";
import { GrantControl } from "../GrantControl";
import { NoTrainingModelHint } from "../NoTrainingModelHint";
import { BotStrategiesPanel } from "./BotStrategiesPanel";
import { DeleteBotDialog } from "./DeleteBotDialog";
import { RoutineDesktopNodeNotice } from "./routines/RoutineDesktopNodeNotice";
import { runsToday } from "./runsSummary";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export type InspectorTab = "profile" | "routines" | "runs" | "strategies";

export function BotInspector({
  session,
  bot,
  tab,
  onTabChange,
  onEditBot,
  onNewRoutine,
  onEditRoutine,
  onDeleted,
}: {
  session: BotOwnerSession;
  bot: BotView;
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onEditBot: () => void;
  onNewRoutine: () => void;
  onEditRoutine: (routine: RoutineView) => void;
  onDeleted: () => void;
}) {
  const { t } = useLingui();
  const list = useStrategies(session, DEMAND, { botId: bot.botId }).data;
  const strategies = list === undefined || list.scripts.length === 0 ? null : list;
  // 没有策略（或策略都删了）时没有这一页，停在这页就回 Profile
  const shown = tab === "strategies" && strategies === null ? "profile" : tab;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="bot-inspector">
      {/* 桌面壳：tab 行与左侧页头同处窗口顶部，留白一并算标题栏（tab 本身是 button，自动 no-drag） */}
      <Tabs
        value={shown}
        onValueChange={(next) => onTabChange(next as InspectorTab)}
        {...dragRegionProps()}
        className="px-4 pt-3 pb-2"
      >
        <TabsList className="w-full" aria-label={t`Bot details`}>
          <TabsTrigger value="profile" className="flex-1" data-testid="bot-inspector-tab-profile">
            {t`Profile`}
          </TabsTrigger>
          <TabsTrigger value="routines" className="flex-1" data-testid="bot-inspector-tab-routines">
            {t`Routines`}
          </TabsTrigger>
          <TabsTrigger value="runs" className="flex-1" data-testid="bot-inspector-tab-runs">
            {t({ message: "Runs", context: "trigger-mode" })}
          </TabsTrigger>
          {strategies !== null && (
            <TabsTrigger
              value="strategies"
              className="flex-1"
              data-testid="bot-inspector-tab-strategies"
            >
              {t`Strategies`}
            </TabsTrigger>
          )}
        </TabsList>
      </Tabs>
      <div data-thin-scroll className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {shown === "profile" && (
          <ProfilePanel session={session} bot={bot} onEdit={onEditBot} onDeleted={onDeleted} />
        )}
        {shown === "routines" && (
          <RoutinesPanel
            session={session}
            botId={bot.botId}
            onNew={onNewRoutine}
            onEdit={onEditRoutine}
          />
        )}
        {shown === "runs" && <RunsPanel session={session} botId={bot.botId} botName={bot.name} />}
        {shown === "strategies" && strategies !== null && (
          <BotStrategiesPanel
            botId={bot.botId}
            scripts={strategies.scripts}
            summary={strategies.summary}
          />
        )}
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground text-label leading-4">{children}</span>;
}

function ProfilePanel({
  session,
  bot,
  onEdit,
  onDeleted,
}: {
  session: BotOwnerSession;
  bot: BotView;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const setMuted = useSetBotMuted(session);
  const connections = useConnections(session, DEMAND);
  const [deleting, setDeleting] = useState(false);
  const credentials = useBotCredentials(session, DEMAND);
  const slots = useBotModelSlots(session, DEMAND);
  const chatCredential = slotCredential(credentials.data ?? [], slots.data ?? null, "chat");
  const access = useBotModelAccess(session, DEMAND).data;
  const usedPercent =
    access === undefined ? 0 : hostedUsageCard(access.usage, new Date()).usedPercent;
  const profile = useBotProfile(session, DEMAND);
  const template = templateCopyOf(bot.templateKey);
  const profileUsed = profile.data === undefined ? undefined : profileUsedPercent(profile.data);

  const setNotifications = (on: boolean) =>
    setMuted.mutate(
      { botId: bot.botId, muted: !on },
      {
        onError: () =>
          toast.error(t`Couldn’t change notifications for this bot. Please try again.`),
      },
    );

  const sharedLinkClass =
    "hover:bg-fill flex items-center gap-2 px-3 py-2.5 text-body leading-5 transition-colors";
  return (
    <div className="flex flex-col gap-5" data-testid="bot-inspector-profile">
      <div className="flex items-center gap-3">
        <BotAvatar avatar={bot.avatar} size={52} />
        <span className="min-w-0 flex-1">
          <span className="text-title block truncate leading-6 font-semibold">{bot.name}</span>
          {template !== null && (
            <span className="text-muted-foreground text-label block leading-4">
              {i18n._(msg({ message: `From the ${i18n._(template.name)} template` }))}
            </span>
          )}
        </span>
        <Button
          type="button"
          size="small"
          variant="secondary"
          onClick={onEdit}
          data-testid="bot-edit"
        >
          {t`Edit`}
        </Button>
      </div>
      <section className="flex flex-col gap-1">
        <SectionLabel>{t`Instructions`}</SectionLabel>
        <p className="text-body leading-5 break-words whitespace-pre-wrap">
          {bot.instructions === "" ? "—" : bot.instructions}
        </p>
      </section>
      <section className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <SectionLabel>{t`Notifications`}</SectionLabel>
          <Switch
            checked={!bot.notificationsMuted}
            aria-label={t`Notifications`}
            data-testid="bot-notifications-switch"
            onCheckedChange={setNotifications}
          />
        </div>
        <span className="text-muted-foreground text-label leading-4">
          {t`When off, results still land in the conversation, just without alerts.`}
        </span>
      </section>
      <section className="flex flex-col gap-1" data-testid="bot-connections">
        <SectionLabel>{t`Connections`}</SectionLabel>
        {(connections.data ?? []).map((connection, _index, all) => (
          <div key={connection.connectionId} className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3">
              <span className="text-body leading-5">{connectionLabel(connection, all)}</span>
              <GrantControl
                session={session}
                connectionId={connection.connectionId}
                botId={bot.botId}
                level={connection.grants.find((grant) => grant.botId === bot.botId)?.level ?? "off"}
                writable={connection.writable}
                connectorId={connection.connectorId}
                writeAuthorized={connection.writeAuthorized}
                label={i18n._(
                  msg({
                    message: `${ph({ bot: bot.name })} access to ${ph({ connection: connectionLabel(connection, all) })}`,
                  }),
                )}
              />
            </div>
            {connection.needsNoTrainingModel &&
              (connection.grants.find((grant) => grant.botId === bot.botId)?.level ?? "off") !==
                "off" && (
                <NoTrainingModelHint testId={`no-training-hint-${connection.connectionId}`} />
              )}
          </div>
        ))}
        <Link
          to="/$locale/bot/connections"
          params={{ locale }}
          className="text-muted-foreground hover:text-foreground text-label w-fit leading-4 underline"
          data-testid="bot-manage-connections"
        >
          {t`Manage connectors`}
        </Link>
      </section>
      <section className="flex flex-col gap-1">
        <SectionLabel>{t`Shares with all your bots`}</SectionLabel>
        <div className="border-border divide-border rounded-container flex flex-col divide-y overflow-hidden border">
          <Link
            to="/$locale/bot/settings"
            params={{ locale }}
            {...(access?.mode === "byok" ? { hash: "models" } : {})}
            className={sharedLinkClass}
          >
            {/* 托管只说用量比例，自带 key 才出 provider（ADR-0239 §3，稿 web-bot-chat · access） */}
            <span className="flex-1">{access?.mode === "byok" ? t`Your API key` : t`Usage`}</span>
            <span className="text-muted-foreground text-label">
              {access === undefined
                ? ""
                : access.mode === "byok"
                  ? chatCredential !== null
                    ? credentialLabel(chatCredential)
                    : ""
                  : i18n._(msg({ message: `${ph({ usedPercent })}% used today` }))}
            </span>
            <ChevronRight className="text-muted-foreground size-4" aria-hidden="true" />
          </Link>
          <Link
            to="/$locale/bot/settings"
            params={{ locale }}
            hash="profile"
            className={sharedLinkClass}
          >
            <span className="flex-1">{t`Profile`}</span>
            <span
              className="text-muted-foreground text-label"
              data-testid="bot-inspector-profile-used"
            >
              {profileUsed === undefined
                ? ""
                : i18n._(msg({ message: `${ph({ profileUsed })}% used` }))}
            </span>
            <ChevronRight className="text-muted-foreground size-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
      <Button
        type="button"
        variant="ghost"
        className="text-destructive hover:text-destructive w-fit"
        onClick={() => setDeleting(true)}
        data-testid="bot-delete"
      >
        {t`Delete bot`}
      </Button>
      <DeleteBotDialog
        open={deleting}
        onOpenChange={setDeleting}
        session={session}
        bot={bot}
        onDeleted={onDeleted}
      />
    </div>
  );
}

function RoutinesPanel({
  session,
  botId,
  onNew,
  onEdit,
}: {
  session: BotOwnerSession;
  botId: string;
  onNew: () => void;
  onEdit: (routine: RoutineView) => void;
}) {
  const { t } = useLingui();
  const routines = useBotRoutines(session, botId, DEMAND);
  return (
    <div className="flex flex-col gap-3" data-testid="bot-inspector-routines">
      {routines.isError && (
        <p role="alert" className="text-destructive text-label leading-4">
          {t`Couldn’t load routines. Check your connection and try again.`}
        </p>
      )}
      {routines.data?.map((routine) => (
        <RoutineRow
          key={routine.routineId}
          session={session}
          routine={routine}
          onEdit={() => onEdit(routine)}
        />
      ))}
      <Button
        type="button"
        variant="outline"
        size="small"
        leftIcon={<Plus />}
        className="w-fit"
        onClick={onNew}
        data-testid="bot-routine-new"
      >
        {t`New routine`}
      </Button>
      <span className="text-muted-foreground text-label leading-4">
        {t`Routines run on Sigla’s servers on schedule, even when the app is closed. Results land in this bot’s conversation.`}
      </span>
    </div>
  );
}

function RoutineRow({
  session,
  routine,
  onEdit,
}: {
  session: BotOwnerSession;
  routine: RoutineView;
  onEdit: () => void;
}) {
  const { t, i18n } = useLingui();
  const update = useUpdateRoutine(session, routine.botId, routine.routineId);
  const whenLine = useRoutineWhenLine();
  const lastLine = useRoutineLastLine();
  // 绑定的电脑还在不在（SIGLA-2259）：只读、已缓存的执行端列表，不额外请求。
  const desktopNodes = useBotDesktopNodes(session, DEMAND).data?.nodes ?? [];
  const [now] = useState(Date.now);
  const last = lastLine(routine, now);
  const bound =
    routine.desktopNodeId === null
      ? undefined
      : desktopNodes.find((node) => node.nodeId === routine.desktopNodeId);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="bg-fill-2 rounded-container flex items-center gap-3 px-3 py-2.5">
        <Button
          type="button"
          variant="ghost"
          onClick={onEdit}
          className="h-auto min-w-0 flex-1 flex-col items-start gap-0 p-0 text-left font-normal hover:bg-transparent"
          data-testid={`bot-routine-${routine.routineId}`}
        >
          <span className="text-body block truncate leading-5 font-medium">{routine.name}</span>
          <span className="text-muted-foreground text-label block truncate leading-4">
            {whenLine(routine)}
          </span>
          {last !== null && (
            <span className="text-muted-foreground text-label block truncate leading-4">
              {last}
            </span>
          )}
          {bound !== undefined && (
            <span
              className="text-muted-foreground text-label flex items-center gap-1 leading-4"
              data-testid="bot-routine-uses-computer"
            >
              <Laptop className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
              {i18n._(msg({ message: `Uses ${ph({ name: bound.name })}`, comment: "Routine row" }))}
            </span>
          )}
        </Button>
        <Switch
          checked={routine.enabled}
          disabled={update.isPending}
          aria-label={routine.name}
          onCheckedChange={(enabled) =>
            update.mutate(
              { enabled },
              { onError: () => toast.error(t`Couldn’t update this routine. Please try again.`) },
            )
          }
        />
      </div>
      <RoutineDesktopNodeNotice desktopNodeId={routine.desktopNodeId} nodes={desktopNodes} />
    </div>
  );
}

function RunsPanel({
  session,
  botId,
  botName,
}: {
  session: BotOwnerSession;
  botId: string;
  botName: string;
}) {
  const { t, i18n } = useLingui();
  const runs = useBotRuns(session, botId, DEMAND);
  const routines = useBotRoutines(session, botId, DEMAND);
  const sourceLabel = useRunSourceLabel();
  const statusLabel = useRunStatusLabel();
  const data = runs.data ?? [];
  const [now] = useState(Date.now);
  const today = runsToday(data, now);
  const cost = formatRunCost(today.cost === null ? null : today.cost.toFixed());
  const todayTokens = withThousands(String(today.tokens));
  const nameOf = (run: RunView): string =>
    run.routineId === null
      ? sourceLabel(run.source)
      : (routines.data?.find((routine) => routine.routineId === run.routineId)?.name ??
        sourceLabel(run.source));
  return (
    <div className="flex flex-col gap-4" data-testid="bot-inspector-runs">
      <div className="bg-fill-2 rounded-container flex flex-col gap-1 px-3 py-2.5">
        <div className="text-body flex items-baseline justify-between leading-5">
          <span className="text-muted-foreground">
            {t({ message: "Today", context: "bot-usage-day" })}
          </span>
          <span className="font-mono">
            <Trans>{todayTokens} tokens</Trans>
          </span>
        </div>
        <div className="text-body flex items-baseline justify-between leading-5">
          <span className="text-muted-foreground">{t`Est. cost`}</span>
          <span className="font-mono">{cost ?? "—"}</span>
        </div>
      </div>
      {runs.isError && (
        <p role="alert" className="text-destructive text-label leading-4">
          {t`Couldn’t load runs. Check your connection and try again.`}
        </p>
      )}
      <ol className="flex flex-col gap-3">
        {data.map((run) => (
          <li key={run.runId} className="flex items-start gap-2.5">
            <span
              aria-hidden="true"
              className={cn(
                "mt-1.5 size-1.5 shrink-0 rounded-full",
                run.status === "failed"
                  ? "bg-short"
                  : run.status === "running"
                    ? "bg-warning"
                    : "bg-long",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className="text-body flex items-baseline justify-between gap-2 leading-5">
                <span className="min-w-0 truncate font-medium">{nameOf(run)}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="text-muted-foreground text-label">
                    {formatClockTime(Date.parse(run.startedAt), i18n.locale)}
                  </span>
                  <Button
                    type="button"
                    size="small"
                    iconOnly
                    variant="ghost"
                    data-testid={`bot-run-share-${run.runId}`}
                    aria-label={t`Share run`}
                    onClick={() => {
                      shareDmCard(
                        botRunDmCardOf({
                          botId,
                          botName,
                          runId: run.runId,
                          title: nameOf(run),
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
                    <Share2 aria-hidden="true" />
                  </Button>
                </span>
              </span>
              <span className="text-muted-foreground text-label block leading-4">
                {statusLabel(run.status)}
              </span>
              <RunMeta run={run} />
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RunMeta({ run }: { run: RunView }) {
  const tokens = withThousands(String(run.inputTokens + run.outputTokens));
  const cost = formatRunCost(run.costEstimateUsd);
  const planAllowance = formatRunCost(run.planAllowanceUsd);
  return (
    <span className="text-muted-foreground text-label block leading-4">
      {planAllowance !== null ? (
        <Trans>
          {tokens} tokens · {planAllowance} of plan
        </Trans>
      ) : cost === null ? (
        <Trans>{tokens} tokens</Trans>
      ) : (
        <Trans>
          {tokens} tokens · {cost}
        </Trans>
      )}
    </span>
  );
}
