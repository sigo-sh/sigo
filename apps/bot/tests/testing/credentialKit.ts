import type { CredentialStatus, ModelProvider } from "@sigla/agent-tooling";
import { ENABLED_PROVIDERS } from "@sigla/model-access/server";

import { createOwnerStores } from "../../src/owner/ownerStores";

type Call = (
  path: string,
  init?: { method?: string; token?: string; body?: unknown },
) => Promise<Response>;

/** 删掉这个所有者的全部凭证（测试收尾）：后加的先删，最后一份带着槽一起清并回 `hosted`。 */
export async function disconnectCredentials(call: Call, token?: string): Promise<void> {
  const auth = token === undefined ? {} : { token };
  const listed = await (
    await call("/credentials", auth)
  ).json<{
    credentials?: readonly { readonly id: string }[];
  }>();
  for (const { id } of [...(listed.credentials ?? [])].reverse()) {
    const removed = await call(`/credentials/${id}`, { method: "DELETE", ...auth });
    if (removed.status !== 204) throw new Error(`delete credential: ${removed.status}`);
  }
}

/**
 * 测试内临时开放一家 provider（产品缺省只开 DeepSeek，SIGLA-1666）：workers 池里 DO 与测试同一 isolate，改的是同一个常量。
 * 返回还原函数。不开新的运行时配置面。
 */
export function enableProviderForTest(provider: ModelProvider): () => void {
  const enabled = ENABLED_PROVIDERS as ModelProvider[];
  enabled.push(provider);
  return () => {
    enabled.splice(enabled.indexOf(provider), 1);
  };
}

/** 把对话槽引用的那份凭证改成某状态（造失效用），在 `runInDurableObject` 里调。 */
export function setChatCredentialStatus(storage: DurableObjectStorage, status: CredentialStatus) {
  const repository = createOwnerStores(storage).modelCredential;
  const credential = repository.forSlot("chat");
  if (credential === null) throw new Error("no chat credential");
  return repository.setStatus(credential.id, status);
}
