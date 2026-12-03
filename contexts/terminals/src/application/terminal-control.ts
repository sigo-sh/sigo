import { randomUUID } from "node:crypto";

import { isCoreFailure, isWriteOutcomeUnknown, type CoreSessions } from "@sigo/environment/server";

import {
  MAX_VIEWERS,
  type ControlHolder,
  type ControlReceipt,
  type ControlVersion,
  type InboxHandler,
  type QuickReplyInput,
  type TerminalControlEvent,
  type TerminalGrid,
  type TerminalReference,
} from "../contract.ts";
import { findLiveTerminal, TerminalUnavailable } from "../infrastructure/core-directory.ts";

type ActiveViewer = Awaited<ReturnType<Awaited<ReturnType<typeof findLiveTerminal>>["openActive"]>>;

interface Observer {
  reference: TerminalReference;
  session: string;
  /** 这条查看流在其他查看者那里显示的身份（在场投影）。 */
  viewer: ControlHolder;
  visible: boolean;
  visibilityRevision: number;
  group: TerminalObservers;
  publish: (event: TerminalControlEvent) => void;
}

interface ControlLease {
  streamId: string;
  holder: ControlHolder;
  receipt: string;
  controller: AbortController;
  active?: ActiveViewer;
  suspended?: boolean;
}

interface TerminalObservers {
  key: string;
  target: TerminalTarget;
  generation: string;
  streams: Set<string>;
  lease?: ControlLease;
}

/** 一个终端在环境里的位置（不含 environmentId：一个 TerminalControl 只服务一个环境）。 */
export interface TerminalTarget {
  coreId: string;
  address: string;
}

export interface TerminalControlOptions {
  /**
   * 有一方打开某个终端的查看流时调用，`viewer` 是它在在场投影里的身份
   * （Companion 只在设备打开时清掉指向它的接力，本机主人打开不算）。
   */
  onObserve?: (target: TerminalTarget, viewer: ControlHolder) => void;
}

function targetKey({ coreId, address }: TerminalTarget) {
  return JSON.stringify([coreId, address]);
}

const COMPUTER: ControlHolder = { kind: "computer" };

/** 接管记录只留最近这么多个终端（有界）；更早的按最久未更新先丢。 */
const MAX_CONTROL_RECORDS = 512;

/** 快速回复的输入对应 core 的命名按键或粘贴文本（core 的按键名与白名单同名）。 */
export function coreInputOf(input: QuickReplyInput): { keys: string[] } | { text: string } {
  return input.kind === "key" ? { keys: [input.key] } : { text: input.text };
}

export class TerminalControl {
  readonly #observers = new Map<string, Observer>();
  readonly #terminals = new Map<string, TerminalObservers>();
  /** 不经查看流持有操作权的一方：某台设备用快速回复接管。之后有人经查看流接管就清掉。 */
  readonly #replied = new Map<string, ControlHolder>();
  /** 每个终端最近一次经 Sigo 的接管或输入：谁、何时、快速回复发了什么。 */
  readonly #records = new Map<string, InboxHandler>();

  private readonly coreSessions: CoreSessions;
  private readonly environmentId: string;
  private readonly options: TerminalControlOptions;

  constructor(
    coreSessions: CoreSessions,
    environmentId: string,
    options: TerminalControlOptions = {},
  ) {
    this.coreSessions = coreSessions;
    this.environmentId = environmentId;
    this.options = options;
  }

  /**
   * 打开一条查看流。`viewer` 是这条流在其他查看者的在场投影里的身份；同一访问会话的多条流只算一个，
   * 也不出现在自己收到的投影里。
   */
  watch(
    reference: TerminalReference,
    session: string,
    publish: Observer["publish"],
    viewer: ControlHolder = COMPUTER,
    visible = true,
  ): () => void {
    const key = targetKey(reference);
    const group = this.#terminals.get(key) ?? {
      key,
      target: { coreId: reference.coreId, address: reference.address },
      generation: randomUUID(),
      streams: new Set<string>(),
    };
    const streamId = randomUUID();
    this.#terminals.set(key, group);
    this.#observers.set(streamId, {
      reference,
      session,
      viewer,
      group,
      publish,
      visible,
      visibilityRevision: 0,
    });
    group.streams.add(streamId);
    // 新流拿到当前状态；已在看的流的在场投影多了这一方（版本不变，进行中的接管不受影响）。
    this.#publish(group);
    if (visible) this.options.onObserve?.(group.target, viewer);
    return () => {
      if (!this.#observers.delete(streamId)) return;
      group.streams.delete(streamId);
      const lease = group.lease;
      if (lease?.streamId === streamId) this.#release(group, lease);
      else this.#publish(group);
      if (!group.streams.size) this.#terminals.delete(key);
    };
  }

  /**
   * 是否有设备正打开着该终端的查看流（手机退到后台时会关掉查看流）。本机主人（桌面窗口、本机浏览器）
   * 的查看流不算：推送只看设备，电脑前有没有人由桌面的离开状态决定。
   */
  isObservedByDevice(target: TerminalTarget): boolean {
    const group = this.#terminals.get(targetKey(target));
    if (!group) return false;
    for (const streamId of group.streams) {
      const observer = this.#observers.get(streamId);
      if (observer?.visible && observer.viewer.kind === "device") return true;
    }
    return false;
  }

  setVisibility(
    session: string,
    streamId: string,
    revision: number,
    visible: boolean,
  ): TerminalControlEvent | undefined {
    const observer = this.#observers.get(streamId);
    if (!observer || observer.session !== session) return undefined;
    const { group } = observer;
    if (revision <= observer.visibilityRevision) return this.#event(group, streamId);
    observer.visibilityRevision = revision;
    if (observer.visible === visible) return this.#event(group, streamId);
    observer.visible = visible;
    const lease = group.lease;
    if (!visible && lease?.streamId === streamId) {
      if (lease.active) {
        // 保留 core 的活跃连接以维持 PTY 尺寸，隐藏窗格的旧输入回执立即失效。
        lease.suspended = true;
        group.generation = randomUUID();
        this.#publish(group);
      } else this.#release(group, lease);
    } else this.#publish(group);
    if (visible) this.options.onObserve?.(group.target, observer.viewer);
    return this.#event(group, streamId);
  }

  /** `holder` 是接管方在其他查看者那里显示的身份。接管同时收回快速回复留下的持有。 */
  async take(
    session: string,
    reference: ControlVersion,
    grid: TerminalGrid,
    holder: ControlHolder,
  ): Promise<ControlReceipt | "conflict" | "unavailable"> {
    const observer = this.#authorizedObserver(session, reference);
    // 正在建立的接管不让；正在建立的预定尺寸（挂起）让给获得注意的接管。
    const pending = observer?.group.lease;
    if (!observer || (pending && !pending.active && !pending.suspended)) return "conflict";
    const { group } = observer;
    const previous = group.lease;
    if (previous?.suspended && previous.streamId === reference.streamId && previous.active) {
      if (!previous.active.send({ kind: "resize", ...grid })) {
        this.#release(group, previous);
        return "unavailable";
      }
      previous.suspended = false;
      previous.receipt = randomUUID();
      group.generation = randomUUID();
      this.#replied.delete(group.key);
      this.#record(group.key, { holder, at: Date.now(), input: null });
      this.#publish(group);
      return { generation: group.generation, receipt: previous.receipt };
    }
    const lease: ControlLease = {
      streamId: reference.streamId,
      holder,
      receipt: randomUUID(),
      controller: new AbortController(),
    };
    // 先推进代次，再跨异步边界建立 active 流。旧流此刻起无法写入。
    group.generation = randomUUID();
    group.lease = lease;
    previous?.controller.abort();
    this.#publish(group);

    try {
      const { signal } = lease.controller;
      const terminal = observer.reference;
      const core = await findLiveTerminal(this.coreSessions, this.environmentId, terminal, signal);
      const active = await core.openActive(terminal.address, grid, signal);
      if (group.lease !== lease) return "conflict";
      lease.active = active;
      // 接管生效后才收回快速回复的持有：接管失败时它仍在。
      this.#replied.delete(group.key);
      void active.closed.then(() => this.#release(group, lease));
      this.#record(group.key, { holder, at: Date.now(), input: null });
      this.#publish(group);
      return { generation: group.generation, receipt: lease.receipt };
    } catch (error) {
      if (group.lease !== lease) return "conflict";
      this.#release(group, lease);
      if (!isTerminalUnavailable(error)) throw error;
      return "unavailable";
    }
  }

  /**
   * 预定尺寸（SIGO-299，ADR-0016 2026-12-03 修订）：后台挂着的窗格不算获得注意，但本机 core 的常挂终端在窗口
   * 几何稳定后按本设备的窗格尺寸改 PTY，让程序在看不见的地方重画（与 herdr-app 的 `fit_hidden_tabs` 同构）。
   * 租约建成即挂起：不收输入、控制状态仍是没人可输入；点开时再接管同尺寸即持有。别的流持有（含挂起）或
   * 快速回复留下的持有都不抢，回 conflict。
   */
  async presize(
    session: string,
    reference: ControlVersion,
    grid: TerminalGrid,
    holder: ControlHolder,
  ): Promise<ControlReceipt | "conflict" | "unavailable"> {
    const observer = this.#observers.get(reference.streamId);
    if (
      !observer ||
      observer.visible ||
      observer.session !== session ||
      observer.group.generation !== reference.generation
    )
      return "conflict";
    const { group } = observer;
    if (this.#replied.has(group.key)) return "conflict";
    const previous = group.lease;
    if (previous) {
      // 本流自己挂起的租约：照改尺寸；别人的（持有或挂起）不动。
      if (previous.streamId !== reference.streamId || !previous.active || !previous.suspended)
        return "conflict";
      if (previous.active.send({ kind: "resize", ...grid }))
        return { generation: group.generation, receipt: previous.receipt };
      this.#release(group, previous);
      return "unavailable";
    }
    const lease: ControlLease = {
      streamId: reference.streamId,
      holder,
      receipt: randomUUID(),
      controller: new AbortController(),
      suspended: true,
    };
    // 挂起的租约不改控制状态（没人可输入），代次不动，不用通知查看者。
    group.lease = lease;
    try {
      const { signal } = lease.controller;
      const terminal = observer.reference;
      const core = await findLiveTerminal(this.coreSessions, this.environmentId, terminal, signal);
      const active = await core.openActive(terminal.address, grid, signal);
      if (group.lease !== lease) return "conflict";
      lease.active = active;
      void active.closed.then(() => this.#release(group, lease));
      return { generation: group.generation, receipt: lease.receipt };
    } catch (error) {
      if (group.lease !== lease) return "conflict";
      this.#release(group, lease);
      if (!isTerminalUnavailable(error)) throw error;
      return "unavailable";
    }
  }

  /** 以这张回执改 PTY 尺寸（数据通道的 resize 记录）。 */
  resize(
    session: string,
    reference: ControlVersion & ControlReceipt,
    grid: TerminalGrid,
  ): "accepted" | "conflict" | "unavailable" | "unknown" {
    return this.#send(session, reference, { kind: "resize", ...grid });
  }

  /**
   * 本端持有、因标签转到后台而挂起的租约（ADR-0016 修订）：不收输入，PTY 仍按本端的窗格尺寸 resize，
   * 切回时不用再改尺寸。别人接管后租约换人，这里回 conflict。
   */
  resizeSuspended(
    session: string,
    reference: { streamId: string; receipt: string },
    grid: TerminalGrid,
  ): "accepted" | "conflict" {
    const observer = this.#observers.get(reference.streamId);
    const lease = observer?.group.lease;
    if (
      !observer ||
      observer.session !== session ||
      !lease?.active ||
      !lease.suspended ||
      lease.streamId !== reference.streamId ||
      lease.receipt !== reference.receipt
    )
      return "conflict";
    return lease.active.send({ kind: "resize", ...grid }) ? "accepted" : "conflict";
  }

  /** 以这张回执写入原始输入字节（数据通道的输入记录不经 base64，ADR-0028）。 */
  input(
    session: string,
    reference: ControlVersion & ControlReceipt,
    data: Uint8Array,
  ): "accepted" | "conflict" | "unavailable" | "unknown" {
    return this.#send(session, reference, { kind: "data", data });
  }

  #send(
    session: string,
    reference: ControlVersion & ControlReceipt,
    command: { kind: "data"; data: Uint8Array } | ({ kind: "resize" } & TerminalGrid),
  ): "accepted" | "conflict" | "unavailable" | "unknown" {
    const held = this.#heldLease(session, reference);
    if (!held) return "conflict";
    const { group, lease, active } = held;
    try {
      if (!active.send(command)) return "unavailable";
    } catch (error) {
      // 写已发出但回执丢失（SIGO-260）：结果未知，调用方不得自动重放。
      if (isWriteOutcomeUnknown(error)) return "unknown";
      return "unavailable";
    }
    if (command.kind === "data")
      this.#record(group.key, { holder: lease.holder, at: Date.now(), input: null });
    return "accepted";
  }

  /** 这条流以这张回执此刻持有输入权（未挂起）：数据通道收图片分片时核对，不写字节。 */
  holds(session: string, reference: ControlVersion & ControlReceipt): boolean {
    return this.#heldLease(session, reference) !== undefined;
  }

  /** 这条流以这张回执确实持有输入权（未挂起）时给出终端组与租约。 */
  #heldLease(session: string, reference: ControlVersion & ControlReceipt) {
    const group = this.#authorizedObserver(session, reference)?.group;
    const lease = group?.lease;
    if (
      !group ||
      !lease?.active ||
      lease.suspended ||
      lease.streamId !== reference.streamId ||
      lease.receipt !== reference.receipt
    )
      return undefined;
    return { group, lease, active: lease.active };
  }

  /**
   * 快速回复：以 `holder` 接管并把输入直接交给 core（不建 viewer，不改 PTY 尺寸）。输入送达后，
   * 经本实例持有的操作权被收回，所有查看者转为看到 `holder` 在操作，直到有人重新接管；
   * 送不到时持有者不变。调用方先核对请求仍有效。
   */
  async reply(
    reference: TerminalReference,
    holder: ControlHolder,
    input: QuickReplyInput,
    signal: AbortSignal,
  ): Promise<"sent" | "unavailable" | "unknown"> {
    try {
      const core = await findLiveTerminal(this.coreSessions, this.environmentId, reference, signal);
      await core.input(reference.address, coreInputOf(input), signal);
    } catch (error) {
      if (isWriteOutcomeUnknown(error)) return "unknown";
      if (!isTerminalUnavailable(error)) throw error;
      return "unavailable";
    }
    const key = targetKey(reference);
    this.#replied.set(key, holder);
    const group = this.#terminals.get(key);
    if (group?.lease) this.#release(group, group.lease);
    else if (group) {
      group.generation = randomUUID();
      this.#publish(group);
    }
    this.#record(key, { holder, at: Date.now(), input });
    return "sent";
  }

  /** 请求进入 blocked（`since`）之后经 Sigo 处理它的一方；之前的记录属于更早的请求，不算。 */
  handlerSince(target: TerminalTarget, since: number): InboxHandler | null {
    const record = this.#records.get(targetKey(target));
    return record && record.at >= since ? record : null;
  }

  /** 只保留仍在的终端的接管记录：终端结束后记录随之删除。 */
  retainRecords(live: Iterable<TerminalTarget>): void {
    const keep = new Set([...live].map(targetKey));
    for (const key of this.#records.keys()) if (!keep.has(key)) this.#records.delete(key);
  }

  #authorizedObserver(session: string, version: ControlVersion) {
    const observer = this.#observers.get(version.streamId);
    if (
      observer?.visible &&
      observer.session === session &&
      observer.group.generation === version.generation
    )
      return observer;
    return undefined;
  }

  #release(group: TerminalObservers, lease: ControlLease) {
    if (group.lease !== lease) return;
    delete group.lease;
    group.generation = randomUUID();
    lease.controller.abort();
    this.#publish(group);
  }

  #publish(group: TerminalObservers) {
    for (const streamId of group.streams)
      this.#observers.get(streamId)?.publish(this.#event(group, streamId));
  }

  /** 查看这个终端的各方，每个访问会话一项（按打开先后）。 */
  #localViewers(group: TerminalObservers, except?: string): Map<string, ControlHolder> {
    const viewers = new Map<string, ControlHolder>();
    for (const streamId of group.streams) {
      const observer = this.#observers.get(streamId);
      if (observer?.visible && observer.session !== except && !viewers.has(observer.session))
        viewers.set(observer.session, observer.viewer);
    }
    return viewers;
  }

  #event(group: TerminalObservers, streamId: string): TerminalControlEvent {
    const presence = this.#presence(group, streamId);
    return presence.length
      ? { ...this.#control(group, streamId), viewers: presence }
      : this.#control(group, streamId);
  }

  /** 收到事件的这条流以外，还在看这个终端的各方（每个访问会话一项）。 */
  #presence(group: TerminalObservers, streamId: string): ControlHolder[] {
    const session = this.#observers.get(streamId)?.session;
    return [...this.#localViewers(group, session).values()].slice(0, MAX_VIEWERS);
  }

  #control(group: TerminalObservers, streamId: string): TerminalControlEvent {
    const lease = group.lease;
    const observer = this.#observers.get(streamId);
    const visibilityRevision = observer?.visibilityRevision;
    const version = {
      kind: "control",
      streamId,
      generation: group.generation,
      ...(visibilityRevision && { visibilityRevision }),
    } as const;
    if (lease?.active && !lease.suspended)
      return lease.streamId === streamId
        ? { ...version, owner: "self" }
        : { ...version, owner: "other", holder: lease.holder };
    const replied = this.#replied.get(group.key);
    if (replied) return { ...version, owner: "other", holder: replied };
    return { ...version, owner: "none" };
  }

  #record(key: string, record: InboxHandler) {
    this.#records.delete(key);
    this.#records.set(key, record);
    if (this.#records.size > MAX_CONTROL_RECORDS) {
      const oldest = this.#records.keys().next();
      if (!oldest.done) this.#records.delete(oldest.value);
    }
  }
}

/** 终端或它所在的 core 此刻不可用（不在、已结束、连不上、协议错误、超时）；其余异常是缺陷，照常抛出。 */
function isTerminalUnavailable(error: unknown): boolean {
  return error instanceof TerminalUnavailable || isCoreFailure(error);
}
