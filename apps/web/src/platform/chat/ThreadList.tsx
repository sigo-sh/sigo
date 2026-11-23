// 线程消息列表（ADR-0229 §5，SIGLA-1898）：virtua 虚拟化，滚动容器是外层（输入区在同一容器里 sticky 贴底，SIGLA-1846），
// 所以用 `Virtualizer` + `scrollRef` 而不是自带滚动容器的 `VList`。只在有内容时挂载——挂载即「首次出现内容」，落点在这次
// 提交里完成（`useThreadFollow`）。往前插入时开 `shift`；每个会话记住尺寸缓存，切回来首帧高度就是对的。
// 与消息形状无关（Bot 线程 / 私信共用，SIGLA-2134）：只认 `id`，未读规则由来源注入。
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ArrowUp } from "lucide-react";
import { Virtualizer } from "virtua";

import {
  unreadAboveCount,
  unreadDividerOf,
  type ConversationSyncState,
  type ConversationUnreadRule,
  type ReadingAnchor,
} from "@sigla/conversation-store";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

import {
  isPrepend,
  scrollRequestPending,
  sizeCacheMatches,
  type SizeCacheEntry,
  type ThreadScrollRequest,
} from "./threadScroll";
import { ThreadSkeleton } from "./ThreadSkeleton";
import { useThreadFollow } from "./useThreadFollow";

/** 每个会话的尺寸缓存（本会话内存；只是高度，不含内容）。 */
const sizeCaches = new Map<string, SizeCacheEntry>();

/** 往前插入的那次渲染开 `shift`，其余一律关（文档：别的情形开着会出错）。上一次渲染的首条 / 条数存 state（渲染期调整）。 */
function usePrependShift(ids: readonly string[]): boolean {
  const first = ids[0];
  const [seen, setSeen] = useState({ first, count: ids.length, shift: false });
  if (seen.first === first && seen.count === ids.length) return seen.shift;
  const shift = isPrepend(seen.first, ids);
  setSeen({ first, count: ids.length, shift });
  return shift;
}

export interface ThreadListProps<M extends { readonly id: string }, B> {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  /** 会话键（尺寸缓存与落点记忆按它分）：Bot = botId，私信 = 会话 ID。 */
  readonly conversationId: string;
  readonly messages: readonly M[];
  readonly syncState: ConversationSyncState;
  readonly readBoundary: B | null;
  /** 未读规则（Bot：assistant 晚于 `last_read_at`；私信：对方发的、seq 大于 `last_read_seq`）。 */
  readonly unreadRule: ConversationUnreadRule<M, B>;
  readonly readingAnchor: ReadingAnchor | null;
  readonly saveReadingAnchor: (anchor: ReadingAnchor | null) => void;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  readonly loadOlder: () => void;
  readonly compact: boolean;
  /** 列宽容器（宽屏 720 居中 / 窄栏满宽）。 */
  readonly column: string;
  readonly renderMessage: (message: M) => ReactNode;
  /** 每条消息之前的附加块（私信的时间分隔；Bot 不用）。 */
  readonly renderLeading?: (message: M) => ReactNode;
  /** 列表之后的尾巴（等回复的转圈）。 */
  readonly tail: ReactNode;
  readonly onAwayChange: (away: boolean) => void;
  /** 滚到某条消息（置顶跳转用；每次点击 nonce +1，同一目标也每次都跳）。 */
  readonly scrollTo?: ThreadScrollRequest | null;
}

export function ThreadList<M extends { readonly id: string }, B>(props: ThreadListProps<M, B>) {
  const { scrollRef, conversationId, messages, syncState, compact, column } = props;
  const { t } = useLingui();
  const ids = messages.map((message) => message.id);
  const startMargin = compact ? 16 : 24;
  const shift = usePrependShift(ids);
  const [cache] = useState(() => {
    const entry = sizeCaches.get(conversationId);
    return entry !== undefined && sizeCacheMatches(entry, ids) ? entry.cache : undefined;
  });
  const follow = useThreadFollow({
    scrollRef,
    botId: conversationId,
    ids,
    syncState,
    readingAnchor: props.readingAnchor,
    saveReadingAnchor: props.saveReadingAnchor,
    startMargin,
    hasOlder: props.hasOlder,
    loadingOlder: props.loadingOlder,
    loadOlder: props.loadOlder,
    onAwayChange: props.onAwayChange,
  });
  const { listRef } = follow;

  // 置顶跳转：每次点击是一个带新 nonce 的请求，同一目标反复点也每次都滚（滚走后再点仍然跳）。
  const consumedScrollNonce = useRef<number | null>(null);
  const scrollTo = props.scrollTo ?? null;
  useEffect(() => {
    if (!scrollRequestPending(consumedScrollNonce.current, scrollTo)) return;
    const index = ids.indexOf(scrollTo.id);
    if (index < 0) return;
    consumedScrollNonce.current = scrollTo.nonce;
    follow.scrollToMessage(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只按请求 nonce / 列表条数触发；follow 与 ids 每帧都是新对象 / 新数组，进依赖会重复滚。
  }, [scrollTo, ids.length]);
  // 离开时记下尺寸缓存（父组件的 layout 清理先于子树，此刻 virtua 句柄还在）
  const rememberSizes = useEffectEvent(() => {
    const list = listRef.current;
    if (list !== null) sizeCaches.set(conversationId, { ids, cache: list.cache });
  });
  useLayoutEffect(() => () => rememberSizes(), []);

  // [[未读分界]]只认服务端同步回来的分界（副本从不判未读，ADR-0230 §3）
  const dividerId =
    syncState === "synced" ? unreadDividerOf(messages, props.readBoundary, props.unreadRule) : null;
  const firstVisibleId =
    follow.firstVisible === null ? undefined : (ids[follow.firstVisible] ?? undefined);
  const unreadAbove =
    firstVisibleId === undefined
      ? 0
      : unreadAboveCount(messages, dividerId, firstVisibleId, props.unreadRule);

  return (
    <>
      {/* 落点稳定前列表隐藏（仍在排版、测量），骨架顶着 */}
      {!follow.settled && <ThreadSkeleton column={column} compact={compact} />}
      {/* 零高度 sticky 层：浮在视口顶上，不参与排版（不推动消息） */}
      <div
        className={cn("pointer-events-none sticky top-0 z-10 h-0", !follow.settled && "invisible")}
      >
        <div className="flex justify-center pt-3">
          {props.loadingOlder ? (
            <Spinner
              className="text-muted-foreground size-4"
              aria-label={t`Loading earlier messages`}
            />
          ) : (
            unreadAbove > 0 && (
              <Button
                type="button"
                size="small"
                variant="secondary"
                radius="full"
                data-testid="bot-unread-above"
                className="shadow-overlay pointer-events-auto"
                leftIcon={<ArrowUp />}
                onClick={() => {
                  if (dividerId !== null) follow.scrollToMessage(ids.indexOf(dividerId));
                }}
              >
                {plural(unreadAbove, { one: "# unread", other: "# unread" })}
              </Button>
            )
          )}
        </div>
      </div>
      <div aria-hidden="true" className="shrink-0" style={{ height: startMargin }} />
      <div
        className={cn(column, "flex-1", compact ? "px-3" : "px-6", !follow.settled && "invisible")}
      >
        <Virtualizer
          ref={listRef}
          scrollRef={scrollRef}
          startMargin={startMargin}
          shift={shift}
          data={messages}
          {...(cache === undefined ? {} : { cache })}
        >
          {(message) => (
            <div key={message.id} className="pb-5">
              {props.renderLeading?.(message)}
              {message.id === dividerId && <UnreadDivider />}
              {props.renderMessage(message)}
            </div>
          )}
        </Virtualizer>
        {props.tail}
      </div>
    </>
  );
}

function UnreadDivider() {
  const { t } = useLingui();
  return (
    <div
      role="separator"
      data-testid="bot-unread-divider"
      className="text-info text-label flex items-center gap-3 pb-5 leading-4"
    >
      <span className="bg-info/40 h-px flex-1" />
      {t`Unread`}
      <span className="bg-info/40 h-px flex-1" />
    </div>
  );
}
