import { randomUUID } from "node:crypto";

import type { CoreSessions } from "@sigo/environment/server";

import {
  MAX_VIEWERS,
  type ControlHolder,
  type ControlReceipt,
  type ControlVersion,
  type InboxHandler,
  type QuickReplyInput,
  type TerminalCommand,
  type TerminalControlEvent,
  type TerminalGrid,
  type TerminalReference,
} from "../contract.ts";
import { findLiveTerminal } from "../infrastructure/core-directory.ts";

type ActiveViewer = Awaited<ReturnType<Awaited<ReturnType<typeof findLiveTerminal>>["openActive"]>>;

interface Observer {
  reference: TerminalReference;
  session: string;
  /** 这条查看流在其他查看者那里显示的身份（在场投影）。 */
  viewer: ControlHolder;
  group: TerminalObservers;
  publish: (event: TerminalControlEvent) => void;
}

interface ControlLease {
  streamId: string;
  holder: ControlHolder;
  receipt: string;
  controller: AbortController;
  active?: ActiveViewer;
}

interface TerminalObservers {
  key: string;
  target: TerminalTarget;
  generation: string;
  streams: Set<string>;
  lease?: ControlLease;
  /** 上次通知 onLeaseChange 时本实例是否持有操作权。 */
  held: boolean;
}

/** 一个终端在环境里的位置（不含 environmentId：一个 TerminalControl 只服务一个环境）。 */
export interface TerminalTarget {
  coreId: string;
  address: string;
}

export interface TerminalControlOptions {
  /**
   * 本实例对某个终端的操作权生效或放下时调用。桌面工作台用它经宿主通道告诉同机 Companion，
   * 让经 Companion 查看的设备看到「这台电脑」接管。
   */
  onLeaseChange?: (target: TerminalTarget, held: boolean) => void;
  /**
   * 某台设备经本实例接管（含快速回复）或放下某个终端时调用，`holder` 为 null 是没有设备在操作了。
   * Companion 用它经宿主通道告诉同机桌面工作台，桌面的控制胶囊据此写出设备名。
   */
  onDeviceControl?: (target: TerminalTarget, holder: ControlHolder | null) => void;
  /** 有设备经本实例打开某个终端的查看流时调用（Companion 据此清掉指向它的接力）。 */
  onObserve?: (target: TerminalTarget) => void;
  /**
   * 经本实例查看某个终端的一方变了时调用（每个访问会话一项，空数组是没人在看了）。只含本实例自己的
   * 查看流，不含经 {@link TerminalControl.setRemoteViewers} 转来的：桌面宿主和同机 Companion 互相转告，
   * 各自的查看者合起来就是这台环境上的在场投影。
   */
  onViewersChange?: (target: TerminalTarget, viewers: ControlHolder[]) => void;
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
  /**
   * 不经本实例查看流持有操作权的一方：同机桌面工作台直连 core 接管（由宿主通道告知），
   * 或某台设备用快速回复接管。之后有人经本实例接管就清掉。
   */
  readonly #remote = new Map<string, ControlHolder>();
  /** 上次经 onDeviceControl 告知的设备持有者（按终端）；没有设备持有的终端不记。 */
  readonly #announced = new Map<string, string>();
  /** 每个终端最近一次经 Sigo 的接管或输入：谁、何时、快速回复发了什么。 */
  readonly #records = new Map<string, InboxHandler>();
  /** 不经本实例查看流、由同机另一方转告的查看者（桌面工作台 ↔ Companion），按终端。 */
  readonly #remoteViewers = new Map<string, ControlHolder[]>();
  /** 上次经 onViewersChange 告知的本实例查看者（按终端），没人在看的终端不记。 */
  readonly #announcedViewers = new Map<string, string>();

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
  ): () => void {
    const key = targetKey(reference);
    const group = this.#terminals.get(key) ?? {
      key,
      target: { coreId: reference.coreId, address: reference.address },
      generation: randomUUID(),
      streams: new Set<string>(),
      held: false,
    };
    const streamId = randomUUID();
    this.#terminals.set(key, group);
    this.#observers.set(streamId, { reference, session, viewer, group, publish });
    group.streams.add(streamId);
    // 新流拿到当前状态；已在看的流的在场投影多了这一方（版本不变，进行中的接管不受影响）。
    this.#publish(group);
    this.options.onObserve?.(group.target);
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
   * 同机另一方（桌面工作台或 Companion）告知它那边正在查看某个终端的一方；空数组是那边没人在看了。
   * 本实例的查看者在在场投影里看到它们。
   */
  setRemoteViewers(target: TerminalTarget, viewers: readonly ControlHolder[]): void {
    const key = targetKey(target);
    const next = viewers.slice(0, MAX_VIEWERS);
    if (JSON.stringify(this.#remoteViewers.get(key) ?? []) === JSON.stringify(next)) return;
    if (next.length) this.#remoteViewers.set(key, next);
    else this.#remoteViewers.delete(key);
    const group = this.#terminals.get(key);
    if (group) this.#publish(group);
  }

  /** 是否有设备正经这个实例打开着该终端的查看流（手机退到后台时会关掉查看流）。 */
  isObserved(target: TerminalTarget): boolean {
    return (this.#terminals.get(targetKey(target))?.streams.size ?? 0) > 0;
  }

  /**
   * `holder` 是接管方在其他查看者那里显示的身份。接管同时收回「这台电脑」的操作权：
   * 之后桌面工作台再发输入不再改变这里的状态，直到它重新接管。
   */
  async take(
    session: string,
    reference: ControlVersion,
    grid: TerminalGrid,
    holder: ControlHolder,
  ): Promise<ControlReceipt | "conflict" | "unavailable"> {
    const observer = this.#authorizedObserver(session, reference);
    if (!observer || (observer.group.lease && !observer.group.lease.active)) return "conflict";
    const { group } = observer;
    const previous = group.lease;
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
      // 接管生效后才收回「这台电脑」或快速回复的持有：接管失败时它们仍在，桌面不会重发。
      this.#remote.delete(group.key);
      void active.closed.then(() => this.#release(group, lease));
      this.#record(group.key, { holder, at: Date.now(), input: null });
      this.#publish(group);
      return { generation: group.generation, receipt: lease.receipt };
    } catch {
      if (group.lease !== lease) return "conflict";
      this.#release(group, lease);
      return "unavailable";
    }
  }

  write(
    session: string,
    reference: ControlVersion & ControlReceipt,
    command: TerminalCommand,
  ): "accepted" | "conflict" | "unavailable" {
    const group = this.#authorizedObserver(session, reference)?.group;
    const lease = group?.lease;
    if (
      !group ||
      !lease?.active ||
      lease.streamId !== reference.streamId ||
      lease.receipt !== reference.receipt
    )
      return "conflict";
    const payload =
      command.kind === "data"
        ? { kind: command.kind, data: Buffer.from(command.data, "base64") }
        : command;
    if (!lease.active.send(payload)) return "unavailable";
    if (command.kind === "data")
      this.#record(group.key, { holder: lease.holder, at: Date.now(), input: null });
    return "accepted";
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
  ): Promise<"sent" | "unavailable"> {
    try {
      const core = await findLiveTerminal(this.coreSessions, this.environmentId, reference, signal);
      await core.input(reference.address, coreInputOf(input), signal);
    } catch {
      return "unavailable";
    }
    const key = targetKey(reference);
    this.#remote.set(key, holder);
    const group = this.#terminals.get(key);
    if (group?.lease) this.#release(group, group.lease);
    else if (group) {
      group.generation = randomUUID();
      this.#publish(group);
    } else this.#announce(key, reference);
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

  /**
   * 同机桌面工作台直连 core 接管（`held`）或放下某个终端。接管时收回经本实例持有的操作权，
   * 所有查看者转为看到「这台电脑」在操作；放下时若没有别人接手，回到无人操作。
   */
  setComputerControl(target: TerminalTarget, held: boolean): void {
    const key = targetKey(target);
    const computerHeld = this.#remote.get(key)?.kind === "computer";
    if (held === computerHeld) return;
    if (held) {
      this.#remote.set(key, COMPUTER);
      this.#record(key, { holder: COMPUTER, at: Date.now(), input: null });
    } else this.#remote.delete(key);
    const group = this.#terminals.get(key);
    // 没有查看流时也要告知：否则 #announced 停在旧设备，同一台设备再次快速回复时会被当成没变。
    if (!group) return this.#announce(key, target);
    if (held && group.lease) return this.#release(group, group.lease);
    if (group.lease?.active) return;
    group.generation = randomUUID();
    this.#publish(group);
  }

  /**
   * 同机 Companion 告知某台设备接管（`holder`）或放下（null）了某个终端：设备接管时收回本实例的操作权，
   * 查看者看到这台设备在操作；放下时若仍是设备在持有，回到无人操作。
   */
  setDeviceControl(target: TerminalTarget, holder: ControlHolder | null): void {
    const key = targetKey(target);
    const current = this.#remote.get(key);
    if (holder) {
      if (current && JSON.stringify(current) === JSON.stringify(holder)) return;
      this.#remote.set(key, holder);
    } else {
      if (current?.kind !== "device") return;
      this.#remote.delete(key);
    }
    const group = this.#terminals.get(key);
    if (!group) return this.#announce(key, target);
    if (holder && group.lease) return this.#release(group, group.lease);
    if (group.lease?.active) return;
    group.generation = randomUUID();
    this.#publish(group);
  }

  #authorizedObserver(session: string, version: ControlVersion) {
    const observer = this.#observers.get(version.streamId);
    if (observer?.session === session && observer.group.generation === version.generation)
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
    for (const streamId of group.streams) {
      this.#observers.get(streamId)?.publish(this.#event(group, streamId));
    }
    const held = !!group.lease?.active;
    if (held !== group.held) {
      group.held = held;
      this.options.onLeaseChange?.(group.target, held);
    }
    this.#announce(group.key, group.target);
    this.#announceViewers(group);
  }

  /** 本实例查看这个终端的各方，每个访问会话一项（按打开先后）。 */
  #localViewers(group: TerminalObservers, except?: string): Map<string, ControlHolder> {
    const viewers = new Map<string, ControlHolder>();
    for (const streamId of group.streams) {
      const observer = this.#observers.get(streamId);
      if (observer && observer.session !== except && !viewers.has(observer.session))
        viewers.set(observer.session, observer.viewer);
    }
    return viewers;
  }

  /** 本实例的查看者变了才告知同机另一方。 */
  #announceViewers(group: TerminalObservers) {
    if (!this.options.onViewersChange) return;
    const viewers = [...this.#localViewers(group).values()].slice(0, MAX_VIEWERS);
    const announced = viewers.length ? JSON.stringify(viewers) : undefined;
    if (this.#announcedViewers.get(group.key) === announced) return;
    if (announced) this.#announcedViewers.set(group.key, announced);
    else this.#announcedViewers.delete(group.key);
    this.options.onViewersChange(
      { coreId: group.target.coreId, address: group.target.address },
      viewers,
    );
  }

  /** 设备持有者变了才告知：经本实例接管生效的设备，或快速回复后留下的设备。 */
  #announce(key: string, target: TerminalTarget) {
    if (!this.options.onDeviceControl) return;
    const lease = this.#terminals.get(key)?.lease;
    const holder = lease?.active ? lease.holder : this.#remote.get(key);
    const device = holder?.kind === "device" ? holder : null;
    const announced = device ? JSON.stringify(device) : undefined;
    if (this.#announced.get(key) === announced) return;
    if (announced) this.#announced.set(key, announced);
    else this.#announced.delete(key);
    this.options.onDeviceControl({ coreId: target.coreId, address: target.address }, device);
  }

  #event(group: TerminalObservers, streamId: string): TerminalControlEvent {
    const presence = this.#presence(group, streamId);
    return presence.length
      ? { ...this.#control(group, streamId), viewers: presence }
      : this.#control(group, streamId);
  }

  /** 收到事件的这条流以外，还在看这个终端的各方：本实例的其他会话，加上同机另一方转告的。 */
  #presence(group: TerminalObservers, streamId: string): ControlHolder[] {
    const session = this.#observers.get(streamId)?.session;
    const local = [...this.#localViewers(group, session).values()];
    return [...local, ...(this.#remoteViewers.get(group.key) ?? [])].slice(0, MAX_VIEWERS);
  }

  #control(group: TerminalObservers, streamId: string): TerminalControlEvent {
    const lease = group.lease;
    const version = { kind: "control", streamId, generation: group.generation } as const;
    if (lease?.active)
      return lease.streamId === streamId
        ? { ...version, owner: "self" }
        : { ...version, owner: "other", holder: lease.holder };
    const remote = this.#remote.get(group.key);
    if (remote) return { ...version, owner: "other", holder: remote };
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
