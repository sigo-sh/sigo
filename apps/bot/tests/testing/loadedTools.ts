import { runInDurableObject } from "cloudflare:test";

import { createOwnerStores } from "../../src/owner/ownerStores";
import { botToolRegistry } from "../../src/owner/toolPacks";

/**
 * 测 tool 行为（不测暴露）的用例：把全部 deferred tool 预先放进该 bot 的已加载集，脚本不必先 `tool_search`（ADR-0294 §1，
 * SIGLA-2388）。暴露本身（不加载不可见、`tool_search` 加载、限额与 LRU）归 `chat.integration.test.ts`「延迟加载」用例。
 */
export async function preloadDeferredTools(stub: DurableObjectStub, botId: string): Promise<void> {
  const deferred = botToolRegistry().names.filter(
    (name) => botToolRegistry().mustContract(name).facts.exposure === "deferred",
  );
  await runInDurableObject(stub, (_instance, state) => {
    createOwnerStores(state.storage).loadedTools.apply(botId, { add: deferred, remove: [] });
  });
}
