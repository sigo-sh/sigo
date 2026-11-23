import { afterEach, describe, expect, it, vi } from "vitest";

type Holder = { __zod_globalConfig?: { jitless?: boolean; customError?: unknown } };
const holder = globalThis as Holder;

afterEach(() => {
  delete holder.__zod_globalConfig;
  vi.resetModules();
});

describe("zodJitless —— 强制 CSP 下不让 zod 4 跑 new Function 探针（SIGLA-1397）", () => {
  it("zod 尚未加载：建出共享 config 并置 jitless", async () => {
    delete holder.__zod_globalConfig;
    await import("./zodJitless");

    expect(holder.__zod_globalConfig).toEqual({ jitless: true });
  });

  it("zod 已先加载：只改字段、不换对象——zod 模块持有的是那个对象的引用", async () => {
    const existing = { customError: "keep" };
    holder.__zod_globalConfig = existing;
    await import("./zodJitless");

    expect(holder.__zod_globalConfig).toBe(existing);
    expect(existing).toEqual({ customError: "keep", jitless: true });
  });
});
