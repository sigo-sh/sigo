import { describe, expect, it } from "vitest";
import { z } from "zod";

import { contractProblems, defineRpc, rpcMethod } from "@sigla/contract-kit";

import { liveWriteRequestWireSchema, strategyRpcContract } from "../contract";
import { LiveWriteRequestSchema, ScriptDeploymentRequestSchema } from "./requests";
import { parseWireRequest } from "./strategyRpc";

// 跨 Worker RPC 宽进（ADR-0319 §4，SIG-76）：领域 schema 是严格对象（挡拼写错），不能直接当线上入参；线上契约只描述形状，
// 被调方先按它剥字段、再按领域 schema 校验规则。

const OWNER = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
const VERSION = "2c3d4e5f-6071-4829-8b1c-2d3e4f5a6b7c";

describe("StrategyRpc / StrategyWriteRpc 的入参宽进", () => {
  it("defineRpc 拒收把领域严格 schema 直接当入参（strict object 在哪一层都报出位置）", () => {
    // 构造期不遍历 schema 树（SIG-228 降启动 CPU），宽进检查由 contractProblems 报、首次调用时抛
    const writeProblems = contractProblems(
      defineRpc({
        name: "StrategyWriteRpc",
        methods: {
          submit: rpcMethod({
            input: z.object({ ownerId: z.string(), request: LiveWriteRequestSchema }),
            output: z.object({ status: z.string() }),
            examples: [
              {
                name: "x",
                input: { ownerId: OWNER, request: {} as never },
                output: { status: "x" },
              },
            ],
          }),
        },
      }),
    ).join("\n");
    expect(writeProblems).toMatch(/StrategyWriteRpc\.submit.*request.*strict object/s);
    const readProblems = contractProblems(
      defineRpc({
        name: "StrategyRpc",
        methods: {
          startPaperDeployment: rpcMethod({
            input: z.object({ ownerId: z.string(), request: ScriptDeploymentRequestSchema }),
            output: z.object({ ok: z.boolean() }),
            examples: [
              { name: "x", input: { ownerId: OWNER, request: {} as never }, output: { ok: true } },
            ],
          }),
        },
      }),
    ).join("\n");
    expect(readProblems).toMatch(/request.*strict object/s);
  });

  it("两层校验：新调用方多带的字段（每一层）先被契约剥掉，领域严格 schema 照常过", () => {
    const wire = strategyRpcContract.methods.startPaperDeployment.input.shape.request;
    const parsed = parseWireRequest(wire, ScriptDeploymentRequestSchema, {
      versionId: VERSION,
      config: { coin: "BTC", interval: "4h", leverage: 2, fundingModel: "hourly" },
      bot: { botId: "b1", channel: "telegram" },
      tags: ["x"],
    });
    expect(parsed).toMatchObject({
      ok: true,
      data: { versionId: VERSION, config: { coin: "BTC", leverage: 2 }, bot: { botId: "b1" } },
    });
    // 直接用领域 schema 解析同一份请求会因多余字段被拒——这正是改宽进前跨版本回 invalid_request 的原因
    expect(
      ScriptDeploymentRequestSchema.safeParse({ versionId: VERSION, tags: ["x"] }).success,
    ).toBe(false);
  });

  it("业务规则仍归领域 schema：形状对但规则不过 → invalid_request，消息带字段路径", () => {
    const wire = strategyRpcContract.methods.startPaperDeployment.input.shape.request;
    expect(
      parseWireRequest(wire, ScriptDeploymentRequestSchema, {
        versionId: VERSION,
        config: { coin: "BTC", interval: "3m", leverage: 2 },
      }),
    ).toMatchObject({
      ok: false,
      error: "invalid_request",
      message: expect.stringContaining("config.interval"),
    });
  });

  it("写请求：契约剥掉多余字段后，领域 LiveWriteRequestSchema 照常解析", () => {
    const wire = liveWriteRequestWireSchema;
    const request = {
      deploymentId: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
      key: { barOpenTime: 1, seq: 0, shard: 1 },
      override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "1000", extra: true },
      action: { kind: "cancel", coin: "BTC", oids: [1], clientTag: "t" },
    };
    expect(LiveWriteRequestSchema.safeParse(request).success).toBe(false);
    expect(LiveWriteRequestSchema.safeParse(wire.parse(request)).success).toBe(true);
  });
});
