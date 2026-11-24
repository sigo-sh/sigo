import { randomUUID } from "node:crypto";

import type { CoreSessions } from "@herdbeat/environment/server";

import type {
  ControlReceipt,
  ControlVersion,
  TerminalCommand,
  TerminalControlEvent,
  TerminalGrid,
  TerminalReference,
} from "../contract.js";
import { findLiveTerminal } from "../infrastructure/core-directory.js";

type ActiveViewer = Awaited<ReturnType<Awaited<ReturnType<typeof findLiveTerminal>>["openActive"]>>;

interface Observer {
  reference: TerminalReference;
  session: string;
  group: TerminalObservers;
  publish: (event: TerminalControlEvent) => void;
}

interface ControlLease {
  streamId: string;
  receipt: string;
  controller: AbortController;
  active?: ActiveViewer;
}

interface TerminalObservers {
  generation: string;
  streams: Set<string>;
  lease?: ControlLease;
}

export class TerminalControl {
  readonly #observers = new Map<string, Observer>();
  readonly #terminals = new Map<string, TerminalObservers>();

  private readonly coreSessions: CoreSessions;
  private readonly environmentId: string;

  constructor(coreSessions: CoreSessions, environmentId: string) {
    this.coreSessions = coreSessions;
    this.environmentId = environmentId;
  }

  watch(reference: TerminalReference, session: string, publish: Observer["publish"]): () => void {
    const key = JSON.stringify([reference.coreId, reference.address]);
    const group = this.#terminals.get(key) ?? {
      generation: randomUUID(),
      streams: new Set<string>(),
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

  async take(
    session: string,
    reference: ControlVersion,
    grid: TerminalGrid,
  ): Promise<ControlReceipt | "conflict" | "unavailable"> {
    const observer = this.#authorizedObserver(session, reference);
    if (!observer || (observer.group.lease && !observer.group.lease.active)) return "conflict";
    const { group } = observer;
    const previous = group.lease;
    const lease: ControlLease = {
      streamId: reference.streamId,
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
  }

  #event(group: TerminalObservers, streamId: string): TerminalControlEvent {
    const lease = group.lease;
    return {
      kind: "control",
      streamId,
      generation: group.generation,
      owner: !lease?.active ? "none" : lease.streamId === streamId ? "self" : "other",
    };
  }
}
