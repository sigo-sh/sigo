import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  assertCompatible,
  compatibilityProblems,
  ContractIncompatibleError,
  contractProblems,
} from "./compat";
import { defineEndpoint } from "./endpoint";
import { defineRpc, rpcMethod } from "./rpc";
import { defineSocket } from "./socket";

const profileV1 = defineEndpoint({
  method: "PATCH",
  path: "/api/user/v1/me",
  request: z.strictObject({ displayName: z.string() }),
  response: z.object({ userId: z.string(), displayName: z.string() }),
  errors: ["VALIDATION_ERROR"],
  examples: [
    {
      name: "rename",
      request: { displayName: "Alice" },
      response: { userId: "u1", displayName: "Alice" },
    },
  ],
});

describe("assertCompatible：端点", () => {
  it("请求加必填字段 = 不兼容（旧客户端的请求被新 schema 拒）", () => {
    const next = defineEndpoint({
      ...profileV1,
      request: z.strictObject({ displayName: z.string(), bio: z.string() }),
      examples: [
        {
          name: "rename",
          request: { displayName: "Alice", bio: "hi" },
          response: { userId: "u1", displayName: "Alice" },
        },
      ],
    });
    expect(() => assertCompatible(profileV1, next)).toThrow(ContractIncompatibleError);
    expect(compatibilityProblems(profileV1, next)).toEqual([
      expect.stringContaining("旧请求样例「rename」被新 request schema 拒"),
    ]);
  });

  it("请求加可选字段 / 响应加字段 = 兼容", () => {
    const next = defineEndpoint({
      ...profileV1,
      request: z.strictObject({ displayName: z.string(), bio: z.string().optional() }),
      response: z.object({ userId: z.string(), displayName: z.string(), bio: z.string() }),
      examples: [
        {
          name: "rename",
          request: { displayName: "Alice", bio: "hi" },
          response: { userId: "u1", displayName: "Alice", bio: "hi" },
        },
      ],
    });
    expect(() => assertCompatible(profileV1, next)).not.toThrow();
  });

  it("响应删掉旧客户端要的字段 = 不兼容；描述符删除 = 不兼容", () => {
    const next = defineEndpoint({
      ...profileV1,
      response: z.object({ userId: z.string() }),
      examples: [{ name: "rename", request: { displayName: "Alice" }, response: { userId: "u1" } }],
    });
    expect(compatibilityProblems(profileV1, next)).toEqual([
      expect.stringContaining("新响应样例「rename」被旧 response schema 拒"),
    ]);
    expect(compatibilityProblems({ profileV1 }, {})).toEqual(["PATCH /api/user/v1/me：被删除"]);
  });

  it("按描述符身份比，不按导出名", () => {
    expect(compatibilityProblems({ profileV1 }, { renamedExport: profileV1 })).toEqual([]);
  });
});

describe("assertCompatible：RPC（双向）", () => {
  const v1 = defineRpc({
    name: "Probe",
    methods: {
      lookup: rpcMethod({
        input: z.object({ userId: z.string() }),
        output: z.object({ name: z.string() }),
        examples: [{ name: "a", input: { userId: "u" }, output: { name: "n" } }],
      }),
    },
  });

  it("入参加必填 = 不兼容；加可选 = 兼容", () => {
    const required = defineRpc({
      name: "Probe",
      methods: {
        lookup: rpcMethod({
          input: z.object({ userId: z.string(), network: z.enum(["mainnet", "testnet"]) }),
          output: z.object({ name: z.string() }),
          examples: [
            { name: "a", input: { userId: "u", network: "mainnet" }, output: { name: "n" } },
          ],
        }),
      },
    });
    expect(compatibilityProblems(v1, required)).toEqual([
      expect.stringContaining("Probe.lookup：旧入参样例「a」被新入参 schema 拒"),
    ]);
    const optional = defineRpc({
      name: "Probe",
      methods: {
        lookup: rpcMethod({
          input: z.object({
            userId: z.string(),
            network: z.enum(["mainnet", "testnet"]).optional(),
          }),
          output: z.object({ name: z.string() }),
          examples: [
            { name: "a", input: { userId: "u", network: "mainnet" }, output: { name: "n" } },
          ],
        }),
      },
    });
    expect(compatibilityProblems(v1, optional)).toEqual([]);
  });

  it("出参加必填：新调用方读旧被调方的出参缺字段 = 不兼容（渐进部署混跑）", () => {
    const next = defineRpc({
      name: "Probe",
      methods: {
        lookup: rpcMethod({
          input: z.object({ userId: z.string() }),
          output: z.object({ name: z.string(), plan: z.string() }),
          examples: [{ name: "a", input: { userId: "u" }, output: { name: "n", plan: "free" } }],
        }),
      },
    });
    expect(compatibilityProblems(v1, next)).toEqual([
      expect.stringContaining("旧出参样例「a」被新出参 schema 拒"),
    ]);
  });
});

describe("contractProblems：样例自检", () => {
  it("样例与自身 schema 不符就报（写错的样例不能让兼容比较失真）", () => {
    const socket = defineSocket({
      path: "/api/user/v1/me/sign-requests/socket",
      clientMessage: z.never(),
      serverMessage: z.object({ type: z.literal("signed"), requestId: z.string() }),
      examples: [{ name: "x", clientMessages: [], serverMessages: [{ type: "signed" } as never] }],
    });
    expect(contractProblems(socket)).toEqual([
      expect.stringContaining("WS /api/user/v1/me/sign-requests/socket 样例「x」的服务端帧"),
    ]);
  });
});
