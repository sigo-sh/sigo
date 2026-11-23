import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { TraceCarrier, TracedRpc } from "@sigla/observability";

import { contractProblems } from "./compat";
import { ContractInputError, ContractResponseError } from "./errors";
import { createRpcClient, defineRpc, parseRpcInput, rpcMethod, type RpcContract } from "./rpc";
import { ContractDefinitionError } from "./schema";

const TRACE: TraceCarrier = { sentryTrace: "t", baggage: "b" };

const lookup = rpcMethod({
  input: z.object({ userId: z.string() }),
  output: z.object({ name: z.string() }).nullable(),
  examples: [{ name: "found", input: { userId: "u1" }, output: { name: "alice" } }],
});

describe("defineRpc", () => {
  it("入参根是 strict object：contractProblems 报、首次调用时抛（构造期不遍历 schema 树）", async () => {
    const strictInput = defineRpc({
      name: "Probe",
      methods: {
        lookup: rpcMethod({
          input: z.strictObject({ userId: z.string() }),
          output: z.string(),
          examples: [{ name: "x", input: { userId: "u" }, output: "x" }],
        }),
      },
    });
    expect(contractProblems(strictInput).join("\n")).toMatch(/Probe\.lookup 的入参 必须宽进/);
    expect(() => parseRpcInput(strictInput, "lookup", { userId: "u" })).toThrow(
      ContractDefinitionError,
    );
    const client = createRpcClient(
      { lookup: () => Promise.resolve("x") } as unknown as RpcContract<typeof strictInput>,
      strictInput,
      { trace: () => TRACE },
    );
    await expect(client.lookup({ userId: "u" })).rejects.toThrow(ContractDefinitionError);
  });

  it("出参里嵌套的 strict object（数组元素 / 可空 / 联合分支）也拦，并报出位置", () => {
    const nested = () =>
      defineRpc({
        name: "Probe",
        methods: {
          list: rpcMethod({
            input: z.object({}),
            output: z.object({ items: z.array(z.strictObject({ id: z.string() }).nullable()) }),
            examples: [{ name: "x", input: {}, output: { items: [] } }],
          }),
        },
      });
    expect(contractProblems(nested()).join("\n")).toMatch(/\.items\[\]/);
    const union = () =>
      defineRpc({
        name: "Probe",
        methods: {
          pick: rpcMethod({
            input: z.object({ by: z.union([z.string(), z.strictObject({ id: z.string() })]) }),
            output: z.string(),
            examples: [{ name: "x", input: { by: "a" }, output: "x" }],
          }),
        },
      });
    expect(contractProblems(union()).join("\n")).toMatch(/必须宽进/);
  });

  it("入参不是对象（位置参数式）：构造即抛", () => {
    expect(() =>
      defineRpc({
        name: "Probe",
        methods: {
          bad: {
            input: z.string() as unknown as z.ZodObject,
            output: z.string(),
            examples: [{ name: "x", input: "a", output: "x" }],
          },
        },
      }),
    ).toThrow(/z\.object/);
  });
});

describe("RPC 两端", () => {
  const probe = defineRpc({ name: "Probe", methods: { lookup } });

  it("线上契约每个方法末位是必填 TraceCarrier（TracedRpc 闸成立）", () => {
    const contract = {} as RpcContract<typeof probe>;
    const traced: TracedRpc<RpcContract<typeof probe>> = contract;
    expect(traced).toBe(contract);
  });

  it("被调方 parseRpcInput：未知字段剥掉不拒；缺必填抛 ContractInputError", () => {
    expect(parseRpcInput(probe, "lookup", { userId: "u1", addedLater: true })).toEqual({
      userId: "u1",
    });
    expect(() => parseRpcInput(probe, "lookup", {})).toThrow(ContractInputError);
  });

  it("调用方 createRpcClient：末位补 trace，出参未知字段剥掉；不合契约抛 ContractResponseError", async () => {
    const calls: unknown[][] = [];
    let reply: unknown = { name: "alice", addedLater: 1 };
    const stub: RpcContract<typeof probe> = {
      lookup: async (...args) => {
        calls.push(args);
        return reply as never;
      },
    };
    const client = createRpcClient(stub, probe, { trace: () => TRACE });
    await expect(client.lookup({ userId: "u1" })).resolves.toEqual({ name: "alice" });
    expect(calls).toEqual([[{ userId: "u1" }, TRACE]]);
    reply = { nick: "x" };
    await expect(client.lookup({ userId: "u1" })).rejects.toThrow(ContractResponseError);
  });
});
