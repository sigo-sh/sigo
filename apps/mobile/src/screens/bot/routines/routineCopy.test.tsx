// Routine 列表副标题：开着但不生效时标「Paused · 原因」，下次触发不给时刻（SIGLA-1671）。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { RoutineView } from "@sigla/routines";

import { useRoutineLastLine, useRoutineScheduleLine } from "./routineCopy";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => {
    const translate = (
      descriptor: string | { id?: string; message?: string; values?: Record<string, unknown> },
    ) => {
      if (typeof descriptor === "string") return descriptor;
      const message = descriptor.message ?? descriptor.id ?? "";
      return message.replace(/\{(\w+)\}/g, (_match, key: string) =>
        String(descriptor.values?.[key] ?? `{${key}}`),
      );
    };
    const t = Object.assign(
      (
        strings: TemplateStringsArray | { message?: string; context?: string },
        ...values: unknown[]
      ) => {
        if (typeof strings === "object" && !Array.isArray(strings) && "message" in strings) {
          return strings.message ?? "";
        }
        return (strings as TemplateStringsArray).reduce(
          (text, part, index) => `${text}${part}${String(values[index] ?? "")}`,
          "",
        );
      },
      {},
    );
    return { t, i18n: { _: translate, locale: "en-GB" } };
  },
}));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-GB" } }) };
});

vi.mock("../runCopy", () => ({
  useRunStatusLabel: () => (status: string) => status,
}));

vi.mock("../triggerCopy", () => ({
  useCadenceLabel: () => () => "Every day",
  useCheckIntervalLabel: () => () => "Every 15 minutes",
  useRoutineWriteErrorMessage: () => () => "error",
  useWeekdayLabel: () => () => "Monday",
}));

const ROUTINE: RoutineView = {
  routineId: "r1",
  botId: "b1",
  name: "Brief",
  task: "Summarize",
  trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Asia/Shanghai" },
  modelSlot: "chat",
  enabled: true,
  blocker: null,
  nextFireAt: "2026-11-06T00:00:00.000Z",
  lastRun: null,
  lastCheckedAt: null,
  lastError: null,
  checkUnavailable: false,
  autoTrade: null,
  autoTradeUnavailable: false,
  taskUntrusted: false,
  desktopNodeId: null,
  webhook: null,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
};

function readLines(routine: RoutineView) {
  let schedule = "";
  let last: string | null = null;
  function Probe() {
    schedule = useRoutineScheduleLine()(routine, Date.parse("2026-11-05T12:00:00.000Z"));
    last = useRoutineLastLine()(routine, Date.parse("2026-11-05T12:00:00.000Z"));
    return null;
  }
  const root = createRoot();
  act(() => root.render(createElement(Probe)));
  return { schedule, last };
}

describe("Routine blocker 文案（SIGLA-1671）", () => {
  it("生效时仍给下次时刻；不生效时标 paused，并在副标题写原因", () => {
    // 真 `relativeDay` 按 Routine 自己的时区（Asia/Shanghai）算：11-05 20:00 → 11-06 08:00 是「明天」，与本机时区无关
    expect(readLines(ROUTINE).schedule).toContain("next tomorrow");
    expect(readLines(ROUTINE).last).toBeNull();

    const blocked = { ...ROUTINE, blocker: "credential" as const };
    expect(readLines(blocked).schedule).toContain("paused");
    expect(readLines(blocked).schedule).not.toContain("next");
    expect(readLines(blocked).last).toMatch(/Paused/);
  });
});
