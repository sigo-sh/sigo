/**
 * funds context 内单测用：本文件 `vi.mock` 掉了 `infrastructure/*` 读写模块、要 hook 经生产 I/O 构造
 * 走到这些替身时，显式绑一份「测试 runtime + 生产 I/O 构造」。funds runtime 是必绑的（SIG-114：
 * `useFundsIo` 未注入即抛，不再静默回落生产 I/O），漏绑直接红，不会悄悄打真网络。
 * 不 mock infrastructure 的测试改用 `@sigla/funds/testing` 的 `createTestFundsRuntime` / `TestFundsProvider`。
 */
import { bindRuntime, type RuntimeBinding } from "@sigla/runtime-registry";

import { createTestFundsRuntime } from "../../testing/createTestFundsRuntime";
import { createDefaultFundsIo } from "../providers/fundsIo";
import { fundsRuntimeSlot } from "../providers/fundsRuntimeSlot";

export function bindModuleMockedFundsRuntime(): RuntimeBinding {
  return bindRuntime(fundsRuntimeSlot, { ...createTestFundsRuntime(), io: createDefaultFundsIo() });
}
