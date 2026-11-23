// 「打开交易员」的唯一导航动作（SIGLA-2103 / ADR-0251）：出现交易员的入口（Leaderboard 行、vault leader、
// Following / Followers 列表）都调它，不自己拼路由。
// · 地址 → `/traders/<address>`：该屏向 server 反查身份，命中公开交易表现的用户会自行 replace 到个人主页；
// · userId → `/users/<userId>`：已命名的 Sigla 用户按身份直进。
// 两条路落到同一个交易员页（一个交易员只有一张脸）。自己的账户切换与 Find User 不属于「发现交易员」，各走各的路由。
import { useRouter } from "expo-router";

import type { Address } from "@sigla/shared-kernel";

/** 打开交易员的入参：任意 HL 地址，或 Sigla 用户的 userId。 */
export type TraderTarget = { readonly address: Address } | { readonly userId: string };

export function useOpenTrader(): (target: TraderTarget) => void {
  const router = useRouter();
  return (target) => {
    if ("userId" in target) {
      router.push({ pathname: "/users/[userId]", params: { userId: target.userId } });
      return;
    }
    router.push({ pathname: "/traders/[address]", params: { address: target.address } });
  };
}
