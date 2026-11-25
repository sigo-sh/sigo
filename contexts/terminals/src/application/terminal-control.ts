import { randomUUID } from "node:crypto";

import type { CoreSessions } from "@sigo/environment/server";

import type {
  ControlHolder,
  ControlReceipt,
  ControlVersion,
  TerminalCommand,
  TerminalControlEvent,
  TerminalGrid,
  TerminalReference,
} from "../contract.ts";
import { findLiveTerminal } from "../infrastructure/core-directory.ts";

type ActiveViewer = Awaited<ReturnType<Awaited<ReturnType<typeof findLiveTerminal>>["openActive"]>>;

interface Observer {
  reference: TerminalReference;
  session: string;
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
}

function targetKey({ coreId, address }: TerminalTarget) {
  return JSON.stringify([coreId, address]);
}

const COMPUTER: ControlHolder = { kind: "computer" };

export class TerminalControl {
  readonly #observers = new Map<string, Observer>();
  readonly #terminals = new Map<string, TerminalObservers>();
  /** 环境本机直连 core 的桌面工作台正持有操作权的终端（由宿主通道告知）。 */
  readonly #computerHeld = new Set<string>();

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

  watch(reference: TerminalReference, session: string, publish: Observer["publish"]): () => void {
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
    this.#observers.set(streamId, { reference, session, group, publish });
    group.streams.add(streamId);
    publish(this.#event(group, streamId));
    return () => {
      this.#observers.delete(streamId);
      group.streams.delete(streamId);
      const lease = group.lease;
      if (lease?.streamId === streamId) this.#release(group, lease);
      if (!group.streams.size) this.#terminals.delete(key);
    };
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
    this.#computerHeld.delete(group.key);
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
      void active.closed.then(() => this.#release(group, lease));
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
    const lease = this.#authorizedObserver(session, reference)?.group.lease;
    if (
      !lease?.active ||
      lease.streamId !== reference.streamId ||
      lease.receipt !== reference.receipt
    )
      return "conflict";
    const payload =
      command.kind === "data"
        ? { kind: command.kind, data: Buffer.from(command.data, "base64") }
        : command;
    return lease.active.send(payload) ? "accepted" : "unavailable";
  }

  /**
   * 同机桌面工作台直连 core 接管（`held`）或放下某个终端。接管时收回经本实例持有的操作权，
   * 所有查看者转为看到「这台电脑」在操作；放下时若没有别人接手，回到无人操作。
   */
  setComputerControl(target: TerminalTarget, held: boolean): void {
    const key = targetKey(target);
    if (held === this.#computerHeld.has(key)) return;
    if (held) this.#computerHeld.add(key);
    else this.#computerHeld.delete(key);
    const group = this.#terminals.get(key);
    if (!group) return;
    if (held && group.lease) return this.#release(group, group.lease);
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
  }

  #event(group: TerminalObservers, streamId: string): TerminalControlEvent {
    const lease = group.lease;
    const version = { kind: "control", streamId, generation: group.generation } as const;
    if (lease?.active)
      return lease.streamId === streamId
        ? { ...version, owner: "self" }
        : { ...version, owner: "other", holder: lease.holder };
    if (this.#computerHeld.has(group.key)) return { ...version, owner: "other", holder: COMPUTER };
    return { ...version, owner: "none" };
  }
}
