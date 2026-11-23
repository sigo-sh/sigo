// 一个 bot 的对话页（SIGLA-1815，稿 `web-bot-chat`）——`/{locale}/bot/{botId}`：线程 + 右侧检查栏（profile / routines / runs）。
// 入口判定与 mobile 同一份状态机（`useBotTab`）；M1 只读队友，页面上不出现任何交易类动作。
// 窄屏（抽屉导航）检查栏收成右侧 Sheet；宽屏与线程并排。
import { useEffect, useState } from "react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Bell, BellOff, PanelRight } from "lucide-react";

import { useBots, useSetBotMuted, type BotOwnerSession, type BotView } from "@sigla/bot";
import { requestMessageFocus } from "@sigla/bot/shell";
import { useBotRoutines, type ProposedRoutine, type RoutineView } from "@sigla/routines";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@sigla/uikit/ui/sheet";
import { toast } from "@sigla/uikit/ui/sonner";

import { ConversationTemplate } from "@/layout/templates/ConversationTemplate";
import { VIEWPORT_FILL } from "@/layout/templates/templateProps";
import { BotFormDialog } from "@/pages/bot/BotFormDialog";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { BotAvatar } from "@/platform/bot/BotAvatar";
import { BotAccessDevDiagnosis } from "@/platform/bot/dev/BotAccessDevDiagnosis";
import { BotThread } from "@/platform/bot/thread/BotThread";
import { useRelativeWhen } from "@/platform/bot/thread/chatCopy";
import { TraderChip, type TraderAttachment } from "@/platform/bot/thread/TraderChip";
import { useBotTab } from "@/platform/bot/useBotTab";

import { BotInspector, type InspectorTab } from "./BotInspector";
import { RoutineDialog } from "./routines/RoutineDialog";
import { useWideViewport } from "./useWideViewport";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function StatePanel({
  testId,
  message,
  children,
}: {
  testId: string;
  message: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      className={cn(
        VIEWPORT_FILL,
        "flex flex-col items-center justify-center gap-3 p-6 text-center",
      )}
    >
      <p className="text-muted-foreground text-body max-w-sm leading-5">{message}</p>
      {children}
    </div>
  );
}

function BackToBots() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="outline" size="small">
      <Link to="/$locale/bot" params={{ locale }}>
        {t`Back to Bot`}
      </Link>
    </Button>
  );
}

export function BotChatPage() {
  const { t } = useLingui();
  const openLogin = useOpenLoginDialog();
  const tab = useBotTab(DEMAND);
  const { state } = tab;

  let body: React.ReactNode;
  switch (state.kind) {
    case "loading":
      // 本机读取阶段很短，留白不转圈（ADR-0240）
      body = <div className={VIEWPORT_FILL} data-testid="bot-chat-loading" />;
      break;
    case "guest":
    case "signIn":
    case "unavailable":
      // web 只有扫码配对一条登录路径：没有有效会话统一落「登录」
      body = (
        <StatePanel testId="bot-chat-signed-out" message={t`Log in to chat with your bots.`}>
          <Button type="button" size="small" variant="primary" onClick={() => openLogin()}>
            {t`Log in`}
          </Button>
        </StatePanel>
      );
      break;
    case "accessError":
      body = (
        <StatePanel
          testId="bot-chat-access-error"
          message={t`Couldn’t reach Bot. Check your connection and try again.`}
        >
          <Button type="button" size="small" variant="outline" onClick={tab.retry}>
            {t`Retry`}
          </Button>
          <BotAccessDevDiagnosis failure={tab.accessFailure} />
        </StatePanel>
      );
      break;
    case "paused":
      body = (
        <StatePanel
          testId="bot-chat-paused"
          message={t`Bot is down for maintenance. It will be back shortly.`}
        >
          <Button type="button" size="small" variant="outline" onClick={tab.retry}>
            {t`Retry`}
          </Button>
        </StatePanel>
      );
      break;
    case "chat":
      body = tab.session === null ? null : <ChatBody session={tab.session} />;
      break;
  }

  return (
    // 只挂 testid、不参与布局：视口定高归 ConversationTemplate（chat 态）与 StatePanel（其余态）各自的根，
    // 这里不再叠一层 h（SIGLA-1860）
    <div data-testid="bot-chat-page" className="contents">
      {body}
    </div>
  );
}

function ChatBody({ session }: { session: BotOwnerSession }) {
  const { t } = useLingui();
  const { botId } = useParams({ from: "/$locale/bot_/$botId" });
  const bots = useBots(session, DEMAND);
  const bot = bots.data?.find((item) => item.botId === botId);
  // 同页再次带来预填（自写回执「Run it on a schedule」，SIGLA-2492）：按一次性序号重挂线程，草稿与 chip 只在挂载时读
  const { p: prefill }: { p?: unknown } = useSearch({ strict: false });
  const [prefillKey, setPrefillKey] = useState(typeof prefill === "string" ? prefill : "");
  if (typeof prefill === "string" && prefill !== prefillKey) setPrefillKey(prefill);

  // 找得到这个 bot 就直接进线程（[[首页快照]]也算，线程首帧要靠它，ADR-0240）。换 bot 即换一条连接：按 botId 重挂，票据 / 线程状态不串
  if (bot !== undefined)
    return <ChatLayout key={`${bot.botId}:${prefillKey}`} session={session} bot={bot} />;
  if (bots.isError)
    return (
      <StatePanel
        testId="bot-chat-error"
        message={t`Couldn’t load your bots. Check your connection and try again.`}
      >
        <Button type="button" size="small" variant="outline" onClick={() => void bots.refetch()}>
          {t`Retry`}
        </Button>
      </StatePanel>
    );
  // 「已不存在」要有依据：快照可能比服务端旧（别的设备刚建的 bot），对账结束才能下结论
  if (bots.data === undefined || bots.fetchStatus !== "idle")
    return <div className={VIEWPORT_FILL} data-testid="bot-chat-loading" />;
  return (
    <StatePanel testId="bot-chat-gone" message={t`This bot no longer exists.`}>
      <BackToBots />
    </StatePanel>
  );
}

type RoutineTarget =
  | { readonly kind: "closed" }
  | { readonly kind: "new" }
  | { readonly kind: "edit"; readonly routine: RoutineView }
  | { readonly kind: "draft"; readonly draft: ProposedRoutine; readonly approvalId: string };

function ChatLayout({ session, bot }: { session: BotOwnerSession; bot: BotView }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const search: {
    draft?: unknown;
    send?: unknown;
    traderUserId?: unknown;
    traderAddress?: unknown;
    m?: unknown;
  } = useSearch({ strict: false });
  const [initialDraft] = useState(() =>
    typeof search.draft === "string" ? search.draft : undefined,
  );
  // 任意交易员页「问 Bot」（SIGLA-2089 / SIGLA-2108）：地址卡随首条消息发出，用户可先移除；路由层已校验形状
  const [trader, setTrader] = useState<TraderAttachment | null>(() =>
    typeof search.traderAddress === "string"
      ? {
          kind: "trader",
          address: search.traderAddress,
          ...(typeof search.traderUserId === "string" ? { userId: search.traderUserId } : {}),
        }
      : null,
  );
  // 登录后补发（SIGLA-1952）：只认首次读到的那一份，摘掉地址栏后不再触发
  const [autoSend] = useState(() => initialDraft !== undefined && search.send === true);
  // 草稿只预填一次：读到后把 `?draft=` 从地址栏摘掉，刷新 / 回退不会再次预填
  useEffect(() => {
    if (initialDraft !== undefined) void navigate({ to: ".", search: {}, replace: true });
  }, [initialDraft, navigate]);
  // 定位到某条消息（Telegram 回复的「Open in Sigla」universal link，SIGLA-2469）：交给线程的消息定位，读到即从地址栏摘掉
  const [initialFocus] = useState(() => (typeof search.m === "string" ? search.m : undefined));
  useEffect(() => {
    if (initialFocus === undefined) return;
    requestMessageFocus({ botId: bot.botId, messageId: initialFocus });
    void navigate({ to: ".", search: {}, replace: true });
  }, [initialFocus, bot.botId, navigate]);
  const wide = useWideViewport();
  const [inspectorOpen, setInspectorOpen] = useState(wide);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("profile");
  const [editing, setEditing] = useState(false);
  // 目标与开合分开存：关闭动画期间 Dialog 还挂着，target 不能立刻清掉（否则标题 / 删除钮在动画里闪成「新建」）
  const [routineTarget, setRoutineTargetState] = useState<RoutineTarget>({ kind: "closed" });
  const [routineOpen, setRoutineOpen] = useState(false);
  const setRoutineTarget = (target: RoutineTarget) => {
    setRoutineTargetState(target);
    setRoutineOpen(target.kind !== "closed");
  };
  const setMuted = useSetBotMuted(session);
  const routines = useBotRoutines(session, bot.botId, DEMAND);
  // 回执「Generate address」（ADR-0305 §10）：打开那条 Routine 的设置弹层（生成地址只在这里做）；列表里已没有 = 被删了
  const openRoutine = (routineId: string) => {
    const routine = routines.data?.find((candidate) => candidate.routineId === routineId);
    if (routine === undefined) {
      toast.error(t`This routine no longer exists.`);
      return;
    }
    setInspectorTab("routines");
    setRoutineTarget({ kind: "edit", routine });
  };

  const toggleMute = () =>
    setMuted.mutate(
      { botId: bot.botId, muted: !bot.notificationsMuted },
      {
        onError: () =>
          toast.error(t`Couldn’t change notifications for this bot. Please try again.`),
      },
    );

  const inspector = (
    <BotInspector
      session={session}
      bot={bot}
      tab={inspectorTab}
      onTabChange={setInspectorTab}
      onEditBot={() => setEditing(true)}
      onNewRoutine={() => setRoutineTarget({ kind: "new" })}
      onEditRoutine={(routine) => setRoutineTarget({ kind: "edit", routine })}
      // 删掉的 bot 连同对话一起没了：回 Bot 首页
      onDeleted={() => void navigate({ to: "/$locale/bot", params: { locale } })}
    />
  );

  return (
    <>
      <ConversationTemplate
        title={<span data-testid="bot-chat-title">{bot.name}</span>}
        leading={<BotAvatar avatar={bot.avatar} size={26} />}
        subtitle={<RoutineSummaryLine session={session} botId={bot.botId} />}
        actions={
          <>
            <Button
              type="button"
              variant="ghost"
              size="regular"
              iconOnly
              aria-label={bot.notificationsMuted ? t`Unmute notifications` : t`Mute notifications`}
              title={bot.notificationsMuted ? t`Unmute notifications` : t`Mute notifications`}
              data-testid="bot-mute-toggle"
              onClick={toggleMute}
            >
              {bot.notificationsMuted ? <BellOff /> : <Bell />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="regular"
              iconOnly
              aria-label={t`Toggle details`}
              title={t`Details`}
              aria-pressed={inspectorOpen}
              data-testid="bot-inspector-toggle"
              onClick={() => setInspectorOpen((open) => !open)}
            >
              <PanelRight />
            </Button>
          </>
        }
        aside={
          wide &&
          inspectorOpen && (
            <aside
              aria-label={t`Bot details`}
              className="border-border flex w-[340px] shrink-0 flex-col border-l"
            >
              {inspector}
            </aside>
          )
        }
      >
        <BotThread
          session={session}
          bot={bot}
          {...(initialDraft === undefined ? {} : { initialDraft })}
          autoSendDraft={autoSend}
          {...(trader === null
            ? {}
            : {
                attachments: [trader],
                chips: <TraderChip attachment={trader} onRemove={() => setTrader(null)} />,
                onSent: () => setTrader(null),
              })}
          onEditRoutine={(draft, approvalId) =>
            setRoutineTarget({ kind: "draft", draft, approvalId })
          }
          onOpenRoutine={openRoutine}
        />
      </ConversationTemplate>
      {!wide && (
        <Sheet open={inspectorOpen} onOpenChange={setInspectorOpen}>
          <SheetContent side="right" className="w-[340px] max-w-[90vw] gap-0 p-0 pt-10">
            <SheetTitle className="sr-only">{t`Bot details`}</SheetTitle>
            <SheetDescription className="sr-only">{bot.name}</SheetDescription>
            {inspector}
          </SheetContent>
        </Sheet>
      )}
      <BotFormDialog
        session={session}
        open={editing}
        onOpenChange={setEditing}
        bot={bot}
        onSaved={() => undefined}
      />
      <RoutineDialog
        session={session}
        botId={bot.botId}
        open={routineOpen}
        onOpenChange={setRoutineOpen}
        {...(routineTarget.kind === "edit" ? { routine: routineTarget.routine } : {})}
        {...(routineTarget.kind === "draft"
          ? { draft: routineTarget.draft, draftApprovalId: routineTarget.approvalId }
          : {})}
        onSaved={() => setInspectorTab("routines")}
      />
    </>
  );
}

/** 头部副标题：「1 routine on · next run tomorrow 08:00」；没有开着的 Routine 就只说没有。 */
function RoutineSummaryLine({ session, botId }: { session: BotOwnerSession; botId: string }) {
  const { t } = useLingui();
  const routines = useBotRoutines(session, botId, DEMAND);
  const relativeWhen = useRelativeWhen();
  // 副标题的相对时间按挂载时刻算（够用：下一次触发以天 / 小时计）
  const [now] = useState(Date.now);
  // 加载中先占住副标题这一行（不换行空格）：数据到了才长出来会把标题区撑高、整头部跳一下。
  if (routines.data === undefined) return "\u00a0";
  const enabled = routines.data.filter((routine) => routine.enabled);
  // 开着但不生效的不算进下次时刻（SIGLA-1671），避免误导
  const nextFire = enabled
    .filter((routine) => routine.blocker === null)
    .map((routine) => (routine.nextFireAt === null ? null : Date.parse(routine.nextFireAt)))
    .filter((time): time is number => time !== null && Number.isFinite(time))
    .sort((a, b) => a - b)[0];
  const count = enabled.length;
  const head =
    count === 0
      ? t`No routines on`
      : plural(count, { one: "# routine on", other: "# routines on" });
  const next = nextFire === undefined ? null : relativeWhen(nextFire, now);
  if (next === null) {
    const allPaused = count > 0 && enabled.every((routine) => routine.blocker !== null);
    return allPaused ? <Trans>{head} · paused</Trans> : head;
  }
  return (
    <Trans>
      {head} · next run {next.day} {next.time}
    </Trans>
  );
}
