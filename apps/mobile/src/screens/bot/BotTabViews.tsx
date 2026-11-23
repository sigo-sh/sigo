// Bot tab 各态的屏体（SIGLA-1654）——只认 props 渲染，判定在 `botTabState`、数据在 `BotScreen`。
// ⑤ 对话态 = bot 列表（SIGLA-1673，点进 `/bot-chat` 对话；空态可从模板起步，SIGLA-1660），自带的模型 key 失效时
// 每行预览位换红字原因（SIGLA-1680）。没有自带 key 也直接进列表（托管模型，ADR-0239 §9，SIGLA-1946）。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { chatKeyFailure, type KeyFailure } from "@sigla/agent-tooling";
import { useBots, usePrefetchThread, usePreloadThreadReplicas, type BotView } from "@sigla/bot";
import { botRowKeyReason } from "@sigla/model-access/copy";
import { botKeyFailure } from "@sigla/model-access/shell";
import { shortenAddress, type Address, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useGroupHeads,
  type GroupHeadView,
  type GroupInboxEntryView,
  type InboxEntryView,
} from "@sigla/social";
import { groupActivityAt } from "@sigla/social/shell";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import type { SignedOutNotice } from "../../platform/user-session/useUserSession";
import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";
import {
  Button,
  Card,
  ContentScrollAnchor,
  DegradedNotice,
  EmptyState,
  FlashList,
  Icon,
  IconHero,
  PillTabs,
  Skeleton,
  SkeletonList,
  StatePanel,
} from "../../ui";
import { DmListRow } from "../messages/DmListRow";
import { GroupInviteRow, GroupListRow } from "../messages/GroupListRow";
import { Placeholder } from "../Placeholder";
import { SessionSignedOutNotice } from "../settings/account/SessionSignedOutNotice";
import { BotListRow } from "./BotListRow";
import { BotPausedBanner } from "./BotPausedBanner";

/**
 * Bot tab 内容从透明原生头下滚过（`Screen underHeader`，SIGLA-1698），要求每个分支首子视图都是自动 inset 的滚动容器：
 * 非列表的各态（加载 / 空态 / 门态 / 读失败）包进这一层再撑满，内容不被玻璃栏盖住。列表与表单态各自的滚动容器直接配 inset。
 * 原生大标题（SIGLA-1721）：每个分支的滚动容器都包进 `ContentScrollAnchor`，导航栏才跟踪到它、随滚动折叠。
 */
export function BotTabScroll({ children }: { children: React.ReactNode }) {
  return (
    <ContentScrollAnchor>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerClassName="flex-grow">
        {children}
      </ScrollView>
    </ContentScrollAnchor>
  );
}

function Centered({ testID, children }: { testID: string; children: React.ReactNode }) {
  return (
    <View testID={testID} className="flex-1 justify-center px-6">
      {children}
    </View>
  );
}

/** 本机读取阶段（身份 / 会话 / 快照，ADR-0240）：很短，留白不转圈，下一帧就是目标态。 */
export function BotLoadingView() {
  return <View testID="bot-loading" className="flex-1" />;
}

/** 没有快照时等 `/bots`：照 `BotListRow` 的版式排，内容到了不跳布局。 */
export function BotListSkeleton() {
  const { t } = useLingui();
  return (
    <SkeletonList
      testID="bot-list-loading"
      count={5}
      accessibilityLabel={t`Loading`}
      className="pt-[4px]"
      renderItem={() => (
        <View className="flex-row items-start gap-[12px] pl-[16px] pt-[10px]">
          <Skeleton className="h-[52px] w-[52px] rounded-full" />
          <View className="min-w-0 flex-1 gap-[8px] border-b border-hair pb-[10px] pr-[16px]">
            <Skeleton className="h-[16px] w-[40%]" />
            <Skeleton className="h-[14px] w-[85%]" />
          </View>
        </View>
      )}
    />
  );
}

/**
 * 有可签钱包但没有用户会话：一次签名同时开通资料与 bot（SIGLA-1617）。
 * 会话闲置过期 / 判定被盗时顶上多一行可点的提示（SIGLA-2066），点了才登录。
 */
export function BotSignInView({
  address,
  isSigningIn,
  notice,
  onSignIn,
}: {
  address: Address;
  isSigningIn: boolean;
  notice: SignedOutNotice | null;
  onSignIn: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <Centered testID="bot-sign-in">
      <SessionSignedOutNotice
        reason={notice}
        onSignIn={onSignIn}
        testID="bot-signed-out-notice"
        className="mb-6 self-stretch"
      />
      <IconHero icon="key-outline" tone="neutral" title={t`Sign in to Sigla`}>
        {t`Sign once with your current wallet to use Bot. The sign-in can’t trade or move funds.`}
      </IconHero>
      <Card pad="row" radius="xl" className="mt-[16px] h-[48px] flex-row items-center gap-[10px]">
        <Icon name="wallet-outline" size={16} color={colors.mutedForeground} />
        <Text className="flex-1 font-mono-semibold text-body text-foreground">
          {shortenAddress(address)}
        </Text>
      </Card>
      <Button
        testID="bot-sign-in-continue"
        className="mt-[8px]"
        full
        loading={isSigningIn}
        onPress={onSignIn}
      >
        {t`Continue with current wallet`}
      </Button>
    </Centered>
  );
}

/** 用不了 bot：原生登录未开放（Android）或本网络未开放（iOS mainnet）。 */
export function BotUnavailableView({ reason }: { reason: "platform" | "network" }) {
  const { t } = useLingui();
  if (reason === "platform")
    return (
      <Placeholder
        icon="phone-portrait-outline"
        title={t`Bot isn’t available on this device yet`}
        note={t`Bot currently requires the iOS app.`}
      />
    );
  return (
    <Placeholder
      icon="globe-outline"
      title={t`Bot isn’t available on this network yet`}
      note={t`Sigla accounts and Bot sign-in are only open on testnet for now.`}
    />
  );
}

/** 全局暂停（KV `paused`）：维护中，可重试。 */
export function BotPausedView({ onRetry }: { onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <StatePanel
      testID="bot-paused"
      fill
      title={t`Bot is under maintenance`}
      message={t`Please check back in a little while.`}
      onRetry={onRetry}
    />
  );
}

export function BotAccessErrorView({
  sessionFailed,
  onRetry,
}: {
  /** 失败的是读本机会话，不是连 Bot：文案别让人去查网络。 */
  sessionFailed: boolean;
  onRetry: () => void;
}) {
  const { t } = useLingui();
  return (
    <StatePanel
      testID="bot-access-error"
      fill
      tone="short"
      message={
        sessionFailed
          ? t`Couldn’t restore your session`
          : t`Couldn’t reach Bot. Check your connection and try again.`
      }
      onRetry={onRetry}
    />
  );
}

/** Chats 列表的一行：Bot 线程在前（置顶），私信行按收件箱顺序排在后面（ADR-0252 §10）；Requests 档插分段标题。 */
type ChatRow =
  | { readonly kind: "bot"; readonly bot: BotView }
  | { readonly kind: "dm"; readonly entry: InboxEntryView }
  | {
      readonly kind: "group";
      readonly entry: GroupInboxEntryView;
      readonly head: GroupHeadView | undefined;
    }
  | { readonly kind: "groupInvite"; readonly entry: GroupInboxEntryView }
  | {
      readonly kind: "section";
      readonly id: "groupInvites" | "requests" | "spam";
      readonly label: string;
    };

type ChatFolder = "all" | "bot" | "people" | "groups" | "requests";

const isDmRow = (entry: InboxEntryView) => entry.kind === "dm" && entry.peerId !== null;

const requestLabel = (i18n: I18n, count: number) =>
  i18n._(msg({ message: `Requests ${ph({ count })}` }));

/**
 * ⑤ 正常：Chats 列表（原 Bot 列表，SIGLA-2135）——Bot 线程 + 私信混排，Bot 恒置顶；点一行进对话，
 * Bot 行左滑 / 长按出动作（SIGLA-1680）。还没有 bot 也没有私信时是「No bots yet」空态。
 * 模型 key 失效不挂横幅：用到它的 bot 行预览位换成红字原因（稿 Risk Watch 行）；对话槽失效时点行去模型设置修。
 * 消息请求（陌生人，SIGLA-2137）不进 All，收在 Requests 筛选里、不画未读；有请求时列表头才出筛选。
 */
export function BotListView({
  keyFailures,
  session,
  demand,
  onOpenBot,
  onOpenDm,
  onOpenGroup,
  onDiscoverGroups = () => undefined,
  onFixCredential,
  onCreateBot,
  onEditBot,
  onFirstDraw,
  onPin,
  onPinGroup,
  onMute,
  onDelete,
}: {
  /** 列表首次画好（已量完行高），启动幕布据此收起。 */
  onFirstDraw: () => void;
  /** 失效且在用的 key；null = 没有自带 key 在用（托管模型，照常可聊）。 */
  keyFailures: readonly KeyFailure[] | null;
  session: UserSessionMetadata;
  demand: MarketDataDemand;
  onOpenBot: (botId: string) => void;
  /** 私信行：进私信页。 */
  onOpenDm: (peerId: string) => void;
  /** 群行：进群页（落到上次看的频道由群页决定）。 */
  onOpenGroup: (groupId: string) => void;
  /** Groups 筛选的「发现群」/ 空态：进群目录。 */
  onDiscoverGroups?: () => void;
  /** 模型 key 失效时点行去修（模型设置页）——原因句说的就是「Tap to fix」。 */
  onFixCredential: () => void;
  onCreateBot: () => void;
  /** 行内「Edit bot」：表单 sheet 归列表所在屏（一屏一只，不按行各持一只）。 */
  onEditBot: (bot: BotView) => void;
  onPin: (entry: InboxEntryView) => void;
  onPinGroup: (entry: GroupInboxEntryView) => void;
  onMute: (entry: InboxEntryView) => void;
  onDelete: (entry: InboxEntryView) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const bots = useBots(session, demand);
  // 收件箱 WS 常开：私信行随投影实时出现 / 未读清零（ADR-0252 §14）
  const inbox = useDmInbox({ userId: session.userId }, demand);
  // 群头：列表在眼前时立即拉、之后每 20 秒（ADR-0281 §5）；数据断（tab 失焦 / 进后台）就停。
  const heads = useGroupHeads({ userId: session.userId }, demand, demand.display);
  const dmEntries = inbox.primary.filter(isDmRow);
  const groupEntries = inbox.groups.filter((entry) => entry.state !== "invited");
  const invitedGroups = inbox.groups.filter((entry) => entry.state === "invited");
  const requestEntries = inbox.requests.filter(isDmRow);
  const spamEntries = inbox.spam.filter(isDmRow);
  const [folderChoice, setFolderChoice] = useState<ChatFolder>("all");
  // 请求都处置完了就自动回到 All（接受、删除或被折走之后）
  const pendingEntries = [...requestEntries, ...spamEntries, ...invitedGroups];
  const folder: ChatFolder =
    folderChoice === "requests" && pendingEntries.length === 0 ? "all" : folderChoice;
  // 按下就换票、读副本（ADR-0229 §1）：松手进对话时首帧就是内容
  const prefetchThread = usePrefetchThread(session);
  usePreloadThreadReplicas(
    session,
    bots.data?.map((bot) => bot.botId),
  );
  const { i18n } = useLingui();
  const hasConversations =
    (bots.data?.length ?? 0) + dmEntries.length + groupEntries.length + pendingEntries.length > 0;
  const folderTabs = !hasConversations ? null : (
    <PillTabs<ChatFolder>
      testID="chats-folder"
      accessibilityRole="tab"
      size="sm"
      className="mx-gutter mb-[8px]"
      value={folder}
      onChange={setFolderChoice}
      options={[
        { value: "all", label: t`All` },
        { value: "bot", label: t`Bot` },
        { value: "people", label: t`People` },
        { value: "groups", label: t`Groups` },
        { value: "requests", label: requestLabel(i18n, pendingEntries.length) },
      ]}
    />
  );
  const discoverGroupsEntry = (
    <Pressable
      testID="chats-discover-groups"
      accessibilityRole="button"
      accessibilityLabel={t`Discover groups`}
      onPress={onDiscoverGroups}
      className="mx-gutter mb-[8px] min-h-[44px] flex-row items-center gap-[8px] rounded-card bg-fill-2 px-[14px]"
    >
      <Icon name="people-outline" size={18} color={colors.foreground} />
      <Text className="text-body font-semibold text-foreground">{t`Discover groups`}</Text>
    </Pressable>
  );
  const rowReason = (botId: string) => {
    const failure = botKeyFailure(keyFailures, botId);
    return failure === null ? null : botRowKeyReason(i18n, failure, { badge: false });
  };
  const chatLocked = keyFailures !== null && chatKeyFailure(keyFailures) !== null;
  if (bots.data === undefined)
    return (
      <BotTabScroll>
        {bots.isError ? (
          <StatePanel
            testID="bot-list-error"
            fill
            tone="short"
            message={t`Couldn’t load your bots. Check your connection and try again.`}
            onRetry={() => void bots.refetch()}
          />
        ) : (
          <BotListSkeleton />
        )}
      </BotTabScroll>
    );
  const botsAsRows = (): ChatRow[] => bots.data.map((bot): ChatRow => ({ kind: "bot", bot }));
  const dmAsRows = (entries: readonly InboxEntryView[]): ChatRow[] =>
    entries.map((entry): ChatRow => ({ kind: "dm", entry }));
  const groupAsRows = (): ChatRow[] =>
    groupEntries.map((entry): ChatRow => ({
      kind: "group",
      entry,
      head: heads.heads.get(entry.groupId),
    }));
  // 统一列表排序（ADR-0281 §4）：置顶优先，再按 activityAt——群按通知级别算，热门群不会把私信压下去。
  const socialRows = (): ChatRow[] =>
    [...dmAsRows(dmEntries), ...groupAsRows()].sort((a, b) => {
      const pinnedAt = (row: ChatRow) =>
        row.kind === "dm" || row.kind === "group" || row.kind === "groupInvite"
          ? row.entry.pinnedAt
          : null;
      const activityAt = (row: ChatRow) =>
        row.kind === "dm"
          ? row.entry.lastMessageAt
          : row.kind === "group"
            ? groupActivityAt(row.entry, row.head)
            : row.kind === "groupInvite"
              ? groupActivityAt(row.entry, undefined)
              : null;
      const key = (row: ChatRow) =>
        row.kind === "dm"
          ? `dm:${row.entry.conversationId}`
          : row.kind === "group" || row.kind === "groupInvite"
            ? `group:${row.entry.groupId}`
            : row.kind;
      return (
        (pinnedAt(b) ?? "").localeCompare(pinnedAt(a) ?? "") ||
        (activityAt(b) ?? "").localeCompare(activityAt(a) ?? "") ||
        key(a).localeCompare(key(b))
      );
    });
  // Requests 档分「Requests」「Possible spam」两段（ADR-0252 §3，SIGLA-2148 定稿）；空的那段不画标题。
  const requestRows = (): ChatRow[] => [
    ...(invitedGroups.length === 0
      ? []
      : [
          { kind: "section" as const, id: "groupInvites" as const, label: t`Group invites` },
          ...invitedGroups.map((entry): ChatRow => ({ kind: "groupInvite", entry })),
        ]),
    ...(requestEntries.length === 0
      ? []
      : [
          { kind: "section" as const, id: "requests" as const, label: t`Requests` },
          ...dmAsRows(requestEntries),
        ]),
    ...(spamEntries.length === 0
      ? []
      : [
          { kind: "section" as const, id: "spam" as const, label: t`Possible spam` },
          ...dmAsRows(spamEntries),
        ]),
  ];
  const rows: ChatRow[] =
    folder === "requests"
      ? requestRows()
      : folder === "bot"
        ? botsAsRows()
        : folder === "people"
          ? dmAsRows(dmEntries)
          : folder === "groups"
            ? // 与 All 同一排序（置顶优先，再按 activityAt），稿 `mobile-chats-groups-filter` 同序。
              socialRows().filter((row) => row.kind === "group")
            : [...botsAsRows(), ...socialRows()];
  if (
    bots.data.length === 0 &&
    dmEntries.length === 0 &&
    groupEntries.length === 0 &&
    pendingEntries.length === 0
  )
    return (
      <BotTabScroll>
        {/* 稿 `mobile-bot`：暂停横幅与有无 bot 无关，空态也常驻 */}
        <BotPausedBanner session={session} demand={demand} />
        <EmptyState
          testID="bot-empty"
          icon="sparkles-outline"
          title={t`No bots yet`}
          text={t`A bot watches your account and the market, and reports back in its conversation.`}
          action={{ label: t`New bot`, onPress: onCreateBot, testID: "bot-empty-create" }}
        />
      </BotTabScroll>
    );
  return (
    <ContentScrollAnchor>
      <FlashList
        testID="bot-list-rows"
        onLoad={onFirstDraw}
        contentInsetAdjustmentBehavior="automatic"
        data={rows}
        keyExtractor={(row) =>
          row.kind === "bot"
            ? `bot:${row.bot.botId}`
            : row.kind === "dm"
              ? `dm:${row.entry.conversationId}`
              : row.kind === "group" || row.kind === "groupInvite"
                ? `group:${row.entry.groupId}`
                : `section:${row.id}`
        }
        getItemType={(row) => row.kind}
        ListEmptyComponent={
          folder === "groups" ? (
            <Text className="text-body mx-gutter py-6 text-center text-muted-foreground">
              {t`No groups yet. Find one in Discover groups.`}
            </Text>
          ) : null
        }
        contentContainerClassName="pb-10 pt-[4px]"
        ListHeaderComponent={
          <>
            {/* 所有者暂停期间常驻（设置重构 v2，SIGLA-2072）；恢复入口另一处在 Settings › Bot */}
            <BotPausedBanner session={session} demand={demand} />
            {folderTabs}
            {folder === "groups" ? discoverGroupsEntry : null}
            {/* 有列表（快照或上次的）但这次没刷上：行留在原地，只说一句（DegradedNotice 判据） */}
            {bots.isError ? (
              <DegradedNotice
                testID="bot-list-stale"
                className="mx-gutter mb-[8px]"
                message={t`Couldn’t load your bots. Check your connection and try again.`}
                onRetry={() => void bots.refetch()}
              />
            ) : null}
          </>
        }
        renderItem={({ item }) =>
          item.kind === "section" ? (
            <Text
              testID={`chats-section-${item.id}`}
              className="text-label px-gutter pt-[12px] pb-[4px] font-semibold text-text-3"
            >
              {item.label}
            </Text>
          ) : item.kind === "dm" ? (
            <DmListRow
              entry={item.entry}
              onPress={() => onOpenDm(item.entry.peerId ?? "")}
              onPin={() => onPin(item.entry)}
              onMute={() => onMute(item.entry)}
              onDelete={() => onDelete(item.entry)}
            />
          ) : item.kind === "group" ? (
            <GroupListRow
              entry={item.entry}
              head={item.head}
              onPress={() => onOpenGroup(item.entry.groupId)}
              onPin={() => onPinGroup(item.entry)}
            />
          ) : item.kind === "groupInvite" ? (
            <GroupInviteRow entry={item.entry} onOpen={() => onOpenGroup(item.entry.groupId)} />
          ) : (
            <BotListRow
              bot={item.bot}
              session={session}
              pausedReason={rowReason(item.bot.botId)}
              onEdit={() => onEditBot(item.bot)}
              // 对话槽失效才进不去（输入锁着，先修）；只停了这个 bot 的 Routine 时对话照常，行仍进线程
              onPress={chatLocked ? onFixCredential : () => onOpenBot(item.bot.botId)}
              {...(chatLocked ? {} : { onPressIn: () => prefetchThread(item.bot.botId) })}
            />
          )
        }
      />
    </ContentScrollAnchor>
  );
}
