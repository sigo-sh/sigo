// HL 网络选择 —— 构建期 env 驱动（SIGLA-712），每个 bundle 钉死一个网，运行期不切。
//
// 取值由 eas.json 各 build profile 的 `env.EXPO_PUBLIC_HL_NETWORK` 注入（development / preview = testnet，
// production = mainnet）；本地 dev 读 `.env.local`。调用方必须**直接写字面量**
// `process.env.EXPO_PUBLIC_HL_NETWORK` 传进来（Expo 只内联该字面量成员表达式）。
//
// 🔴 缺省裁决 = fail-fast：未配 / 非法值一律抛错，dev 与 release 同样。不回落任何网——静默回落等于
// 让漏配的 production 包悄悄跑 testnet（或反过来让 QA 包跑 mainnet 真钱）。
import type { Network } from "@sigla/shared-kernel";

export function parseHlNetwork(raw: unknown): Network {
  if (raw === "mainnet" || raw === "testnet") return raw;
  throw new Error(
    `EXPO_PUBLIC_HL_NETWORK must be "mainnet" or "testnet", got ${JSON.stringify(raw) ?? "undefined"}. ` +
      "Set it in eas.json build profile env (EAS builds) or apps/mobile/.env.local (local dev).",
  );
}
