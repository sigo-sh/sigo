// 金丝雀结论的映射（SIGLA-2254，规格 §5.2）：子进程用替身，真 Seatbelt 在 `sandbox.darwin.test.ts`。
import { describe, expect, it } from "vitest";

import { runCanary } from "./canary";
import { parseHelperOutput, sandboxEnv, type SandboxRunResult } from "./sandboxLauncher";

const targets = { probePath: "/ud/canary-probe", siglaMain: "/A/Sigla.app/Contents/MacOS/Sigla" };

function scripted(answers: Record<string, SandboxRunResult>) {
  const ops: string[] = [];
  return {
    ops,
    run: (op: string) => {
      ops.push(op);
      return Promise.resolve(
        answers[op] ?? { kind: "error" as const, error: "internal", extra: {} },
      );
    },
  };
}

const ok = (result: Record<string, unknown>): SandboxRunResult => ({ kind: "ok", result });

describe("金丝雀（规格 §5.2）", () => {
  it("读探针与 exec Sigla main 都被拒 → ok", async () => {
    const fake = scripted({
      ping: ok({ pong: true }),
      probe_read: ok({ outcome: "denied", errno: 1 }),
      probe_exec: ok({ outcome: "denied", errno: 1 }),
    });
    expect(await runCanary(fake.run, targets)).toEqual({ state: "ok" });
    expect(fake.ops).toEqual(["ping", "probe_read", "probe_exec"]);
  });

  it("沙箱起不来（sandbox-exec 缺失 / profile 加载失败）→ unavailable，带原因", async () => {
    const fake = scripted({ ping: { kind: "unavailable", reason: "profile_rejected" } });
    expect(await runCanary(fake.run, targets)).toEqual({
      state: "unavailable",
      reason: "profile_rejected",
    });
  });

  it("探针读到了内容 → breach（不再试 exec）", async () => {
    const fake = scripted({ ping: ok({}), probe_read: ok({ outcome: "read", errno: 0 }) });
    expect(await runCanary(fake.run, targets)).toEqual({ state: "breach", reason: "probe_read" });
    expect(fake.ops).not.toContain("probe_exec");
  });

  it("exec Sigla main 成功 → breach", async () => {
    const fake = scripted({
      ping: ok({}),
      probe_read: ok({ outcome: "denied", errno: 1 }),
      probe_exec: ok({ outcome: "executed", errno: 0 }),
    });
    expect(await runCanary(fake.run, targets)).toEqual({ state: "breach", reason: "exec_main" });
  });

  it("探针不在（ENOENT）什么都没证明 → unavailable，不当成挡住了", async () => {
    const fake = scripted({ ping: ok({}), probe_read: ok({ outcome: "error", errno: 2 }) });
    expect(await runCanary(fake.run, targets)).toEqual({
      state: "unavailable",
      reason: "probe_missing",
    });
  });
});

describe("helper 输出解析与环境净化", () => {
  it("ok / 业务错误 / 坏输出", () => {
    expect(parseHelperOutput('{"ok":true,"result":{"a":1}}\n')).toEqual({
      kind: "ok",
      result: { a: 1 },
    });
    expect(
      parseHelperOutput('{"ok":false,"error":"file_too_large","sizeBytes":2,"limitBytes":1}'),
    ).toEqual({ kind: "error", error: "file_too_large", extra: { sizeBytes: 2, limitBytes: 1 } });
    expect(parseHelperOutput("garbage")).toMatchObject({ kind: "error", error: "internal" });
  });

  it("沙箱子进程的环境不含 ELECTRON_* / NODE_OPTIONS / Sigla 自己的变量", () => {
    expect(
      sandboxEnv({
        HOME: "/Users/a",
        PATH: "/usr/bin",
        ELECTRON_RUN_AS_NODE: "1",
        NODE_OPTIONS: "--inspect",
        SIGLA_DESKTOP_RENDERER_URL: "http://x",
      }),
    ).toEqual({ HOME: "/Users/a", PATH: "/usr/bin" });
  });
});
