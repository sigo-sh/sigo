// workers 池共享预热（SIGLA-2321）：每个集成测文件开跑前，用专用所有者打一次 `/me`，把 Worker 模块图冷编译与 BotOwner DO
// 首次初始化（schema 迁移、Think 装配）挪到这里，单例 `testTimeout` 只量用例本身。全量 affected 并发跑（CI test job /
// `pnpm check`）或本机高负载时，这次冷启动会吃满文件里第一例的预算。新文件不必再写逐文件 `beforeAll` 预热。
import { env, exports } from "cloudflare:workers";
import { beforeAll } from "vitest";

import { installExecutionSecrets } from "./execution";
import { installSecret, LOCAL_TOKEN_MAC_ROOT } from "./ownerAccount";

/** tests/fakeServer.js 里的预热专用会话。 */
const WARMUP_TOKEN = "i".repeat(43);

// token MAC 根（SIG-82）与交易执行环境的委托根 / attestation key（SIG-88）：几乎每个文件都要（WS ticket、桌面节点、OAuth state、
// 委托），在这里统一装进本地 Secrets Store；凭证 KEK 仍由各文件自己装（部分文件的 `create` 不吞「已存在」，这里抢先装会让它们抛）。
beforeAll(async () => {
  await installSecret(env.TOKEN_MAC_ROOT, LOCAL_TOKEN_MAC_ROOT);
  await installExecutionSecrets();
  const response = await exports.default.fetch(
    new Request("https://bot.testnet.sigla.pro/v1/me", {
      headers: { Authorization: `Bearer ${WARMUP_TOKEN}` },
    }),
  );
  // 只为预热：结果不断言（暂停开关等 KV 状态由各文件自己设），读完响应体释放连接。
  await response.arrayBuffer();
}, 120_000);
