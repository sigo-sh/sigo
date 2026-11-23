import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

import * as contract from "./contract";
import type { ComputerSettingsView } from "./domain/value-objects/computer/computerSettingsProtocol";
import type { DesktopApprovalRequestView } from "./domain/value-objects/desktop/desktopApprovalRequest";
import { DESKTOP_BACKGROUND_KILLED_REASONS } from "./domain/value-objects/desktop/desktopBackgroundCommand";
import { DESKTOP_CAPABILITIES } from "./domain/value-objects/desktop/desktopConfig";
import type {
  DesktopApproverPairingState,
  DesktopNodesView,
} from "./domain/value-objects/desktop/desktopNodeSettingsProtocol";

// 契约 ⇄ 领域的双向一致（ADR-0319，SIG-228；随能力 context 拆分各守各的，SIG-51）：领域值赋得进契约的入参形（服务端出口不丢字段、
// 类型对得上），契约解析出的形赋得回领域类型（客户端拿到的就是领域类型）。改了领域类型而契约没跟上 → 这里编译不过。
function conforms<S extends z.ZodType, T>(
  ..._check: [
    [DeepReadonly<T>] extends [DeepReadonly<z.input<S>>] ? true : never,
    [z.output<S>] extends [T] ? true : never,
  ]
): void {
  // 只在编译期起作用：两个实参的类型就是断言
}

describe("execution-target 契约与领域同形（编译期）", () => {
  it("视图双向可赋值", () => {
    conforms<typeof contract.computerSettingsViewSchema, ComputerSettingsView>(true, true);
    conforms<typeof contract.desktopNodesViewSchema, DesktopNodesView>(true, true);
    conforms<typeof contract.desktopApproverPairingStatusSchema, DesktopApproverPairingState>(
      true,
      true,
    );
    conforms<typeof contract.desktopApprovalRequestViewSchema, DesktopApprovalRequestView>(
      true,
      true,
    );
    expect(true).toBe(true);
  });
});

describe("执行端契约的封闭枚举与 domain 同值", () => {
  it("桌面节点能力 / 后台命令被掐原因", () => {
    expect(contract.DESKTOP_CAPABILITY_VALUES).toEqual(DESKTOP_CAPABILITIES);
    expect(contract.DESKTOP_BACKGROUND_KILLED_REASON_VALUES).toEqual(
      DESKTOP_BACKGROUND_KILLED_REASONS,
    );
  });
});
