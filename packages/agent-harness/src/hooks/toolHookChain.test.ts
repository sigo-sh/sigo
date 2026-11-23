import { describe, expect, it } from "vitest";

import { ToolHookChain, type ToolCall, type ToolHook } from "./toolHookChain";

const call = (toolCallId = "c1"): ToolCall => ({ toolName: "web_search", toolCallId });

/** 记录每个钩子每一段被调的顺序。 */
function recorder(log: string[], name: string, overrides: Partial<ToolHook<ToolCall>> = {}) {
  return {
    name,
    before: () => {
      log.push(`${name}.before`);
      return undefined;
    },
    output: (_call: ToolCall, output: unknown) => {
      log.push(`${name}.output`);
      return output;
    },
    after: () => {
      log.push(`${name}.after`);
    },
    ...overrides,
  } satisfies ToolHook<ToolCall>;
}

describe("ToolHookChain（ADR-0327 §6）", () => {
  it("钩子按注册序跑：before 全部 → 执行 → output 全部 → after 全部", async () => {
    const log: string[] = [];
    const chain = new ToolHookChain([recorder(log, "a"), recorder(log, "b"), recorder(log, "c")]);
    const output = await chain.invoke(call(), () => {
      log.push("execute");
      return Promise.resolve("ok");
    });
    expect(output).toBe("ok");
    expect(log).toEqual([
      "a.before",
      "b.before",
      "c.before",
      "execute",
      "a.output",
      "b.output",
      "c.output",
      "a.after",
      "b.after",
      "c.after",
    ]);
  });

  it("output 串联：前一个的结果喂给后一个", async () => {
    const chain = new ToolHookChain<ToolCall>([
      { name: "truncate", output: (_c, output) => `${String(output)}|t` },
      { name: "wrap", output: (_c, output) => `<${String(output)}>` },
    ]);
    expect(await chain.invoke(call(), () => Promise.resolve("x"))).toBe("<x|t>");
  });

  it("before 拒绝即短路：后面的 before 不跑、tool 不执行、after 不跑，模型拿到替代输出", async () => {
    const log: string[] = [];
    const chain = new ToolHookChain([
      recorder(log, "visibility"),
      recorder(log, "budget", {
        before: () => {
          log.push("budget.before");
          return { action: "substitute", output: { error: "tool_budget_exceeded" } };
        },
      }),
      recorder(log, "ledger"),
    ]);
    let executed = false;
    const output = await chain.invoke(call(), () => {
      executed = true;
      return Promise.resolve("never");
    });
    expect(output).toEqual({ error: "tool_budget_exceeded" });
    expect(executed).toBe(false);
    expect(log).toEqual(["visibility.before", "budget.before"]);
  });

  it("分段入口：被 before 短路的调用，运行循环随后的 after 回调被跳过（只跳这一次）", () => {
    const log: string[] = [];
    const chain = new ToolHookChain([
      recorder(log, "gate", {
        before: (c) =>
          c.toolCallId === "rejected" ? { action: "substitute", output: null } : undefined,
      }),
      recorder(log, "ledger"),
    ]);
    expect(chain.before(call("rejected"))).toEqual({ action: "substitute", output: null });
    chain.after(call("rejected"), { ok: true, output: null });
    expect(log).toEqual([]);
    chain.after(call("rejected"), { ok: true, output: null });
    expect(log).toEqual(["gate.after", "ledger.after"]);
  });

  it("执行抛错：after 照样以失败结果跑（污染上报不丢），再抛原错误", async () => {
    const reported: { ok: boolean }[] = [];
    const boom = new Error("rpc failed");
    const chain = new ToolHookChain<ToolCall>([
      { name: "taint", after: (_c, outcome) => reported.push({ ok: outcome.ok }) },
    ]);
    await expect(chain.invoke(call(), () => Promise.reject(boom))).rejects.toBe(boom);
    expect(reported).toEqual([{ ok: false }]);
  });

  it("一个 after 钩子抛错不挡后面的污染上报：全部跑完再抛第一个错误", () => {
    const reported: string[] = [];
    const chain = new ToolHookChain<ToolCall>([
      {
        name: "ledger",
        after: () => {
          throw new Error("ledger write failed");
        },
      },
      { name: "taint", after: (c) => reported.push(c.toolCallId) },
    ]);
    expect(() => chain.after(call(), { ok: true, output: "x" })).toThrow("ledger write failed");
    expect(reported).toEqual(["c1"]);
  });

  it("同名钩子注册两次即装配失败", () => {
    expect(() => new ToolHookChain([{ name: "budget" }, { name: "budget" }])).toThrow(
      'tool hook "budget" registered twice',
    );
  });
});
