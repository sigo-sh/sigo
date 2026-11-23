// longThread 系列测试的账户状态（SIGLA-2015 从 longThreadKit 拆出）：每个测试文件一份模块级「当前账户」，kit 与种子 helper 共用。
import { runInDurableObject } from "cloudflare:test";

import { callAs, ownerStubOf, type TestAccount } from "./ownerAccount";

/** `tests/fakeServer.js` 里长对话专用的账户（BYOK）。 */
export const LONG: TestAccount = {
  token: "l".repeat(43),
  userId: "56565656-5656-4565-8565-565656565656",
};
/** 压缩编排托管档专用的账户（SIGLA-2010）。 */
export const HOSTED_LONG: TestAccount = {
  token: "n".repeat(43),
  userId: "90909090-9090-4909-8909-909090909090",
};
/** 本测试文件用哪个账户（模块级，每个测试文件各一份）。 */
let current: TestAccount = LONG;

/** 本文件当前账户（kit 内部读）。 */
export function account(): TestAccount {
  return current;
}

/** 切换本文件的账户（在 `beforeAll` 之前调）。 */
export function selectAccount(next: TestAccount): void {
  current = next;
}

export function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(current, path, init);
}

export function ownerStub() {
  return ownerStubOf(current);
}

/** 驱逐所有者 DO（`ctx.abort()`）；被 abort 的 stub 作废，之后的调用各自取新 stub。 */
export async function evict(): Promise<void> {
  await runInDurableObject(ownerStub(), (_instance, state) => state.abort("test eviction")).catch(
    () => undefined,
  );
}
