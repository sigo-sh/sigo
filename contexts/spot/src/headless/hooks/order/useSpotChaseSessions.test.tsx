// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ChaseRunner, ChaseSession } from "@sigla/trading-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import { SpotChaseRunnerContext } from "../../providers/spotChaseRunnerContext";
import { useReadSpotChaseActiveCount } from "./useSpotChaseSessions";

type Status = ChaseSession<SpotMarket>["status"];

function fakeRunner(initial: ReadonlyArray<Status>) {
  let sessions = initial.map((status) => ({ status }) as ChaseSession<SpotMarket>);
  const runner = {
    sessionsSnapshot: () => sessions,
    subscribe: () => () => undefined,
  } as unknown as ChaseRunner<SpotMarket>;
  return {
    runner,
    set: (next: ReadonlyArray<Status>) => {
      sessions = next.map((status) => ({ status }) as ChaseSession<SpotMarket>);
    },
  };
}

describe("useReadSpotChaseActiveCount（SIGLA-979）", () => {
  it("只计 active，已结束会话不计，且调用时读当前 runner", () => {
    const fake = fakeRunner(["active", "active", "completed", "stopped"]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <SpotChaseRunnerContext value={fake.runner}>{children}</SpotChaseRunnerContext>
    );
    const read = renderHook(() => useReadSpotChaseActiveCount(), { wrapper }).result.current;
    expect(read()).toBe(2);
    fake.set(["active", "completed", "completed", "stopped"]);
    expect(read()).toBe(1);
  });

  it("未装 runner 时为 0", () => {
    expect(renderHook(() => useReadSpotChaseActiveCount()).result.current()).toBe(0);
  });
});
