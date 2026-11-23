// 一个 bot 的对话屏（SIGLA-1673）——overlay `/bot-chat?bot=`，从 Bot 列表 / 推送深链 / 新建后进入。屏型 `chat`：
// 原生导航栏（SIGLA-1697）：系统返回键 + 头像名字胶囊（titleView → 资料页），线程本体见 `BotThread`。Routines 只从资料页进（SIGLA-1681）。
// 凭证失效横幅归 Bot 列表首屏；对话里模型失效由线程的拒绝提示接（带「Model settings」入口）。
import { useState } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useBots, type BotView, type ChatAttachment } from "@sigla/bot";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { ScreenDemandBoundary } from "../../../platform/navigation/ScreenDemandBoundary";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { ScreenErrorBoundary } from "../../../platform/navigation/ScreenErrorBoundary";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { Header, Screen, StatePanel, useHeaderOverlap } from "../../../ui";
import { BotAvatar } from "../BotAvatar";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { BotChatTitle } from "./BotChatTitle";
import { BotThread } from "./BotThread";

type TraderAttachment = Extract<ChatAttachment, { readonly kind: "trader" }>;
interface Handoff {
  readonly draft: string;
  readonly send: boolean;
  readonly trader: TraderAttachment | null;
}

/** 路由参数是外部输入：形状不对就当没带（不带半截附件，服务端也会拒多余 / 非法键）。地址必须有；userId 只用于展示，坏了就丢掉。 */
function traderAttachmentOf(
  userId: string | undefined,
  address: string | undefined,
): TraderAttachment | null {
  if (address === undefined || !/^0x[a-fA-F0-9]{40}$/.test(address)) return null;
  return {
    kind: "trader",
    address: address.toLowerCase(),
    ...(userId !== undefined && /^[a-zA-Z0-9_-]{1,64}$/.test(userId) ? { userId } : {}),
  };
}

interface Schedule {
  readonly draft: string;
  readonly p: string;
}

/** 路由参数是外部输入：`p` 是一次性预填序号（ADR-0307 §9.5，SIGLA-2496；ADR-0370 §6 后只带 `draft` 文案），形状不对当没带。 */
function prefillNonceOf(p: string | undefined): string | null {
  return p !== undefined && /^[0-9a-z-]{1,40}$/.test(p) ? p : null;
}

/** skill 详情 / 自写回执带来的 task 草稿（只预填 task，不带 skill 引用）。 */
function schedulePrefillOf(params: { draft?: string; p?: string }): Schedule | null {
  const nonce = prefillNonceOf(params.p);
  if (nonce === null || params.draft === undefined || params.draft === "") return null;
  return { draft: params.draft, p: nonce };
}

export function BotChatScreen() {
  return (
    <ScreenErrorBoundary scope="bot">
      <ScreenDemandBoundary>
        <BotChatScreenBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function BotChatScreenBody() {
  const router = useRouter();
  // `draft` + `send=1`：访客首页发送 → 登录后补发（SIGLA-1953），线程自动发出那条草稿一次。参数随这一次 push 存在、
  // 屏关掉即没，重进本屏不带它；首帧冻结一次，之后参数怎么变都不再读（`initialDraft` 也只在挂载时读）。
  // `traderUserId` + `traderAddress`：交易员页「问 Bot」（SIGLA-2088 / SIGLA-2108）——首条消息带对方地址卡，草稿预填不自动发；
  // `traderUserId` 只有 Sigla 用户才有，匿名地址只带 `traderAddress`。
  const params = useLocalSearchParams<{
    bot?: string;
    draft?: string;
    send?: string;
    traderUserId?: string;
    traderAddress?: string;
    // 「先做一次 → 存成 skill → 再自动化」（SIGLA-2496，ADR-0307 §9.5；ADR-0370 §6 后只带 task 文案）：回执「Run it on a schedule」把草稿预填进本线程；`p` 是一次性序号
    p?: string;
  }>();
  const botId = params.bot ?? "";
  const [handoff] = useState(() => {
    const trader = traderAttachmentOf(params.traderUserId, params.traderAddress);
    if ((params.draft === undefined || params.draft === "") && trader === null) return null;
    return { draft: params.draft ?? "", send: params.send === "1", trader };
  });
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const bots = useBots(session, demand);
  const bot = bots.data?.find((item) => item.botId === botId);
  // 透明原生头盖住列表顶部的那一截（不透明头为 0）
  const insetTop = useHeaderOverlap();

  return (
    <Screen surface="chat" underHeader testID="bot-chat-screen">
      {/* 名字还没拿到（加载中 / 已删）只留系统返回键 */}
      <Header
        title={bot?.name}
        border={false}
        titleView={
          bot === undefined ? undefined : (
            <BotChatTitle
              name={bot.name}
              avatar={<BotAvatar avatar={bot.avatar} size={32} />}
              onPress={() => router.push({ pathname: "/bot-detail", params: { bot: botId } })}
            />
          )
        }
      />
      <ChatBody
        bot={bot}
        session={session}
        demand={demand}
        state={chatStateOf(bots.isError, bots.fetchStatus === "idle", bots.data, bot)}
        onRetry={() => void bots.refetch()}
        insetTop={insetTop}
        onOpenModelSettings={() => router.push("/bot-models")}
        handoff={handoff}
        schedule={schedulePrefillOf(params)}
      />
    </Screen>
  );
}

type ChatState = "loading" | "error" | "gone" | "ready";

/**
 * 找得到这个 bot 就直接进线程（[[首页快照]]也算，线程首帧要靠它，ADR-0240）。
 * 「已不存在」要有依据：快照可能比服务端旧（别的设备刚建的 bot），对账结束才能下结论。
 */
function chatStateOf(
  isError: boolean,
  settled: boolean,
  bots: readonly BotView[] | undefined,
  bot: BotView | undefined,
): ChatState {
  if (bot !== undefined) return "ready";
  if (isError) return "error";
  return bots === undefined || !settled ? "loading" : "gone";
}

function ChatBody({
  bot,
  session,
  demand,
  state,
  onRetry,
  insetTop,
  onOpenModelSettings,
  handoff,
  schedule,
}: {
  bot: BotView | undefined;
  session: UserSessionMetadata | null | undefined;
  demand: MarketDataDemand;
  state: ChatState;
  onRetry: () => void;
  insetTop: number;
  onOpenModelSettings: () => void;
  handoff: Handoff | null;
  schedule: Schedule | null;
}) {
  const { t } = useLingui();
  // 会话在对话屏开着时没了（退出 / 被拒）：bot 列表读不了，别一直转圈
  if (session === null)
    return (
      <StatePanel
        testID="bot-chat-signed-out"
        fill
        message={t`Your sign-in has expired. Sign in again to continue.`}
      />
    );
  if (state === "error")
    return (
      <StatePanel
        testID="bot-chat-error"
        fill
        tone="short"
        message={t`Couldn’t load your bots. Check your connection and try again.`}
        onRetry={onRetry}
      />
    );
  if (state === "gone")
    return (
      <StatePanel
        testID="bot-chat-gone"
        fill
        tone="neutral"
        message={t`This bot no longer exists.`}
      />
    );
  // 对话屏只从「对话态」的 Bot 列表 / 深链进来，会话恒在；兜底只为类型收窄
  if (state === "loading" || bot === undefined || session === undefined)
    return <View testID="bot-chat-loading" className="flex-1" />;
  return (
    <BotThread
      // 换 bot 即换一条连接：按 botId 重挂，票据 / 线程状态不串；再次点「定期执行」（序号 `p` 变）也重挂、重新预填
      key={`${bot.botId}:${schedule?.p ?? ""}`}
      session={session}
      bot={bot}
      demand={demand}
      insetTop={insetTop}
      onOpenModelSettings={onOpenModelSettings}
      {...(schedule === null ? {} : { initialDraft: schedule.draft })}
      {...(handoff === null || schedule !== null
        ? {}
        : {
            initialDraft: handoff.draft,
            autoSendDraft: handoff.send,
            ...(handoff.trader === null ? {} : { initialAttachments: [handoff.trader] }),
          })}
    />
  );
}
