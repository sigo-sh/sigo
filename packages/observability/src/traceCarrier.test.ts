import { describe, expectTypeOf, it } from "vitest";

import type {
  MissingTraceCarrier,
  RpcArity,
  TraceCarrier,
  TracedRpc,
  WithTraceCarrier,
} from "./traceCarrier";

interface GoodContract {
  verify(token: string, trace: TraceCarrier): Promise<boolean>;
  ping(trace: TraceCarrier): Promise<void>;
}

interface MissingCarrier {
  verify(token: string): Promise<boolean>;
}

interface CarrierNotLast {
  verify(trace: TraceCarrier, token: string): Promise<boolean>;
}

interface OptionalCarrier {
  verify(token: string, trace?: TraceCarrier): Promise<boolean>;
}

interface OnlyOptionalCarrier {
  ping(trace?: TraceCarrier): Promise<void>;
}

// 类型测试：断言由 `pnpm check-types`（tsc 覆盖测试文件）执行，vitest 运行期只是空跑。
describe("TracedRpc<T>", () => {
  it("每个方法末位都是必填 TraceCarrier 的契约原样通过", () => {
    expectTypeOf<TracedRpc<GoodContract>>().toEqualTypeOf<GoodContract>();
    const ok: TracedRpc<GoodContract> = {} as GoodContract;
    void ok;
  });

  it("末位缺 TraceCarrier 的方法编译失败", () => {
    expectTypeOf<TracedRpc<MissingCarrier>["verify"]>().toEqualTypeOf<MissingTraceCarrier>();
    // @ts-expect-error 末位参数不是 TraceCarrier
    const bad: TracedRpc<MissingCarrier> = {} as MissingCarrier;
    void bad;
  });

  it("TraceCarrier 不在末位也编译失败", () => {
    // @ts-expect-error TraceCarrier 必须是末位参数
    const bad: TracedRpc<CarrierNotLast> = {} as CarrierNotLast;
    void bad;
  });

  it("可选的 TraceCarrier 也编译失败（必须必填）", () => {
    // @ts-expect-error 末位 TraceCarrier 不能是可选参数
    const bad: TracedRpc<OptionalCarrier> = {} as OptionalCarrier;
    // @ts-expect-error 唯一参数是可选 TraceCarrier 同样不行
    const alsoBad: TracedRpc<OnlyOptionalCarrier> = {} as OnlyOptionalCarrier;
    void bad;
    void alsoBad;
  });
});

interface Port {
  verify(token: string, scope?: string): Promise<boolean>;
  optional?(id: string): Promise<void>;
  ping(): Promise<void>;
}

describe("WithTraceCarrier<Port> / RpcArity<Port>", () => {
  it("每个方法末位追加必填 TraceCarrier；端口的可选参数成为必填的 `X | undefined` 位", () => {
    type Contract = WithTraceCarrier<Port>;
    expectTypeOf<Parameters<Contract["verify"]>>().toEqualTypeOf<
      [token: string, scope: string | undefined, trace: TraceCarrier]
    >();
    expectTypeOf<Parameters<Contract["ping"]>>().toEqualTypeOf<[trace: TraceCarrier]>();
    expectTypeOf<Parameters<NonNullable<Contract["optional"]>>>().toEqualTypeOf<
      [id: string, trace: TraceCarrier]
    >();
    const traced: TracedRpc<Required<Contract>> = {} as Required<Contract>;
    void traced;
  });

  it("RpcArity 是逐方法的参数个数（可选参数计入），数错编译失败", () => {
    const ok: RpcArity<Port> = { verify: 2, optional: 1, ping: 0 };
    // @ts-expect-error verify 有 2 个参数（含可选）
    const bad: RpcArity<Port> = { verify: 1, optional: 1, ping: 0 };
    // @ts-expect-error 漏了 ping
    const missing: RpcArity<Port> = { verify: 2, optional: 1 };
    void ok;
    void bad;
    void missing;
  });
});
