import type { CoreMachine } from "@sigo/environment/contract";
import type {
  CoreFeed,
  CoreRawTerminal,
  CoreSession,
  CoreSessions,
  EnvironmentProjection,
  EnvironmentTerminalDelta,
} from "@sigo/environment/server";
import { z } from "zod";

import {
  coreTerminalSchema,
  projectInbox,
  type CoreTerminal,
  type CoreTerminals,
  type InboxProjectionOrigin,
  type ProjectedInbox,
} from "./core-inbox.ts";

/** 回退模式下重新解析 socket 来源的间隔（仅当未启用共享 EnvironmentProjection 时使用）。 */
const SOCKET_RESCAN_MS = 5000;
const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 5000;

/** 这些事件不影响 Inbox 字段，不必补读。 */
const IGNORED_EVENTS = new Set(["doc", "size"]);

/** 这些增量事件已由共享投影携带最新字段，无需额外发 terminal.get。 */
const DIRECT_DELTA_EVENTS = new Set([
  "title",
  "labels",
  "foreground",
  "finished",
  "exited",
  "restarted",
  "supplement",
]);

const snapshotSchema = z.array(coreTerminalSchema);

function wait(ms: number | undefined, signal: AbortSignal, wake?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const signals = wake ? [signal, wake] : [signal];
    // 等待开始前已经被叫醒（例如解析 socket 期间有人 refresh）：已 abort 的 signal 不会再触发事件。
    if (signals.some(({ aborted }) => aborted)) return resolve();
    const timer = ms === undefined ? undefined : setTimeout(done, ms);
    function done() {
      if (timer !== undefined) clearTimeout(timer);
      for (const each of signals) each.removeEventListener("abort", done);
      resolve();
    }
    for (const each of signals) each.addEventListener("abort", done, { once: true });
  });
}

interface FollowedCore extends Omit<CoreTerminals, "terminals"> {
  terminals: Map<string, CoreTerminal>;
}

interface SharedHostCore {
  localCoreId: string;
  localCoreName: string | null;
  generation: number;
  seq: number;
  terminals: Map<string, { terminal: CoreTerminal; seq: number }>;
  deletedSeq: Map<string, number>;
  machines: CoreMachine[];
  dirty: Map<string, { generation: number; seq: number }>;
  refreshing: boolean;
  refreshController: AbortController;
}

interface PlacementWatcher {
  controller: AbortController;
  placed: ReadonlySet<string>;
}

/**
 * 订阅身份：本机 core 只看 coreId；`hc machine` 远端还要带上本机对它的称呼、状态和提供它的本机 core。
 * 机器改名后旧 follower 的 `machine/` 前缀匹配不到新地址（SIGO-200 review L3）；
 * 同一机器从 core A 换到 core B 提供时路由也变了，必须重建，否则订阅停在旧快照、Inbox 整批消失
 * （SIGO-195 review C1）。
 */
type WatchPlacements = (
  session: CoreSession,
  signal: AbortSignal,
) => AsyncIterable<ReadonlySet<string>>;

function targetKey(session: {
  coreId: string;
  machine?: { sourceCoreId: string; name: string; state: string } | undefined;
}): string {
  return [
    session.coreId,
    session.machine?.sourceCoreId ?? "",
    session.machine?.name ?? "",
    session.machine?.state ?? "",
  ].join("\u0000");
}

function parseRawTerminal(raw: CoreRawTerminal): CoreTerminal | undefined {
  const parsed = coreTerminalSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** 合并增量/补读终端事实：保留已补读出的更完整 Agent 状态字段，同时合入最新目录/标签/前台字段。 */
function mergeTerminalFacts(
  existing: CoreTerminal | undefined,
  incoming: CoreTerminal,
): CoreTerminal {
  if (!existing) return incoming;
  const keepAgent = existing.reported && !incoming.reported;
  return {
    ...incoming,
    ...(keepAgent && {
      reported: existing.reported,
      status: existing.status,
      status_ms: existing.status_ms,
      turn: existing.turn,
      created_ms: existing.created_ms,
      parent: existing.parent,
    }),
    ...(incoming.labels === undefined && existing.labels !== undefined
      ? { labels: existing.labels }
      : {}),
  };
}

/**
 * Agent 投影：优先直接订阅 `EnvironmentProjection` 共享事件源（SIGO-261），零额外 `events.subscribe` 连接、
 * 零稳态 5 秒 `terminal.list` 轮询；无共享投影时兼容旧 `session.follow` 回退路径。
 * 收到 `missed` 或重连时整体换成新快照并标明 `origin`（`"snapshot"` / `"missed"` / `"event"`），
 * 事件里缺的字段（如 `status_ms`）经共享会话按需补读 `terminal.get` 且严格防覆盖与防复活。
 */
export class AgentProjection {
  readonly #coreSessions: CoreSessions;
  readonly #environmentId: string;
  readonly #cores = new Map<string, FollowedCore>();
  readonly #hosts = new Map<string, SharedHostCore>();
  readonly #placements = new Map<string, PlacementWatcher>();
  readonly #listeners = new Set<() => void>();
  #projected: ProjectedInbox | undefined;
  #rescan = new AbortController();
  readonly #watchPlacements: WatchPlacements | undefined;

  constructor(
    coreSessions: CoreSessions,
    environmentId: string,
    watchPlacements?: WatchPlacements,
  ) {
    this.#coreSessions = coreSessions;
    this.#environmentId = environmentId;
    this.#watchPlacements = watchPlacements;
  }

  /** 当前投影；还没有任何 core 连上时为 undefined。 */
  current(): ProjectedInbox | undefined {
    return this.#projected;
  }

  /**
   * 这个 core 上各终端的 cwd（地址 → cwd），仓库投影按它推出 Space 所在仓库。
   * live 优先用前台 cwd；没有前台进程和已结束的终端退回目录/事实里的 `cwd`（SIGO-195 review C3）：
   * Herdr/rodeo 建的 Space 没有 folder，终端退出后仍要能算出落点，否则整个 core 的排序写回一直停摆。
   */
  cwds(coreId: string): ReadonlyMap<string, string> {
    const cwds = new Map<string, string>();
    for (const core of this.#cores.values()) {
      if (core.coreId !== coreId) continue;
      for (const terminal of core.terminals.values()) {
        const cwd =
          terminal.state === "live" ? (terminal.foreground?.cwd ?? terminal.cwd) : terminal.cwd;
        if (cwd) cwds.set(terminal.address, cwd);
      }
    }
    return cwds;
  }

  /** 投影每次变化后调用 listener；返回取消订阅。 */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** 立即重新解析 socket 来源（例如换了 core）。 */
  refresh(): void {
    this.#rescan.abort();
  }

  async run(signal: AbortSignal): Promise<void> {
    const projection = this.#coreSessions.projection;
    if (projection) {
      await this.#runShared(projection, signal);
      return;
    }
    await this.#runLegacy(signal);
  }

  async #runShared(projection: EnvironmentProjection, signal: AbortSignal): Promise<void> {
    const unsubscribe = projection.subscribeDeltas((delta) => {
      if (signal.aborted) return;
      this.#applySharedDelta(projection, delta, signal);
    });
    try {
      for (const existing of projection.currentDeltas()) {
        if (signal.aborted) break;
        this.#applySharedDelta(projection, existing, signal);
      }
      let delay = RETRY_MIN_MS;
      while (!signal.aborted) {
        const wake = (this.#rescan = new AbortController()).signal;
        if (this.#hosts.size === 0) {
          try {
            await projection.ensureReady(signal);
            delay = RETRY_MIN_MS;
            if (this.#hosts.size === 0) {
              for (const existing of projection.currentDeltas()) {
                this.#applySharedDelta(projection, existing, signal);
              }
            }
          } catch {
            if (signal.aborted) break;
            await wait(delay, signal, wake);
            delay = wake.aborted ? RETRY_MIN_MS : Math.min(delay * 2, RETRY_MAX_MS);
            continue;
          }
        }
        // 共享事件源已就绪：零稳态轮询，仅在外部调用 refresh()（如换 core）或停止时唤醒。
        await wait(undefined, signal, wake);
        if (wake.aborted && !signal.aborted) {
          delay = RETRY_MIN_MS;
          try {
            await projection.ensureReady(signal);
          } catch {
            // 新来源暂时不可达时回到退避重试循环。
          }
        }
      }
    } finally {
      unsubscribe();
      for (const host of this.#hosts.values()) host.refreshController.abort();
      this.#hosts.clear();
      for (const watcher of this.#placements.values()) watcher.controller.abort();
      this.#placements.clear();
    }
  }

  #applySharedDelta(
    projection: EnvironmentProjection,
    delta: EnvironmentTerminalDelta,
    signal: AbortSignal,
  ): void {
    if (delta.removed) {
      const existing = this.#hosts.get(delta.coreId);
      if (!existing) return;
      existing.refreshController.abort();
      this.#hosts.delete(delta.coreId);
      this.#rebuildSharedCores(signal);
      this.#publish("snapshot");
      return;
    }

    if (delta.origin === "snapshot" || delta.origin === "missed") {
      this.#applySharedSnapshot(delta, signal);
      return;
    }

    const host = this.#hosts.get(delta.coreId);
    if (!host || delta.generation !== host.generation) return;
    if (delta.eventType && IGNORED_EVENTS.has(delta.eventType)) return;
    const address = delta.changedAddress;
    if (!address) return;
    host.seq = Math.max(host.seq, delta.seq);

    if (delta.eventType === "removed") {
      host.deletedSeq.set(address, delta.seq);
      host.dirty.delete(address);
      if (host.terminals.delete(address)) {
        this.#rebuildSharedCores(signal);
        this.#publish("event");
      }
      return;
    }

    if (delta.eventType === "created") {
      const tombstone = host.deletedSeq.get(address);
      if (tombstone !== undefined && tombstone >= delta.seq) return;
      const raw = delta.terminals.get(address);
      const parsed = raw ? parseRawTerminal(raw) : undefined;
      if (parsed) {
        host.terminals.set(address, { terminal: parsed, seq: delta.seq });
        this.#rebuildSharedCores(signal);
        this.#publish("event");
        return;
      }
      host.dirty.set(address, { generation: host.generation, seq: delta.seq });
      void this.#drainDirty(projection, host, signal);
      return;
    }

    if (delta.eventType && DIRECT_DELTA_EVENTS.has(delta.eventType)) {
      const raw = delta.terminals.get(address);
      const parsed = raw ? parseRawTerminal(raw) : undefined;
      if (parsed) {
        const existing = host.terminals.get(address);
        host.terminals.set(address, {
          terminal: mergeTerminalFacts(existing?.terminal, parsed),
          seq: delta.seq,
        });
        this.#rebuildSharedCores(signal);
        this.#publish("event");
        return;
      }
    }

    // status / turn / keep / lost 等：经共享会话按需补读 terminal.get（补齐 status_ms 等字段）。
    host.dirty.set(address, { generation: host.generation, seq: delta.seq });
    void this.#drainDirty(projection, host, signal);
  }

  #applySharedSnapshot(delta: EnvironmentTerminalDelta, signal: AbortSignal): void {
    let host = this.#hosts.get(delta.coreId);

    if (!host || host.generation !== delta.generation || delta.origin === "missed") {
      host?.refreshController.abort();
      host = {
        localCoreId: delta.coreId,
        localCoreName: delta.coreName,
        generation: delta.generation,
        seq: delta.seq,
        terminals: new Map(),
        deletedSeq: new Map(),
        machines: delta.machines ? [...delta.machines] : [],
        dirty: new Map(),
        refreshing: false,
        refreshController: new AbortController(),
      };
      for (const [address, raw] of delta.terminals) {
        const parsed = parseRawTerminal(raw);
        if (parsed) host.terminals.set(address, { terminal: parsed, seq: delta.seq });
      }
      this.#hosts.set(delta.coreId, host);
    } else {
      host.localCoreName = delta.coreName;
      host.seq = Math.max(host.seq, delta.seq);
      if (delta.machines) host.machines = [...delta.machines];
      for (const [address, raw] of delta.terminals) {
        const tombstone = host.deletedSeq.get(address);
        if (tombstone !== undefined && tombstone > delta.seq) continue;
        const existing = host.terminals.get(address);
        if (existing && existing.seq > delta.seq) continue;
        const parsed = parseRawTerminal(raw);
        if (!parsed) continue;
        host.terminals.set(address, {
          terminal: mergeTerminalFacts(existing?.terminal, parsed),
          seq: existing?.seq ?? delta.seq,
        });
      }
    }

    this.#rebuildSharedCores(signal);
    this.#publish(delta.origin);
  }

  async #drainDirty(
    projection: EnvironmentProjection,
    host: SharedHostCore,
    signal: AbortSignal,
  ): Promise<void> {
    if (host.refreshing) return;
    host.refreshing = true;
    const localSignal = AbortSignal.any([signal, host.refreshController.signal]);
    try {
      for (let next = host.dirty.entries().next(); !next.done; next = host.dirty.entries().next()) {
        if (localSignal.aborted || this.#hosts.get(host.localCoreId) !== host) return;
        const [address, ticket] = next.value;
        host.dirty.delete(address);
        if (ticket.generation !== host.generation) continue;
        let raw: unknown;
        try {
          raw = await projection.readTerminal(host.localCoreId, address, localSignal);
        } catch {
          // 单终端补读失败绝不杀掉共享事件订阅；保留现有投影等待下次事件或重同步收敛。
          continue;
        }
        if (
          localSignal.aborted ||
          this.#hosts.get(host.localCoreId) !== host ||
          host.generation !== ticket.generation
        ) {
          continue;
        }
        // 删除墓碑与并发序号检查：防止迟到的 terminal.get 复活已删终端或覆盖更新事件。
        const tombstone = host.deletedSeq.get(address);
        if (tombstone !== undefined && tombstone > ticket.seq) continue;
        const existing = host.terminals.get(address);
        if (existing && existing.seq > ticket.seq) continue;

        if (raw === undefined) {
          if (host.terminals.delete(address)) {
            this.#rebuildSharedCores(signal);
            this.#publish("event");
          }
          continue;
        }
        const parsed = coreTerminalSchema.safeParse(raw);
        if (!parsed.success) continue;
        host.terminals.set(address, {
          terminal: { ...parsed.data, address },
          seq: existing?.seq ?? ticket.seq,
        });
        this.#rebuildSharedCores(signal);
        this.#publish("event");
      }
    } finally {
      host.refreshing = false;
      if (
        host.dirty.size > 0 &&
        !localSignal.aborted &&
        this.#hosts.get(host.localCoreId) === host
      ) {
        void this.#drainDirty(projection, host, signal);
      }
    }
  }

  #rebuildSharedCores(signal: AbortSignal): void {
    const nextCores = new Map<string, FollowedCore>();
    const activePlacementKeys = new Set<string>();
    const seenIds = new Set<string>();

    for (const host of this.#hosts.values()) {
      if (seenIds.has(host.localCoreId)) continue;
      seenIds.add(host.localCoreId);
      const localTerminals = new Map<string, CoreTerminal>();
      for (const [address, { terminal }] of host.terminals) {
        if (address.includes("/")) continue;
        localTerminals.set(address, terminal);
      }
      const key = targetKey({ coreId: host.localCoreId });
      activePlacementKeys.add(key);
      const placed = this.#ensurePlacementWatcher(key, host.localCoreId, signal);
      nextCores.set(key, {
        coreId: host.localCoreId,
        ...(host.localCoreName && { coreName: host.localCoreName }),
        ...(placed && { placed }),
        terminals: localTerminals,
      });
    }

    type MachineCandidate = {
      order: number;
      sourceCoreId: string;
      machine: CoreMachine;
      terminals: Map<string, CoreTerminal>;
    };
    const candidates: MachineCandidate[] = [];
    let order = 0;
    for (const host of this.#hosts.values()) {
      for (const machine of host.machines) {
        if (!machine.name || machine.name.includes("/")) continue;
        const prefix = `${machine.name}/`;
        const terminals = new Map<string, CoreTerminal>();
        for (const [address, { terminal }] of host.terminals) {
          if (!address.startsWith(prefix)) continue;
          const stripped = address.slice(prefix.length);
          terminals.set(stripped, { ...terminal, address: stripped });
        }
        candidates.push({ order: order++, sourceCoreId: host.localCoreId, machine, terminals });
      }
    }
    const rank = (candidate: MachineCandidate) =>
      (candidate.machine.state === "connected" ? 0 : 2) + (candidate.terminals.size ? 0 : 1);
    const chosen = new Map<string, MachineCandidate>();
    for (const candidate of candidates) {
      const current = chosen.get(candidate.machine.id);
      if (!current || rank(candidate) < rank(current)) chosen.set(candidate.machine.id, candidate);
    }

    for (const candidate of [...chosen.values()].sort((a, b) => a.order - b.order)) {
      if (seenIds.has(candidate.machine.id)) continue;
      seenIds.add(candidate.machine.id);
      const key = targetKey({
        coreId: candidate.machine.id,
        machine: {
          sourceCoreId: candidate.sourceCoreId,
          name: candidate.machine.name,
          state: candidate.machine.state,
        },
      });
      activePlacementKeys.add(key);
      const placed = this.#ensurePlacementWatcher(key, candidate.machine.id, signal);
      nextCores.set(key, {
        coreId: candidate.machine.id,
        ...(placed && { placed }),
        machine: {
          name: candidate.machine.name,
          host: candidate.machine.host,
          sourceCoreId: candidate.sourceCoreId,
        },
        terminals: candidate.terminals,
      });
    }

    for (const [key, watcher] of this.#placements) {
      if (activePlacementKeys.has(key)) continue;
      watcher.controller.abort();
      this.#placements.delete(key);
    }

    this.#cores.clear();
    for (const [key, core] of nextCores) {
      this.#cores.set(key, core);
    }
  }

  #ensurePlacementWatcher(
    key: string,
    coreId: string,
    signal: AbortSignal,
  ): ReadonlySet<string> | undefined {
    if (!this.#watchPlacements) return undefined;
    const existing = this.#placements.get(key);
    if (existing) return existing.placed;
    const controller = new AbortController();
    const watcher: PlacementWatcher = { controller, placed: new Set() };
    this.#placements.set(key, watcher);
    const localSignal = AbortSignal.any([signal, controller.signal]);
    const watchPlacements = this.#watchPlacements;
    void (async () => {
      try {
        const session = await this.#coreSessions.find(coreId, localSignal);
        if (!session || localSignal.aborted || this.#placements.get(key) !== watcher) return;
        for await (const next of watchPlacements(session, localSignal)) {
          if (localSignal.aborted || this.#placements.get(key) !== watcher) return;
          watcher.placed = next;
          const core = this.#cores.get(key);
          if (core) {
            core.placed = next;
            // 布局窗格归属变化只更新 detached 展示，不属于新 Agent 状态事件。
            this.#publish("snapshot");
          }
        }
      } catch {
        // 布局归属监听结束不影响终端事实投影。
      }
    })();
    return watcher.placed;
  }

  async #runLegacy(signal: AbortSignal): Promise<void> {
    const followers = new Map<string, AbortController>();
    try {
      while (!signal.aborted) {
        const wake = (this.#rescan = new AbortController()).signal;
        let sessions: CoreSession[] | undefined;
        try {
          sessions = await this.#coreSessions.list(signal);
        } catch {
          // 来源暂时解析不了（例如 HC_SOCKET 非法）时保留现有订阅，下轮再试。
        }
        if (sessions) {
          const keys = new Set(sessions.map(targetKey));
          for (const [key, follower] of followers) {
            if (keys.has(key)) continue;
            follower.abort();
            followers.delete(key);
            this.#drop(key);
          }
          for (const session of sessions) {
            const key = targetKey(session);
            if (followers.has(key)) continue;
            const follower = new AbortController();
            followers.set(key, follower);
            void this.#follow(session, AbortSignal.any([signal, follower.signal]));
          }
        }
        await wait(SOCKET_RESCAN_MS, signal, wake);
      }
    } finally {
      for (const follower of followers.values()) follower.abort();
    }
  }

  async #follow(session: CoreSession, signal: AbortSignal): Promise<void> {
    const key = targetKey(session);
    let delay = RETRY_MIN_MS;
    while (!signal.aborted) {
      const subscription = new AbortController();
      const local = AbortSignal.any([signal, subscription.signal]);
      try {
        const feed = await session.follow(local);
        delay = RETRY_MIN_MS;
        await this.#consume(key, session, feed, subscription, local);
      } catch {
        // 订阅被打断或 core 重启：丢掉这个目标的事实，重连后从新快照恢复。
      } finally {
        subscription.abort();
      }
      this.#drop(key);
      await wait(delay, signal);
      delay = Math.min(delay * 2, RETRY_MAX_MS);
    }
  }

  async #consume(
    key: string,
    session: CoreSession,
    feed: CoreFeed,
    subscription: AbortController,
    signal: AbortSignal,
  ): Promise<void> {
    let seq = 0;
    let generation = 0;
    let core: FollowedCore | undefined;
    let placed: ReadonlySet<string> | undefined = this.#watchPlacements && new Set();
    const watch = this.#watchPlacements?.(session, signal);
    if (watch) {
      void (async () => {
        for await (const next of watch) {
          if (signal.aborted) return;
          placed = next;
          if (core) {
            core.placed = next;
            this.#publish("snapshot");
          }
        }
      })().catch(() => {
        if (!signal.aborted) subscription.abort();
      });
    }
    const dirty = new Set<string>();
    let refreshing = false;

    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        for (let next = dirty.values().next(); !next.done; next = dirty.values().next()) {
          const address = next.value;
          dirty.delete(address);
          const started = generation;
          const raw = await feed.terminal(address, signal);
          if (started !== generation || !core) continue;
          if (raw === undefined) core.terminals.delete(address);
          else core.terminals.set(address, coreTerminalSchema.parse(raw));
          this.#publish("event");
        }
      } catch {
        // 补读失败时整条订阅重来，避免投影停在半新半旧的状态。
        subscription.abort();
      } finally {
        refreshing = false;
      }
    };

    for await (const message of feed.messages) {
      if (message.kind === "snapshot") {
        const origin: InboxProjectionOrigin = generation === 0 ? "snapshot" : "missed";
        seq = message.seq;
        generation += 1;
        dirty.clear();
        core = {
          coreId: feed.coreId,
          coreName: session.coreName,
          ...(placed && { placed }),
          ...(session.machine && { machine: session.machine }),
          terminals: new Map(
            snapshotSchema.parse(message.terminals).map((terminal) => [terminal.address, terminal]),
          ),
        };
        this.#cores.set(key, core);
        this.#publish(origin);
        continue;
      }
      // 新快照之后，只认 seq 更大的事件。
      if (message.seq <= seq || !core) continue;
      seq = message.seq;
      if (IGNORED_EVENTS.has(message.type) || !message.terminal) continue;
      if (message.type === "created") {
        const terminal = coreTerminalSchema.parse(message.data);
        core.terminals.set(terminal.address, terminal);
        this.#publish("event");
      } else if (message.type === "removed") {
        dirty.delete(message.terminal);
        if (core.terminals.delete(message.terminal)) this.#publish("event");
      } else {
        dirty.add(message.terminal);
        void refresh();
      }
    }
    throw new Error("Core subscription ended.");
  }

  #drop(key: string) {
    if (this.#cores.delete(key)) this.#publish("snapshot");
  }

  #publish(origin: InboxProjectionOrigin) {
    const cores: CoreTerminals[] = [];
    for (const { coreId, coreName, machine, placed, terminals } of this.#cores.values()) {
      cores.push({
        coreId,
        coreName,
        terminals: terminals.values(),
        ...(machine && { machine }),
        ...(placed && { placed }),
      });
    }
    this.#projected = cores.length ? projectInbox(this.#environmentId, cores, origin) : undefined;
    for (const listener of this.#listeners) listener();
  }
}
