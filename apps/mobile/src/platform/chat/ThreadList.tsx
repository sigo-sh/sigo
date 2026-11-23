// 线程消息列表（ADR-0229 §5，SIGLA-1899）：FlashList v2。与消息形状无关（SIGLA-2135）：Bot 线程与私信共用，
// 消息形状 / 未读规则 / 时间来源由 `ThreadSource` 与 props 注入。
// - 只在能落点时挂载（`useThreadLanding`），落点经 `initialScrollIndex` + `viewOffset` 在挂载那次布局里完成；
//   落点稳定前列表透明、骨架顶着，消除「先在顶部 / 底部再跳到落点」那一帧。
// - 往前翻页：`onStartReached` + `maintainVisibleContentPosition`（默认开，往前插入时视口不动）；流式回复时贴底跟随
//   由 `autoscrollToBottomThreshold` 负责，只在原本就在底部附近时跟。
// - 阅读锚点：离屏 / 进后台 / 卸载时按最后一次滚动取样存进 store（随副本落盘）。
// - 未读分界线 +「↑ N 条未读」入口：只认同步回来的分界（副本从不判未读，ADR-0230 §3）。
import { useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { AppState, Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";

import type { BotMessageFocus, BotVisibility } from "@sigla/bot";
import {
  unreadAboveCount,
  unreadDividerOf,
  type ConversationUnreadRule,
  type ReadingAnchor,
} from "@sigla/conversation-store";

import { Button, FlashList, Spinner, type FlashListRef } from "../../ui";
import { formatThreadTimestamp } from "../format/listTimestamp";
import {
  bottomLandingSettleOf,
  initialScrollOf,
  readingAnchorOf,
  scrollRequestPending,
  type InitialScroll,
  type ThreadScrollRequest,
} from "./thread/threadScroll";
import type { ThreadSource } from "./thread/threadSource";
import { threadTimeMarks, type ThreadTimeMark } from "./thread/threadTimeMarks";
import { ThreadSkeleton } from "./ThreadSkeleton";
import { useThreadLanding } from "./useThreadLanding";

/** 贴底量高迟迟不稳 / onLoad 不来时的揭开兜底。 */
const REVEAL_FALLBACK_MS = 1_000;

export interface ThreadListProps<M extends { readonly id: string }, B> {
  readonly thread: ThreadSource<M, B>;
  /** 推送定位（只属于 Bot 线程）；私信恒 null。 */
  readonly focus: BotMessageFocus | null;
  /** 未读规则（Bot：assistant 晚于 `last_read_at`；私信：对方发的、seq 大于 `last_read_seq`）。 */
  readonly unreadRule: ConversationUnreadRule<M, B>;
  /** 屏是否在眼前（导航焦点）：离屏时存阅读锚点。 */
  readonly screen: BotVisibility;
  /** 浮在列表上方的导航栏高度。 */
  readonly insetTop: number;
  /** 浮在列表下方的底栏高度。 */
  readonly insetBottom: number;
  readonly renderMessage: (message: M) => ReactElement;
  /** 列表尾巴（等回复的转圈）。 */
  readonly tail: ReactElement | null;
  /** 一条消息的 ISO 时刻（时间分隔）；null = 这条不插。 */
  readonly createdAtOf: (message: M) => string | null;
  /** FlashList 回收池键（Bot 按消息形态分池）；不给 = 单一类型。 */
  readonly itemTypeOf?: (message: M) => string;
  /** testID 前缀：`${prefix}-thread` / `-unread-above` / `-unread-divider` / `-time-mark`。 */
  readonly testIDPrefix?: string;
  /** 滚到某条消息（群聊置顶跳转用；每次点击 nonce +1，同一目标也每次都跳）。 */
  readonly scrollTo?: ThreadScrollRequest | null;
  /** 视口里当前可见的消息 id（群聊持仓徽章只对屏上可见的发言者取数，SIGLA-2295）。 */
  readonly onViewableIdsChange?: (ids: readonly string[]) => void;
  /** 时间分隔怎么画；缺省用内置的单行小字（统一聊天界面注入 `DateDivider`）。 */
  readonly renderTimeMark?: (mark: ThreadTimeMark) => ReactElement;
}

export function ThreadList<M extends { readonly id: string }, B>({
  thread,
  focus,
  unreadRule,
  screen,
  insetTop,
  insetBottom,
  renderMessage,
  tail,
  createdAtOf,
  itemTypeOf,
  testIDPrefix = "bot",
  scrollTo,
  onViewableIdsChange,
  renderTimeMark,
}: ThreadListProps<M, B>) {
  const listRef = useRef<FlashListRef<M>>(null);
  const initial = useThreadLanding({ thread, focus, listRef, insetTop });
  if (initial === null)
    return (
      <ThreadSkeleton
        insetTop={insetTop}
        insetBottom={insetBottom}
        testID={`${testIDPrefix}-thread-skeleton`}
      />
    );
  return (
    <LandedList
      thread={thread}
      unreadRule={unreadRule}
      screen={screen}
      insetTop={insetTop}
      insetBottom={insetBottom}
      renderMessage={renderMessage}
      tail={tail}
      createdAtOf={createdAtOf}
      {...(itemTypeOf === undefined ? {} : { itemTypeOf })}
      testIDPrefix={testIDPrefix}
      {...(scrollTo === undefined ? {} : { scrollTo })}
      {...(onViewableIdsChange === undefined ? {} : { onViewableIdsChange })}
      {...(renderTimeMark === undefined ? {} : { renderTimeMark })}
      listRef={listRef}
      initialScroll={initialScrollOf(
        initial.landing,
        thread.messages.map((message) => message.id),
        insetTop,
      )}
      landedAtBottom={initial.landing.kind === "bottom"}
    />
  );
}

function LandedList<M extends { readonly id: string }, B>({
  thread,
  unreadRule,
  screen,
  insetTop,
  insetBottom,
  renderMessage,
  tail,
  createdAtOf,
  itemTypeOf,
  testIDPrefix = "bot",
  listRef,
  initialScroll,
  landedAtBottom,
  scrollTo = null,
  onViewableIdsChange,
  renderTimeMark,
}: Omit<ThreadListProps<M, B>, "focus"> & {
  listRef: RefObject<FlashListRef<M> | null>;
  initialScroll: InitialScroll | null;
  landedAtBottom: boolean;
}) {
  const { t, i18n } = useLingui();
  const { messages, syncState } = thread;
  const ids = messages.map((message) => message.id);
  const timeMarks = new Map(
    threadTimeMarks(messages, createdAtOf).map((mark) => [mark.messageId, mark]),
  );
  // 落点只在挂载时生效：冻结第一次的值（之后 messages 变了也不能让 FlashList 以为初始下标变了）
  const [frozenScroll] = useState(initialScroll);
  const [settled, setSettled] = useState(false);
  // 置顶 / 推送深链跳转：每次请求带新 nonce，同一目标反复点也每次都滚（滚走后再点仍然跳）。
  // 首屏揭开（贴底落定）之后才消费：揭开前贴底的 scrollToEnd 会把刚跳到的位置盖掉（推送点开直达那条，SIGLA-2293）。
  const consumedScrollNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!settled || !scrollRequestPending(consumedScrollNonce.current, scrollTo)) return;
    const index = ids.indexOf(scrollTo.id);
    if (index < 0) return;
    consumedScrollNonce.current = scrollTo.nonce;
    void listRef.current?.scrollToIndex({ index, animated: true, viewOffset: -insetTop });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只按请求 nonce / 列表条数 / 揭开触发；ids / insetTop / listRef 每帧都是新值，进依赖会重复滚。
  }, [scrollTo, ids.length, settled]);
  // 揭开后最近一次滚动停在的[[阅读锚点]]（undefined = 揭开后还没滚过）。滚动时就算好：卸载清理时列表句柄已经拿不到了
  const anchor = useRef<ReadingAnchor | null | undefined>(undefined);
  const [firstVisibleId, setFirstVisibleId] = useState<string | null>(null);
  // 贴底揭开前跟着量高走：长 markdown 首测往往只把末条顶部落进视口，真正底端还差几屏（SIGLA-1675）
  const contentHeight = useRef(0);
  const revealed = useRef(false);
  const settledRef = useRef(false);

  const stickToBottom = () => {
    const list = listRef.current;
    if (!landedAtBottom || list == null || typeof list.scrollToEnd !== "function") return;
    void list.scrollToEnd({ animated: false });
  };

  const reveal = () => {
    if (revealed.current) return;
    revealed.current = true;
    // 再两帧：最后一次 scrollToEnd 提交后 FlashList 还会补一次布局
    requestAnimationFrame(() => {
      stickToBottom();
      requestAnimationFrame(() => {
        stickToBottom();
        settledRef.current = true;
        setSettled(true);
      });
    });
  };

  // 订阅只建一次，回调读最新 stick / reveal（同 useSaveReadingAnchor）
  const latestStick = useRef(stickToBottom);
  const latestReveal = useRef(reveal);
  useEffect(() => {
    latestStick.current = stickToBottom;
    latestReveal.current = reveal;
  });

  // 贴底：onLoad 起按内容高度稳定帧揭开；非贴底：首批画完再等两帧揭开（原路径）
  const onListLoad = () => {
    latestStick.current();
    if (!landedAtBottom) {
      latestReveal.current();
      return;
    }
    const started = Date.now();
    let previousHeight = contentHeight.current;
    let sameFrames = 0;
    const tick = () => {
      if (revealed.current) return;
      latestStick.current();
      const next = bottomLandingSettleOf({
        contentHeight: contentHeight.current,
        previousHeight,
        sameFrames,
        elapsedMs: Date.now() - started,
        timeoutMs: REVEAL_FALLBACK_MS,
      });
      previousHeight = next.previousHeight;
      sameFrames = next.sameFrames;
      if (next.reveal) {
        latestReveal.current();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  // 兜底：onLoad 没来（窗口量不到尺寸等）也别让骨架一直顶着
  useEffect(() => {
    const timer = setTimeout(() => latestReveal.current(), REVEAL_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, []);

  // 底栏 onLayout 晚于列表首帧：揭开前 inset 变了再贴一次，末条才真正停在 composer 上方
  useEffect(() => {
    if (!settledRef.current) latestStick.current();
  }, [insetBottom]);

  useSaveReadingAnchor({ thread, screen, anchor });

  const dividerId =
    syncState === "synced" ? unreadDividerOf(messages, thread.readBoundary, unreadRule) : null;
  const unreadAbove =
    settled && firstVisibleId !== null
      ? unreadAboveCount(messages, dividerId, firstVisibleId, unreadRule)
      : 0;

  return (
    <>
      <View className="flex-1" style={settled ? undefined : { opacity: 0 }}>
        <FlashList
          ref={listRef}
          testID={`${testIDPrefix}-thread`}
          data={messages}
          keyExtractor={(message) => message.id}
          // 度量照稿写 px（NativeWind inlineRem=14）；上下内边距 = 浮层高度 + 稿里的呼吸位
          contentContainerClassName="gap-[14px] px-gutter"
          // react-doctor-disable-next-line react-doctor/rn-scrollview-dynamic-padding -- 内边距是浮层（顶栏 / 底栏）的实测高度，列表被它们盖住的区域本就该让出；底栏高度变化时锚点由 maintainVisibleContentPosition 兜住
          contentContainerStyle={{ paddingTop: insetTop + 4, paddingBottom: insetBottom + 16 }}
          {...(frozenScroll === null
            ? {}
            : {
                initialScrollIndex: frozenScroll.index,
                initialScrollIndexParams: { viewOffset: frozenScroll.viewOffset },
              })}
          {...(itemTypeOf === undefined ? {} : { getItemType: itemTypeOf })}
          maintainVisibleContentPosition={{
            startRenderingFromBottom: true,
            autoscrollToBottomThreshold: 0.2,
          }}
          onLoad={onListLoad}
          onContentSizeChange={(_width, height) => {
            contentHeight.current = height;
            if (!settledRef.current) latestStick.current();
          }}
          // 落点稳定前不翻页：隐藏阶段的初始滚动会误触到顶
          onStartReached={() => {
            if (settled) thread.loadOlder();
          }}
          onStartReachedThreshold={1}
          onScroll={(event) => {
            const list = listRef.current;
            // 揭开前的滚动是初始落点在调整，不是用户停留的位置
            if (!settled || list === null) return;
            const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
            anchor.current = readingAnchorOf({
              scrollY: contentOffset.y,
              viewportHeight: layoutMeasurement.height,
              contentHeight: contentSize.height,
              ids,
              firstVisibleIndex: list.getFirstVisibleIndex(),
              layoutOf: (index) => list.getLayout(index),
              insetTop,
              firstItemOffset: list.getFirstItemOffset(),
            });
          }}
          scrollEventThrottle={100}
          onViewableItemsChanged={({ viewableItems }) => {
            const first = viewableItems.reduce<{ index: number; id: string } | null>(
              (min, token) =>
                token.index !== null && (min === null || token.index < min.index)
                  ? { index: token.index, id: token.item.id }
                  : min,
              null,
            );
            setFirstVisibleId(first?.id ?? null);
            onViewableIdsChange?.(
              viewableItems.flatMap((token) => (token.item === undefined ? [] : [token.item.id])),
            );
          }}
          keyboardDismissMode="interactive"
          ListFooterComponent={tail}
          renderItem={({ item }) => {
            const mark = timeMarks.get(item.id);
            const timeLabel = timeLabelOf(mark, {
              locale: i18n.locale,
              todayLabel: t`Today`,
              yesterdayLabel: t`Yesterday`,
            });
            const unread = item.id === dividerId;
            if (timeLabel === null && !unread) return renderMessage(item);
            return (
              <View className="gap-[14px]">
                {timeLabel === null ? null : renderTimeMark === undefined ? (
                  <TimeSeparator label={timeLabel} testID={`${testIDPrefix}-time-mark`} />
                ) : mark === undefined ? null : (
                  renderTimeMark(mark)
                )}
                {unread ? <UnreadDivider testID={`${testIDPrefix}-unread-divider`} /> : null}
                {renderMessage(item)}
              </View>
            );
          }}
        />
      </View>
      {!settled && (
        <ThreadSkeleton
          insetTop={insetTop}
          insetBottom={insetBottom}
          testID={`${testIDPrefix}-thread-skeleton`}
        />
      )}
      <ThreadTopOverlay
        insetTop={insetTop}
        loadingOlder={thread.loadingOlder}
        unreadAbove={unreadAbove}
        testIDPrefix={testIDPrefix}
        onJumpToUnread={() => {
          const index = dividerId === null ? -1 : ids.indexOf(dividerId);
          if (index >= 0)
            void listRef.current?.scrollToIndex({ index, animated: true, viewOffset: -insetTop });
        }}
      />
    </>
  );
}

/** 离屏（导航失焦）/ 进后台 / 卸载时存[[阅读锚点]]。揭开后没滚过就不动 store 里原来的锚点。 */
function useSaveReadingAnchor<M extends { readonly id: string }, B>({
  thread,
  screen,
  anchor,
}: {
  thread: ThreadSource<M, B>;
  screen: BotVisibility;
  anchor: RefObject<ReadingAnchor | null | undefined>;
}) {
  const save = () => {
    if (anchor.current !== undefined) thread.saveReadingAnchor(anchor.current);
  };
  // 订阅只建一次，回调读最新一次渲染的 save（test-renderer 的 reconciler 还没有 useEffectEvent）
  const latestSave = useRef(save);
  useEffect(() => {
    latestSave.current = save;
  });
  useEffect(() => {
    const offScreen = screen.subscribe((visible) => {
      if (!visible) latestSave.current();
    });
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") latestSave.current();
    });
    return () => {
      offScreen();
      app.remove();
      latestSave.current();
    };
  }, [screen]);
}

function ThreadTopOverlay({
  insetTop,
  loadingOlder,
  unreadAbove,
  testIDPrefix,
  onJumpToUnread,
}: {
  insetTop: number;
  loadingOlder: boolean;
  unreadAbove: number;
  testIDPrefix: string;
  onJumpToUnread: () => void;
}) {
  const { t } = useLingui();
  if (!loadingOlder && unreadAbove === 0) return null;
  return (
    // 浮在导航栏下沿，不参与列表排版（不推动消息）
    <View
      pointerEvents="box-none"
      className="absolute inset-x-0 items-center"
      style={{ top: insetTop + 8 }}
    >
      {loadingOlder ? (
        <Spinner tone="neutral" accessibilityLabel={t`Loading earlier messages`} />
      ) : (
        <Button
          testID={`${testIDPrefix}-unread-above`}
          variant="secondary"
          size="small"
          leftIcon="arrow-up"
          onPress={onJumpToUnread}
        >
          <Plural value={unreadAbove} one="# unread" other="# unread" />
        </Button>
      )}
    </View>
  );
}

function timeLabelOf(
  mark: ThreadTimeMark | undefined,
  labels: { locale: string; todayLabel: string; yesterdayLabel: string },
): string | null {
  if (mark === undefined) return null;
  return formatThreadTimestamp({ iso: mark.iso, withDay: mark.withDay, ...labels });
}

function TimeSeparator({ label, testID }: { label: string; testID: string }) {
  return (
    <Text testID={testID} accessibilityRole="text" className="text-center text-label text-text-3">
      {label}
    </Text>
  );
}

function UnreadDivider({ testID }: { testID: string }) {
  const { t } = useLingui();
  return (
    <View testID={testID} accessibilityRole="text" className="flex-row items-center gap-[12px]">
      <View className="h-px flex-1 bg-info/40" />
      <Text className="text-caption text-info">{t`Unread`}</Text>
      <View className="h-px flex-1 bg-info/40" />
    </View>
  );
}
