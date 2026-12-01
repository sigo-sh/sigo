import type { CoreFeed, CoreSession, CoreSessions } from "@sigo/environment/server";
import { z } from "zod";

import {
  coreTerminalSchema,
  projectInbox,
  type CoreTerminal,
  type CoreTerminals,
  type ProjectedInbox,
} from "./core-inbox.ts";

/** 重新解析 socket 来源的间隔：只发现新出现或消失的 core，不读终端状态。 */
const SOCKET_RESCAN_MS = 5000;
const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 5000;

/** 这些事件不影响 Inbox 字段，不必补读。 */
const IGNORED_EVENTS = new Set(["doc", "size"]);

const snapshotSchema = z.array(coreTerminalSchema);

function wait(ms: number, signal: AbortSignal, wake?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const signals = wake ? [signal, wake] : [signal];
    // 等待开始前已经被叫醒（例如解析 socket 期间有人 refresh）：已 abort 的 signal 不会再触发事件。
    if (signals.some(({ aborted }) => aborted)) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      for (const each of signals) each.removeEventListener("abort", done);
      resolve();
    }
    for (const each of signals) each.addEventListener("abort", done, { once: true });
  });
}

interface FollowedCore extends Omit<CoreTerminals, "terminals"> {
  terminals: Map<string, CoreTerminal>;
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

function targetKey(session: Pick<CoreSession, "coreId" | "machine">): string {
  return [
    session.coreId,
    session.machine?.sourceCoreId ?? "",
    session.machine?.name ?? "",
    session.machine?.state ?? "",
  ].join("\u0000");
}

/**
 * Agent 投影：对每个 core 订阅 `events.subscribe`，用快照加增量维护终端事实，
 * 收到 `missed` 或重连时整体换成新快照，不残留旧条目。事件里缺的字段（如 `status_ms`）
 * 按地址补读 `terminal.get`，因此条目与 `hc get` 逐字段一致。
 */
export class AgentProjection {
  readonly #coreSessions: CoreSessions;
  readonly #environmentId: string;
  readonly #cores = new Map<string, FollowedCore>();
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
            this.#publish();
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
          this.#publish();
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
        this.#publish();
        continue;
      }
      // 新快照之后，只认 seq 更大的事件。
      if (message.seq <= seq || !core) continue;
      seq = message.seq;
      if (IGNORED_EVENTS.has(message.type) || !message.terminal) continue;
      if (message.type === "created") {
        const terminal = coreTerminalSchema.parse(message.data);
        core.terminals.set(terminal.address, terminal);
        this.#publish();
      } else if (message.type === "removed") {
        dirty.delete(message.terminal);
        if (core.terminals.delete(message.terminal)) this.#publish();
      } else {
        dirty.add(message.terminal);
        void refresh();
      }
    }
    throw new Error("Core subscription ended.");
  }

  #drop(key: string) {
    if (this.#cores.delete(key)) this.#publish();
  }

  #publish() {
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
    this.#projected = cores.length ? projectInbox(this.#environmentId, cores) : undefined;
    for (const listener of this.#listeners) listener();
  }
}
