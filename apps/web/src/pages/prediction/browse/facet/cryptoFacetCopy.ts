/**
 * cryptoFacetCopy — crypto surface 侧栏 facet 的 i18n 文案（labels，票 05）。
 *
 * 与 `cryptoFacets.ts`（server-safe 数据：slug/group/icon）分开：那边是清单，这边吃 Lingui。
 * 逐条**字面量** `t\`...\``、不动态拼——Lingui 靠静态扫描抽取（ADR-0012/0059）。slug 是不翻译的 API 常量、
 * 只作 key；label 是显示名（照官网 curated）。缺 label 的 slug 兜底回 slug 本身（不炸、可见即可修）。
 */
import { useLingui } from "@lingui/react/macro";

import { CRYPTO_TYPE_ALL, type PredictionTypeKey } from "../predictionSearch";
import { CRYPTO_FACET_ALL_SLUG } from "./cryptoFacets";

/** slug → 显示名（含 All）。缺失键回落 slug 本身。 */
export function useCryptoFacetLabels(): (slug: string) => string {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    [CRYPTO_FACET_ALL_SLUG]: t`All`,
    "5M": t`5 Min`,
    "15M": t`15 Min`,
    "1H": t`1 Hour`,
    "4h": t`4 Hours`,
    daily: t`Daily`,
    weekly: t`Weekly`,
    monthly: t`Monthly`,
    yearly: t`Yearly`,
    bitcoin: t`Bitcoin`,
    ethereum: t`Ethereum`,
    solana: t`Solana`,
    xrp: t`XRP`,
    dogecoin: t`Dogecoin`,
    bnb: t`BNB`,
    microstrategy: t`MicroStrategy`,
    "pre-market": t`Pre-Market`,
  };
  return (slug: string) => labels[slug] ?? slug;
}

/** 市场类型 pill 的显示名（含「All」哨兵）。穷尽 type key ⇒ 漏键编译不过。 */
export function useCryptoTypeLabels(): Record<typeof CRYPTO_TYPE_ALL | PredictionTypeKey, string> {
  const { t } = useLingui();
  return {
    [CRYPTO_TYPE_ALL]: t`All`,
    "up-or-down": t`Up / Down`,
    "multi-strikes": t`Above / Below`,
    "neg-risk": t`Price Range`,
    "hit-price": t`Hit Price`,
  };
}
