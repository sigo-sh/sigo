// 群频道连接器（ADR-0279 §2 §3 §7，SIGLA-2289 曳光弹、SIGLA-2291 扩容；ADR-0365 §3 / SIG-244 接入 conversation-store）：
// 领票 → 连分片 → hello 只给各频道最新序号与在线数 → 声明正在看的频道（`watch`）→ 对正在看的频道与本地副本比出缺口走
// HTTP keyset 补拉 → 之后收合批帧：正在看的频道收全文，其它频道只记 head（切过去时再补拉）。断线（含 `1013` / `1006` /
// 部署重启）按 0–10 秒随机抖动重连并重新领票，领票时服务端重新分片，自然打散建连风暴。
//
// 本文件只做传输与分片拓扑：消息、分页、待发送队列全部归 `@sigla/conversation-store` 的会话 store（每个频道一份，
// `ConversationKey{ source: 'group', id: channelId }`）。`conversationConnector(channelId)` 把分片帧 / HTTP 补拉适配成
// `ConversationConnector` 契约，频道切换藏在连接器内。发送带客户端 `clientMessageId`（ULID）作幂等键，重发由 store 的
// outbox 驱动（`groupOutgoing`），本文件只提供一次 RPC。React-free：hook 只订阅快照。
import type { z } from "zod";

import type { ChatDraft } from "@sigla/chat-kernel";
import type { DeepReadonly } from "@sigla/contract-kit";
import type { ConversationConnector, ConversationFrameSink } from "@sigla/conversation-store";

import type { DmOutgoingAttachment } from "../../application/dm/dmOutgoing";
import { groupEditParamsOf, type GroupSendInput } from "../../application/group/send/groupOutgoing";
import {
  GroupRpcFailure,
  type GroupSocket,
  type SocialGroupClient,
} from "../../application/ports/groupTransport";
import { groupRpcResults, type GroupRpcMethodName, type groupRpcParams } from "../../contract";
import type { GroupRole } from "../../domain/social.types";
import {
  GROUP_BATCH_FRAME,
  GROUP_HELLO_FRAME,
  GROUP_HISTORY_PAGE_SIZE,
  GROUP_MESSAGE_CHANGE_FRAME,
  GROUP_NOTICE_FRAME,
  GROUP_ONLINE_FRAME,
  GROUP_PINS_FRAME,
  GROUP_PROFILE_FRAME,
  GROUP_REVOKED_FRAME,
  GROUP_RPC_FRAME,
  GROUP_RPC_RESULT_FRAME,
  GROUP_VISITOR_POLL_INTERVAL_MS,
  type GroupBatchFrame,
  type GroupChannelHead,
  type GroupHelloFrame,
  type GroupMessageChangeFrame,
  type GroupMessageView,
  type GroupNoticeView,
  type GroupPinView,
  type GroupRevokedFrame,
  type GroupRpcError,
} from "../../domain/value-objects/groupProtocol";

/** 重连抖动上限（ADR-0279 §2）。 */
export const GROUP_RECONNECT_JITTER_MS = 10_000;
const RPC_TIMEOUT_MS = 15_000;

export type GroupLiveStatus = "connecting" | "live" | "polling" | "offline";

/** 分片连接与非消息状态（消息与待发送队列在会话 store 里）。 */
export interface GroupConnectorState {
  readonly status: GroupLiveStatus;
  /** hello 帧里的角色快照（展示用；发言权限以服务端现场判定为准）。undefined = 还没连上过。 */
  readonly role: GroupRole | null | undefined;
  /** 各频道服务端最新序号（hello 与合批帧里的 head）。 */
  readonly heads: ReadonlyMap<string, number>;
  /** 正在看这个群的连接数；null = 还没连上过。 */
  readonly online: number | null;
  /** 各频道的置顶列表（HTTP 首次拉取 + 置顶帧更新）。 */
  readonly pins: ReadonlyMap<string, readonly GroupPinView[]>;
  /** 被处置撤权的原因（封禁 / 移出 / 社交撤权）：非 null 时停止自动重连，群页应刷新到只读 / 封禁态。 */
  readonly revoked: GroupRevokedFrame["reason"] | null;
  /** 最近一条处置通知（AutoMod 禁言 / 被删消息）：hook 据此刷新群视图的通知列表。 */
  readonly notice: GroupNoticeView | null;
  /** 群资料 / 频道表 / 角色变更计数（SIGLA-2308）：变了就让 hook 重拉群视图。 */
  readonly profileRevision: number;
}

/** 消息动作的结果：失败给拒绝码（服务端判定），成功 null。 */
export type GroupMessageActionError = GroupRpcError;

/** 群频道的会话连接器：消息是 `GroupMessageView`，[[未读分界]]是 `last_read_seq`。 */
export type GroupConversationConnector = ConversationConnector<GroupMessageView, number>;

export interface GroupChannelConnector {
  readonly snapshot: () => GroupConnectorState;
  readonly subscribe: (listener: () => void) => () => void;
  start(): void;
  stop(): void;
  /** 声明正在看的频道：只对它收全文、按缺口补拉；其它频道只收 head。 */
  watch(channelId: string): void;
  /**
   * 某频道的会话连接器（ADR-0365 §3）：握手 / 补拉 / 翻页 / 标已读都藏在这里，频道切换仍由本连接器的 `watch` 决定。
   * `localSeq` = 该频道 store 当前末条序号（冷启动时来自本地副本），补拉据此算缺口。
   */
  conversationConnector(channelId: string, localSeq: () => number): GroupConversationConnector;
  /** 经分片发一条；成功回服务端落库的那条（并推进本地），失败抛 `GroupRpcFailure` / 传输错误。 */
  send(input: GroupSendInput): Promise<GroupMessageView>;
  /** 编辑自己的消息（15 分钟时限由服务端判）；正文 + entities 与发送同一份草稿形状（SIG-255）。 */
  edit(
    channelId: string,
    seq: number,
    draft: ChatDraft<DmOutgoingAttachment>,
  ): Promise<GroupMessageActionError | null>;
  /** 删除自己的消息（留墓碑）。 */
  unsend(channelId: string, seq: number): Promise<GroupMessageActionError | null>;
  /** 加 / 取消表情。 */
  react(
    channelId: string,
    seq: number,
    emoji: string,
    active: boolean,
  ): Promise<GroupMessageActionError | null>;
  /** 置顶 / 取消置顶（moderator 及以上）。 */
  pin(channelId: string, seq: number, pinned: boolean): Promise<GroupMessageActionError | null>;
  /** 拉一次某频道的置顶列表（打开频道 / 置顶面板时）。 */
  loadPins(channelId: string): Promise<void>;
}

export interface GroupConnectorDeps {
  readonly client: SocialGroupClient;
  readonly groupId: string;
  /** 群已读上报（ADR-0281 §3，走本人收件箱 DO）；省略 = 不报已读（访客 / 壳未接收件箱）。 */
  readonly markRead?: (channelId: string, seq: number) => void;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/** 一个频道的会话绑定：store 的帧出口 + 读本地末条序号的口。 */
interface ChannelBinding {
  sink: ConversationFrameSink<GroupMessageView, number> | null;
  localSeq: () => number;
  /** 会话版本号（协议不带版本：取已见最大 seq，只增不减）。 */
  version: number;
}

export function createGroupChannelConnector(deps: GroupConnectorDeps): GroupChannelConnector {
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const { http } = deps.client;

  let state: GroupConnectorState = {
    status: "connecting",
    role: undefined,
    heads: new Map(),
    online: null,
    pins: new Map(),
    revoked: null,
    notice: null,
    profileRevision: 0,
  };
  const listeners = new Set<() => void>();
  const bindings = new Map<string, ChannelBinding>();
  let running = false;
  let generation = 0;
  let socket: GroupSocket | null = null;
  let live = false;
  /** 处置撤权的原因：非 null 时停止自动重连（封禁用户领不到票，撤权中重连也没意义）。 */
  let revoked: GroupRevokedFrame["reason"] | null = null;
  let reconnectTimer: unknown = null;
  let pollTimer: unknown = null;
  let rpcCounter = 0;
  let watching: string | null = null;
  const backfilling = new Set<string>();
  const rpcs = new Map<
    string,
    {
      readonly parse: (result: unknown) => unknown;
      readonly resolve: (result: unknown) => void;
      readonly reject: (error: Error) => void;
      readonly timer: unknown;
    }
  >();

  const emit = (next: GroupConnectorState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const setPins = (channelId: string, pins: readonly GroupPinView[]) => {
    const next = new Map(state.pins);
    next.set(channelId, pins);
    emit({ ...state, pins: next });
  };

  const bindingOf = (channelId: string): ChannelBinding | undefined => bindings.get(channelId);
  const localSeqOf = (channelId: string): number => bindingOf(channelId)?.localSeq() ?? 0;

  /** 连接开合只进会话 store（发送置灰 / 离线态），不进快照。 */
  const publishConnected = (connected: boolean) => {
    for (const binding of bindings.values()) binding.sink?.onConnected(connected);
  };

  const versionOf = (channelId: string, messages: readonly GroupMessageView[]): number => {
    const binding = bindingOf(channelId);
    const base = binding?.version ?? 0;
    const version = messages.reduce((max, message) => Math.max(max, message.seq), base);
    if (binding !== undefined) binding.version = version;
    return version;
  };

  /** 把一批消息交给该频道的 store（没有打开这个频道 = 丢掉；下次握手按 head 补拉）。 */
  const pushMessages = (channelId: string, messages: readonly GroupMessageView[]) => {
    const binding = bindingOf(channelId);
    if (binding === undefined || binding.sink === null || messages.length === 0) return;
    binding.sink.onFrame({
      kind: "delta",
      messages,
      version: versionOf(channelId, messages),
    });
  };

  /** 一次同步帧：`reset` = 本地副本与最新一页不连续，整段换成最新一页（ADR-0230 §4）。 */
  const pushSync = (
    channelId: string,
    messages: readonly GroupMessageView[],
    reset: boolean,
    hasOlder: boolean,
  ) => {
    const binding = bindingOf(channelId);
    if (binding === undefined || binding.sink === null) return;
    const version = versionOf(channelId, messages);
    binding.sink.onFrame(
      reset
        ? { kind: "sync", mode: "reset", messages, version, hasOlder, readBoundary: null }
        : { kind: "sync", mode: "delta", messages, version, readBoundary: null },
    );
  };

  /** 只前进：乱序到达的旧 head 不回退。 */
  const withHeads = (heads: readonly GroupChannelHead[]) => {
    const next = new Map(state.heads);
    for (const head of heads)
      if (head.lastSeq > (next.get(head.channelId) ?? 0)) next.set(head.channelId, head.lastSeq);
    return next;
  };

  /**
   * 同步一个频道：拉最新一页，与本地末条比出缺口。`initial` = 握手 / 重连的第一帧，必发一份 sync 帧
   *（否则 store 停在 `syncing`）；否则按缺口补拉（轮询 / 合批帧丢包）。
   */
  const pull = async (channelId: string, run: number, initial: boolean) => {
    const binding = bindingOf(channelId);
    if (binding === undefined || binding.sink === null) return;
    if (backfilling.has(channelId)) return;
    const localAtStart = binding.localSeq();
    const headAtStart = state.heads.get(channelId) ?? 0;
    // 握手时本地已追平 head：不必打 HTTP，发一份空 delta 让 store 进入 synced。
    if (initial && localAtStart > 0 && headAtStart <= localAtStart) {
      pushSync(channelId, [], false, false);
      return;
    }
    backfilling.add(channelId);
    let page: Awaited<ReturnType<typeof http.history>>;
    try {
      page = await http.history(deps.groupId, channelId, null, GROUP_HISTORY_PAGE_SIZE);
    } catch {
      return;
    } finally {
      backfilling.delete(channelId);
    }
    if (run !== generation) return;
    const local = binding.localSeq();
    const firstSeq = page.messages[0]?.seq;
    const reset = local === 0 || (page.hasOlder && firstSeq !== undefined && firstSeq > local + 1);
    if (initial) {
      pushSync(channelId, page.messages, reset, page.hasOlder);
    } else if (reset) {
      pushSync(channelId, page.messages, true, page.hasOlder);
    } else {
      pushMessages(channelId, page.messages);
    }
    // 补拉途中 head 又前进了（期间的帧被去重挡掉），且仍落后：再补一次。head 不再前进就停，不会空转。
    const head = state.heads.get(channelId) ?? 0;
    const caughtUp = binding.localSeq();
    if (head > headAtStart && head > caughtUp) void pull(channelId, run, false);
  };

  const sendWatch = () => {
    if (watching === null || socket === null || !live) return;
    rpcCounter += 1;
    socket.send(
      JSON.stringify({
        type: GROUP_RPC_FRAME,
        id: `g${rpcCounter}`,
        method: "watch",
        params: { channelId: watching },
      }),
    );
  };

  const rejectRpcs = () => {
    for (const [id, call] of rpcs) {
      clearTimer(call.timer);
      call.reject(new Error("offline"));
      rpcs.delete(id);
    }
  };

  const rpcCall = <M extends GroupRpcMethodName>(
    method: M,
    params: DeepReadonly<z.input<(typeof groupRpcParams)[M]>>,
  ): Promise<z.output<(typeof groupRpcResults)[M]>> => {
    rpcCounter += 1;
    const id = `g${rpcCounter}`;
    return new Promise((resolve, reject) => {
      const frame = JSON.stringify({ type: GROUP_RPC_FRAME, id, method, params });
      if (socket === null || !live || !socket.send(frame)) {
        reject(new Error("offline"));
        return;
      }
      const timer = setTimer(() => {
        rpcs.delete(id);
        reject(new Error("offline"));
      }, RPC_TIMEOUT_MS);
      rpcs.set(id, {
        parse: (result) => groupRpcResults[method].parse(result),
        resolve: resolve as (result: unknown) => void,
        reject,
        timer,
      });
    });
  };

  /** 消息动作的统一入口：返回拒绝码，成功 null；成功时把服务端回的那条并进本地。 */
  const action = async <M extends "edit" | "unsend" | "react" | "pin" | "unpin">(
    method: M,
    params: DeepReadonly<z.input<(typeof groupRpcParams)[M]>>,
  ): Promise<GroupMessageActionError | null> => {
    try {
      const result: z.output<(typeof groupRpcResults)[M]> = await rpcCall(method, params);
      if ("message" in result) pushMessages(result.message.channelId, [result.message]);
      if ("pins" in result) setPins(params.channelId, result.pins);
      return null;
    } catch (error) {
      return error instanceof GroupRpcFailure ? error.code : "INTERNAL_ERROR";
    }
  };

  const onHello = async (hello: GroupHelloFrame, run: number) => {
    live = true;
    emit({
      ...state,
      status: "live",
      role: hello.role,
      online: hello.online,
      heads: withHeads(hello.heads),
    });
    sendWatch();
    publishConnected(true);
    if (watching !== null) await pull(watching, run, true);
  };

  /** 合批帧：`messages` 只有正在看的频道；其它频道只前进 head。正在看的频道出现缺口就补拉。 */
  const onBatch = (frame: GroupBatchFrame, run: number) => {
    const byChannel = new Map<string, GroupMessageView[]>();
    for (const message of frame.messages) {
      const list = byChannel.get(message.channelId) ?? [];
      list.push(message);
      byChannel.set(message.channelId, list);
    }
    const gaps: { channelId: string; messages: readonly GroupMessageView[] }[] = [];
    for (const [channelId, incoming] of byChannel) {
      const local = localSeqOf(channelId);
      const first = incoming[0]?.seq;
      if (local > 0 && first !== undefined && first > local + 1) {
        // 先补缺口再落这批：否则 seq 3 先到、补拉的 2 会被追加到它后面。
        gaps.push({ channelId, messages: incoming });
        continue;
      }
      pushMessages(channelId, incoming);
    }
    emit({ ...state, heads: withHeads(frame.heads) });
    for (const gap of gaps)
      void pull(gap.channelId, run, false).then(() => {
        // 补拉可能把本地重置到最新一页：只补落比它更新的那几条，免得把旧 seq 追加到末尾。
        const local = localSeqOf(gap.channelId);
        pushMessages(
          gap.channelId,
          gap.messages.filter((message) => message.seq > local),
        );
      });
    // watch 生效前（或没在看的频道切过来的瞬间）只收到 head：落后就补拉。
    if (
      watching !== null &&
      !gaps.some((gap) => gap.channelId === watching) &&
      bindingOf(watching) !== undefined &&
      (state.heads.get(watching) ?? 0) > localSeqOf(watching)
    )
      void pull(watching, run, false);
  };

  /** 编辑 / 撤回 / 表情变化（SIGLA-2292）：按 seq 覆盖本地那条，不算新消息、不判缺口。 */
  const onChange = (frame: GroupMessageChangeFrame) => {
    const byChannel = new Map<string, GroupMessageView[]>();
    for (const message of frame.messages) {
      const list = byChannel.get(message.channelId) ?? [];
      list.push(message);
      byChannel.set(message.channelId, list);
    }
    for (const [channelId, incoming] of byChannel) pushMessages(channelId, incoming);
  };

  const scheduleReconnect = (run: number) => {
    if (!running || run !== generation || revoked !== null) return;
    reconnectTimer = setTimer(() => {
      reconnectTimer = null;
      void connect();
    }, random() * GROUP_RECONNECT_JITTER_MS);
  };

  const clearPoll = () => {
    if (pollTimer !== null) clearTimer(pollTimer);
    pollTimer = null;
  };

  /**
   * 访客降级（ADR-0279 §7，SIGLA-2297）：不连 WS，每 5 秒拉一次最新一页快照；成员连接优先，成员永不降级。
   * 只补拉正在看的频道（没声明时什么都不拉，等 `watch`）。
   */
  const schedulePoll = (run: number) => {
    pollTimer = setTimer(() => {
      pollTimer = null;
      if (run !== generation || !running) return;
      if (watching !== null) void pull(watching, run, false);
      schedulePoll(run);
    }, GROUP_VISITOR_POLL_INTERVAL_MS);
  };

  const startPolling = (run: number) => {
    live = false;
    emit({ ...state, status: "polling" });
    publishConnected(false);
    if (watching !== null) void pull(watching, run, true);
    schedulePoll(run);
  };

  const connect = async () => {
    if (revoked !== null) return;
    generation += 1;
    const run = generation;
    live = false;
    emit({ ...state, status: state.status === "live" ? "offline" : state.status });
    let connection: Awaited<ReturnType<typeof http.connect>>;
    try {
      connection = await http.connect(deps.groupId);
    } catch {
      if (run === generation) {
        emit({ ...state, status: "offline" });
        publishConnected(false);
        scheduleReconnect(run);
      }
      return;
    }
    if (!running || run !== generation) return;
    if (connection.mode === "poll") {
      startPolling(run);
      return;
    }
    const ticket = connection.ticket;
    socket = deps.client.socket.open(deps.groupId, ticket, {
      onOpen: () => undefined,
      onFrame: (frame) => {
        if (run !== generation) return;
        switch (frame.type) {
          case GROUP_HELLO_FRAME:
            return void onHello(frame, run);
          case GROUP_BATCH_FRAME:
            return onBatch(frame, run);
          case GROUP_MESSAGE_CHANGE_FRAME:
            return onChange(frame);
          case GROUP_PINS_FRAME:
            return setPins(frame.channelId, frame.pins);
          case GROUP_ONLINE_FRAME:
            return emit({ ...state, online: frame.online });
          case GROUP_REVOKED_FRAME:
            revoked = frame.reason;
            live = false;
            rejectRpcs();
            publishConnected(false);
            return emit({ ...state, status: "offline", revoked: frame.reason });
          case GROUP_NOTICE_FRAME:
            return emit({ ...state, notice: frame.notice });
          case GROUP_PROFILE_FRAME:
            return emit({ ...state, profileRevision: state.profileRevision + 1 });
          case GROUP_RPC_RESULT_FRAME: {
            const call = rpcs.get(frame.id);
            if (call === undefined) return;
            rpcs.delete(frame.id);
            clearTimer(call.timer);
            if (!frame.ok) {
              call.reject(new GroupRpcFailure(frame.error, frame.retryAfterSeconds ?? null));
              return;
            }
            try {
              call.resolve(call.parse(frame.result));
            } catch (error) {
              call.reject(error instanceof Error ? error : new Error("malformed result"));
            }
            return;
          }
        }
      },
      onClose: () => {
        if (run !== generation) return;
        socket = null;
        live = false;
        rejectRpcs();
        emit({ ...state, status: "offline" });
        publishConnected(false);
        scheduleReconnect(run);
      },
    });
  };

  /** 拉一次置顶列表（打开频道 / 置顶面板时）；失败不影响消息流。 */
  const loadPins = async (channelId: string): Promise<void> => {
    try {
      const { pins } = await http.pins(deps.groupId, channelId);
      setPins(channelId, pins);
    } catch {
      // 下次打开面板再拉。
    }
  };

  /** 声明正在看的频道：之后只对它收全文，其它频道只收 head。 */
  const watch = (channelId: string) => {
    if (watching === channelId) return;
    watching = channelId;
    void loadPins(channelId);
    // 轮询降级没有 hello：切频道就立刻同步；WS 下由握手 / hello 的首次同步负责。
    if (state.status === "polling") void pull(channelId, generation, true);
    else if (live) sendWatch();
  };

  return {
    snapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      if (running) return;
      running = true;
      revoked = null;
      if (state.revoked !== null) emit({ ...state, revoked: null });
      void connect();
    },
    stop() {
      running = false;
      generation += 1;
      live = false;
      if (reconnectTimer !== null) clearTimer(reconnectTimer);
      reconnectTimer = null;
      clearPoll();
      socket?.close();
      socket = null;
      rejectRpcs();
      publishConnected(false);
    },
    watch,
    conversationConnector(channelId, localSeq) {
      const existing = bindings.get(channelId);
      const binding: ChannelBinding = existing ?? { sink: null, localSeq, version: 0 };
      binding.localSeq = localSeq;
      bindings.set(channelId, binding);
      return {
        handshake: (_since, sink) => {
          binding.sink = sink;
          sink.onConnected(live);
          watch(channelId);
          // 已经连上（重开 store / 握手晚于 hello）：立刻同步一次；否则等 hello。
          if (live) void pull(channelId, generation, true);
          return () => {
            if (binding.sink === sink) binding.sink = null;
          };
        },
        // 群按插入序翻页：最早一条的 seq 之前的一页。群消息不受游标丢失影响（keyset 翻页），archived 时服务端给空页。
        loadOlder: async (oldest, limit) => {
          const page = await http.history(deps.groupId, channelId, oldest.seq, limit);
          return { messages: page.messages, hasOlder: page.hasOlder };
        },
        // 阅读推进按插入序写本人收件箱（ADR-0281 §3）：服务端只前进，重复上报幂等。
        markRead: (message) => {
          deps.markRead?.(channelId, message.seq);
          return Promise.resolve();
        },
      };
    },
    async send(input) {
      const result = await rpcCall("send", {
        clientMessageId: input.clientMessageId,
        channelId: input.channelId,
        body: input.body,
        ...(input.replyToSeq === null ? {} : { replyToSeq: input.replyToSeq }),
        ...(input.mentions.length === 0 ? {} : { mentions: input.mentions }),
        ...(input.cashtags.length === 0 ? {} : { cashtags: input.cashtags }),
        ...(input.attachments.length === 0
          ? {}
          : { attachments: input.attachments.map((attachment) => ({ token: attachment.token })) }),
        ...(input.card === null ? {} : { card: input.card }),
      });
      pushMessages(result.message.channelId, [result.message]);
      return result.message;
    },
    async loadPins(channelId) {
      await loadPins(channelId);
    },
    edit: (channelId, seq, draft) =>
      action("edit", { channelId, seq, ...groupEditParamsOf(draft) }),
    unsend: (channelId, seq) => action("unsend", { channelId, seq }),
    react: (channelId, seq, emoji, active) => action("react", { channelId, seq, emoji, active }),
    pin: (channelId, seq, pinned) => action(pinned ? "pin" : "unpin", { channelId, seq }),
  };
}
