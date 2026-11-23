// Bot tab（SIGLA-1654，SIGLA-1623 裁决）—— 底栏第 1 格、App 冷启与登录后的默认落点（不按登录态分叉）。
// 屏内按 `botTabState` 的优先级渲染：① 未登录 → 访客首页（输入框 + 模板示例，发送时懒登录，SIGLA-1953）
// ⑤ 正常 → bot 列表，点进 `/bot-chat` 对话（SIGLA-1673；③ 白名单「未开通」已删，SIGLA-1666；④「连接你的模型」门随托管模型删除，
// 没有自带 key 也直接对话，ADR-0239 §9 / SIGLA-1946）；
// ② 之后是「使用当前钱包继续」（一次 SIWE 同时开通资料与 bot）。
// 冷启动不转圈（ADR-0240）：本机读取阶段留白，随后直接是列表（有快照）或行骨架（没快照），`/me` 与列表都在后台对账。
//
// 深链 `sigla://bot?u=&bot=&m=[&to=delegation]`：tab 常驻不卸载，按 search params 变化处理、处理完清参数（`botDeepLink`）。
import { useEffect, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { activeSavedAccount } from "@sigla/account/shell";
import {
  useBotAccessResult,
  useBots,
  useResumePendingBotIntent,
  useRetryBotAccess,
  type BotDeepLinkParams,
  type BotTabInputs,
  type BotTabState,
  type BotView,
} from "@sigla/bot";
import { planBotDeepLink, requestMessageFocus, resolveBotTabState } from "@sigla/bot/shell";
import { TEMPLATE_INSTANTIATION_CLIENT } from "@sigla/routines/shell";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useInboxMuteClock,
  type DmMuteDuration,
  type GroupInboxEntryView,
  type InboxEntryView,
} from "@sigla/social";
import { isInboxEntryMuted, isInboxPinLimitError } from "@sigla/social/shell";
import { DELEGATION_DEEP_LINK_TARGET } from "@sigla/trade-execution/shell";

import { accountSwitcher, useAccountSwitchState } from "../../platform/auth/accountSwitch";
import { useAuthGateBranch } from "../../platform/auth/AuthGate";
import { useSavedAccounts } from "../../platform/auth/useActiveSavedAccount";
import { useChatsBadgeSync } from "../../platform/conversation/useChatsBadgeSync";
import { notify } from "../../platform/feedback/feedback";
import { revealApp, revealAppAfterSettle } from "../../platform/launch-curtain/launchCurtain";
import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { stopAndRevoke } from "../../platform/notifications/registerNotifications";
import { useNotificationInstallation } from "../../platform/notifications/useNotificationSettings";
import { useUserSession, type SignedOutNotice } from "../../platform/user-session/useUserSession";
import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";
import { Screen, Sheet, useSheet, useSheetWith } from "../../ui";
import { DmMuteSheet } from "../messages/DmMuteSheet";
import { NewMessageSheet, type NewMessageStep } from "../messages/NewMessageSheet";
import { useAccountDisplayName } from "../settings/account/useAccountDisplayName";
import { BotGuestHome } from "./BotGuestHome";
import {
  BotAccessErrorView,
  BotListSkeleton,
  BotListView,
  BotLoadingView,
  BotPausedView,
  BotSignInView,
  BotTabScroll,
  BotUnavailableView,
} from "./BotTabViews";
import { BotTopBar } from "./BotTopBar";
import { BotFormSheetHost } from "./chat/editor/BotFormSheetHost";
import { useBotFormSheet } from "./chat/editor/useBotFormSheet";
import { MOBILE_PENDING_BOT_INTENT_TTL_MS } from "./pendingBotIntentTtl";
import { useTemplateCopy } from "./useTemplateCopy";

export function BotScreen() {
  return (
    <ScreenErrorBoundary scope="bot">
      <ScreenDemandBoundary>
        <BotScreenBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function identityOf(branch: ReturnType<typeof useAuthGateBranch>): BotTabInputs["identity"] {
  if (branch.kind === "pending") return "pending";
  return branch.kind === "guest" ? "guest" : "account";
}

function BotScreenBody() {
  const { t } = useLingui();
  const router = useRouter();
  const branch = useAuthGateBranch();
  const savedAccounts = useSavedAccounts();
  const account = activeSavedAccount(savedAccounts);
  const signable = branch.kind === "authed" && account !== undefined;
  const userSession = useUserSession(signable ? account : undefined);
  const demand = useScreenDemand();
  const { access, localReady } = useBotAccessResult(userSession.session, demand);
  const retryAccess = useRetryBotAccess();

  const state = resolveBotTabState({
    identity: identityOf(branch),
    nativeLoginAvailability: userSession.nativeLoginAvailability,
    session: userSession.session,
    sessionFailed: userSession.sessionFailed,
    access,
    localReady,
  });
  const chatReady = state.kind === "chat";
  const chatSession = chatReady ? (userSession.session ?? null) : null;
  const openBot = (botId: string) => router.push({ pathname: "/bot-chat", params: { bot: botId } });
  const openDm = (peerId: string) =>
    router.push({ pathname: "/messages/[userId]", params: { userId: peerId } });
  const openGroup = (groupId: string) =>
    router.push({ pathname: "/groups/[groupId]", params: { groupId } });
  const openGroupDirectory = () => router.push("/groups");

  // 会话管理（SIGLA-2140）：置顶 / 静音 / 清空都在收件箱 DO 判定；两只 sheet 由本屏持有（ADR-0233）。
  const dmInbox = useDmInbox(chatSession, demand);
  // 静音按到期判（到期即可再次静音，不是「取消静音」），SIGLA-2143
  const muteNow = useInboxMuteClock(dmInbox.entries);
  // Chats tab 角标 = App 图标角标（同一个数），列表就位即对账（SIGLA-2143）。
  useChatsBadgeSync(chatSession, demand);
  const newMessageSheet = useSheet<
    | { readonly kind: "dm"; readonly userId: string }
    | { readonly kind: "group"; readonly groupId: string }
  >();
  const muteSheet = useSheetWith<InboxEntryView, DmMuteDuration | null>();
  // 「+」菜单的 New message / New group 共用同一只 sheet（SIGLA-2355）：步骤在呈现前定，
  // 建群直接是建群表单态，不另开一块板。
  const [newMessageStep, setNewMessageStep] = useState<NewMessageStep>("people");
  const openNewMessageSheet = (step: NewMessageStep) => {
    if (chatSession === null) return;
    setNewMessageStep(step);
    void newMessageSheet.present().then((outcome) => {
      if (outcome.status !== "confirmed") return;
      if (outcome.value.kind === "dm") openDm(outcome.value.userId);
      else
        router.push({ pathname: "/groups/[groupId]", params: { groupId: outcome.value.groupId } });
    });
  };
  const openNewMessage = () => openNewMessageSheet("people");
  const openNewGroup = () => openNewMessageSheet("group");
  const reportInboxError = (error: unknown) => {
    if (isInboxPinLimitError(error))
      notify(t`You can pin up to 5 conversations. Unpin one first.`, "error");
    else notify(t`Couldn’t update this conversation. Please try again.`, "error");
  };
  const pinDm = (entry: InboxEntryView) => {
    void dmInbox.pin(entry.conversationId, entry.pinnedAt === null).catch(reportInboxError);
  };
  const pinGroup = (entry: GroupInboxEntryView) => {
    void dmInbox.pinGroup(entry.groupId, entry.pinnedAt === null).catch(reportInboxError);
  };
  const deleteDm = (entry: InboxEntryView) => {
    void dmInbox.clearHistory(entry.conversationId).catch(reportInboxError);
  };
  const muteDm = (entry: InboxEntryView) => {
    if (isInboxEntryMuted(entry, muteNow)) {
      void dmInbox.mute(entry.conversationId, null).catch(reportInboxError);
      return;
    }
    void muteSheet.present(entry).then((outcome) => {
      if (outcome.status !== "confirmed") return;
      void dmInbox.mute(entry.conversationId, outcome.value).catch(reportInboxError);
    });
  };
  const recentPeerIds = [
    ...new Set(dmInbox.primary.flatMap((entry) => (entry.peerId === null ? [] : [entry.peerId]))),
  ];

  // 深链参数是路由这个外部系统的状态：切账户 / 撤订 / 选中 bot + 待定位消息写进各自的 store，再把参数从 URL 上清掉
  //（回到本 tab 不重复处理）。`u` → 本机账户的映射来自推送订阅记录（SIGLA-1663）。
  const params = useLocalSearchParams<{ u?: string; bot?: string; m?: string; to?: string }>();
  const deepLink: BotDeepLinkParams = { u: params.u, bot: params.bot, m: params.m, to: params.to };
  const installation = useNotificationInstallation();
  const switching = useAccountSwitchState().phase === "switching";
  const plan = planBotDeepLink(deepLink, state, {
    activeAddress: account?.address.toLowerCase(),
    localAddresses: new Set(savedAccounts.accounts.map((item) => item.address.toLowerCase())),
    subscriptions: installation.loaded ? installation.subscriptions : undefined,
    switching,
  });
  const displayName = useAccountDisplayName();
  const switchTarget =
    plan.kind === "switch"
      ? savedAccounts.accounts.find((item) => item.address.toLowerCase() === plan.address)
      : undefined;
  const switchAddress = switchTarget?.address ?? null;
  const switchName = switchTarget === undefined ? null : displayName(switchTarget);
  const revokeUser = plan.kind === "revoke" ? plan.userId : null;
  const selectBot = plan.kind === "consume" ? plan.selectBot : null;
  const focusMessage = plan.kind === "consume" ? (plan.focus?.messageId ?? null) : null;
  const openDelegation = plan.kind === "consume" && plan.openPage === DELEGATION_DEEP_LINK_TARGET;
  useEffect(() => {
    const clear = () =>
      router.setParams({ u: undefined, bot: undefined, m: undefined, to: undefined });
    if (plan.kind === "switch") {
      // 在途写动作 / 本机 Chase 时不自动切（推送点开不弹确认框，静默停 Chase 又是破坏性的）：说明一句、留在当前账户。
      if (switchAddress === null || accountSwitcher.gate().kind !== "open") {
        notify(t`Finish what’s in progress on this account, then open the alert again.`, "info");
        clear();
        return;
      }
      const name = switchName ?? "";
      accountSwitcher.switchTo(switchAddress, { stopChaseSessions: false }).then(
        () => notify(t({ message: `Switched to ${name}` }), "info"),
        () => {
          notify(t`Couldn’t switch accounts. Please try again.`, "error");
          clear();
        },
      );
      return;
    }
    if (revokeUser !== null) {
      // 目标账户已不在本机：用本机留着的管理凭据撤掉它的订阅（失败的留在撤订队列，联网再撤），落 Bot 首页。
      void stopAndRevoke((item) => item.userId === revokeUser);
      clear();
      return;
    }
    if (plan.kind !== "consume") return;
    clear();
    // 委托授权将到期：进 Bot › Trading 续期（所有者级，不依赖对话态）；先垫一层 Bot 设置，返回落在它上面
    if (openDelegation) {
      router.push("/bot-settings");
      router.push("/bot-trading");
      return;
    }
    // 只在对话态进对话（其余态只清参数）
    if (selectBot === null || !chatReady) return;
    if (focusMessage !== null) requestMessageFocus({ botId: selectBot, messageId: focusMessage });
    router.push({ pathname: "/bot-chat", params: { bot: selectBot } });
  }, [
    plan.kind,
    switchAddress,
    switchName,
    revokeUser,
    selectBot,
    focusMessage,
    openDelegation,
    chatReady,
    router,
    t,
  ]);

  const openModelSettings = () => router.push("/bot-models");

  // 取消确认由门面安静吸收（不提示）；真实失败提示一次、停在原地（不自动重签）。
  const signIn = () => {
    userSession.signIn().catch(() => {
      notify(t`Couldn’t sign in. Please try again.`, "error");
    });
  };

  // 懒登录（SIGLA-1953）：访客点发送 / 启用模板 → 登录（新建钱包自带 SIWE 引导页；跳过则在本 tab 的签名开通态手点）→
  // 会话就绪、列表到手后取走意图补执行（进线程并自动发出草稿 / 实例化模板）。只在本 tab 在眼前时补：
  // 建钱包 → 签名 → 备份这几屏盖在上面时不抢着 push 对话屏。
  const bots = useBots(chatSession, demand);
  // 只认后台对账完的列表：快照里的 bot 可能已被删，不能拿它决定把草稿发给谁
  const resume = useResumePendingBotIntent({
    session: demand.display ? chatSession : null,
    bots: bots.fetchStatus === "idle" ? bots.data : undefined,
    ttlMs: MOBILE_PENDING_BOT_INTENT_TTL_MS,
    kinds: ["send", "ask", "template"],
    templateCopy: useTemplateCopy(),
    templateClient: TEMPLATE_INSTANTIATION_CLIENT,
    open: (botId, draft) =>
      router.push({
        pathname: "/bot-chat",
        params: {
          bot: botId,
          ...(draft === undefined ? {} : { draft: draft.text }),
          ...(draft?.send === true ? { send: "1" } : {}),
        },
      }),
    onFailed: () => notify(t`Couldn’t create the bot. Please try again.`, "error"),
  });

  // 新建 / 编辑表单 sheet 归本屏（ADR-0233）：建好进它的对话、去 Templates 都在原生关闭完成后执行；取消 / 被让位 / 会话变了不接任何后续。
  const formSheet = useBotFormSheet(chatSession);
  const openCreateBot = () => {
    if (chatSession === null) return;
    void formSheet.present({ session: chatSession }).then((outcome) => {
      if (outcome.status === "confirmed" && outcome.value.kind === "saved")
        openBot(outcome.value.botId);
    });
  };
  // 列表行编辑：存好 / 删掉都留在列表上（列表随写回执重拉）
  const openEditBot = (bot: BotView) => {
    if (chatSession !== null) void formSheet.present({ session: chatSession, bot });
  };

  // 启动幕布（ADR-0240）：有列表就等它画好（`onFirstDraw`）；其余态（门态、骨架、空态）一确定就收
  const awaitingListDraw =
    state.kind === "chat" && (bots.data?.length ?? 0) > 0 && !resume.resuming;
  const settled = state.kind !== "loading" && !awaitingListDraw;
  useEffect(() => {
    if (settled) revealApp();
  }, [settled]);

  const body = (
    <BotTabBody
      state={state}
      session={userSession.session}
      resuming={resume.resuming}
      chat={{
        demand,
        onOpenBot: openBot,
        onOpenDm: openDm,
        onOpenGroup: openGroup,
        onDiscoverGroups: openGroupDirectory,
        onFixCredential: openModelSettings,
        onCreateBot: openCreateBot,
        onEditBot: openEditBot,
        onFirstDraw: revealAppAfterSettle,
        onPin: pinDm,
        onPinGroup: pinGroup,
        onMute: muteDm,
        onDelete: deleteDm,
      }}
      address={account?.address}
      isSigningIn={userSession.isSigningIn}
      signedOutNotice={userSession.signedOutNotice}
      sessionFailed={userSession.sessionFailed}
      onSignIn={signIn}
      onRetry={() => {
        if (userSession.sessionFailed) void userSession.retrySession();
        else retryAccess();
      }}
    />
  );

  return (
    <Screen surface="plain" underHeader testID="bot-screen">
      <BotTopBar
        {...(state.kind === "loading" ? { pending: true } : {})}
        {...(state.kind === "chat" && account !== undefined
          ? {
              onNewBot: openCreateBot,
              onBrowseTemplates: () => router.push("/bot-templates"),
              onNewMessage: openNewMessage,
              onNewGroup: openNewGroup,
              onScan: () => router.push("/scan"),
            }
          : {})}
      />
      {/* 列表 / 表单态自带配了 inset 的滚动容器；其余各态包一层，透明玻璃头才不盖住内容（SIGLA-1698） */}
      {state.kind === "chat" ? body : <BotTabScroll>{body}</BotTabScroll>}
      <BotFormSheetHost sheet={formSheet} />
      <Sheet controller={newMessageSheet} testID="new-message-sheet">
        {chatSession !== null && (
          <NewMessageSheet
            selfId={chatSession.userId}
            recentPeerIds={recentPeerIds}
            step={newMessageStep}
            onStepChange={setNewMessageStep}
            onSelect={(userId) => newMessageSheet.confirm({ kind: "dm", userId })}
            onGroupCreated={(groupId) => newMessageSheet.confirm({ kind: "group", groupId })}
          />
        )}
      </Sheet>
      <Sheet controller={muteSheet.controller} testID="dm-mute-sheet">
        {muteSheet.subject !== null && (
          <DmMuteSheet
            muted={isInboxEntryMuted(muteSheet.subject, muteNow)}
            onSelect={(duration) => muteSheet.controller.confirm(duration)}
          />
        )}
      </Sheet>
    </Screen>
  );
}

interface ChatInputs {
  readonly demand: MarketDataDemand;
  readonly onOpenBot: (botId: string) => void;
  readonly onOpenDm: (peerId: string) => void;
  readonly onOpenGroup: (groupId: string) => void;
  readonly onDiscoverGroups: () => void;
  readonly onFixCredential: () => void;
  readonly onCreateBot: () => void;
  readonly onEditBot: (bot: BotView) => void;
  readonly onFirstDraw: () => void;
  readonly onPin: (entry: InboxEntryView) => void;
  readonly onPinGroup: (entry: GroupInboxEntryView) => void;
  readonly onMute: (entry: InboxEntryView) => void;
  readonly onDelete: (entry: InboxEntryView) => void;
}

function BotTabBody({
  state,
  session,
  resuming,
  chat,
  address,
  isSigningIn,
  signedOutNotice,
  sessionFailed,
  onSignIn,
  onRetry,
}: {
  state: BotTabState;
  session: UserSessionMetadata | null | undefined;
  /** 登录后正在补执行访客的发送 / 模板（SIGLA-1953）：列表先不画，免得空态闪一下再跳进对话。 */
  resuming: boolean;
  chat: ChatInputs;
  address: Address | undefined;
  isSigningIn: boolean;
  signedOutNotice: SignedOutNotice | null;
  sessionFailed: boolean;
  onSignIn: () => void;
  onRetry: () => void;
}) {
  switch (state.kind) {
    case "loading":
      return <BotLoadingView />;
    case "guest":
      return <BotGuestHome />;
    case "unavailable":
      return <BotUnavailableView reason={state.reason} />;
    case "signIn":
      // signIn 只在有可签账户时出现，address 恒在
      return address === undefined ? (
        <BotLoadingView />
      ) : (
        <BotSignInView
          address={address}
          isSigningIn={isSigningIn}
          notice={signedOutNotice}
          onSignIn={onSignIn}
        />
      );
    case "accessError":
      return <BotAccessErrorView sessionFailed={sessionFailed} onRetry={onRetry} />;
    case "paused":
      return <BotPausedView onRetry={onRetry} />;
    case "chat": {
      // 对话态恒有会话（判定已过）；兜底只为类型收窄
      if (session == null || resuming)
        return (
          <BotTabScroll>
            <BotListSkeleton />
          </BotTabScroll>
        );
      return (
        <BotListView
          keyFailures={state.keyFailures}
          session={session}
          demand={chat.demand}
          onOpenBot={chat.onOpenBot}
          onOpenDm={chat.onOpenDm}
          onOpenGroup={chat.onOpenGroup}
          onFixCredential={chat.onFixCredential}
          onCreateBot={chat.onCreateBot}
          onEditBot={chat.onEditBot}
          onFirstDraw={chat.onFirstDraw}
          onPin={chat.onPin}
          onPinGroup={chat.onPinGroup}
          onMute={chat.onMute}
          onDelete={chat.onDelete}
        />
      );
    }
  }
}
