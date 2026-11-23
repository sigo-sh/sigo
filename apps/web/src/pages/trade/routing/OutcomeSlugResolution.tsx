/**
 * OutcomeSlugResolution —— outcome kind 的 URL 落地收尾（ADR-0162）。
 *
 * - slug 解析不到（已下架 / 旧格式 / 乱写）→ replace 回 Outcomes 列表页，不留空白交易页；
 *   若它正是「上次访问市场」记忆，一并清掉，免得交易入口反复落列表页（SIGLA-1089）；
 * - slug 是大小写 / 标点变体（官方查表前同样归一）→ replace 成规范 slug。
 *
 * 只在 active slug 已与 URL 对齐后动作：子组件 effect 先于 `useTradeUrlSync` 的入向 effect
 * 执行，store 里可能还是上一个 slug。
 */
import { useEffect } from "react";
import { getRouteApi } from "@tanstack/react-router";

import { useActiveOutcomeCoin, useActiveOutcomeMarket } from "@sigla/outcome";
import { selectOutcomeCoin } from "@sigla/outcome/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { forgetTradeMarket } from "@/platform/routing/lastTradeMarket";
import { useNavigate } from "@/platform/routing/useNavigate";

import { parseTradeCoin } from "./tradePairUrl";

const routeApi = getRouteApi("/$locale/trade/$");

export function OutcomeSlugResolution(): null {
  const { _splat: splat } = routeApi.useParams();
  const navigate = useNavigate();
  const activeSlug = useActiveOutcomeCoin();
  const { market, loading } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);

  const settled = !loading && activeSlug !== null && activeSlug === parseTradeCoin(splat);
  const unresolved = settled && market === undefined;
  const canonicalSlug = settled && market !== undefined ? market.slug : undefined;

  useEffect(() => {
    if (unresolved) {
      forgetTradeMarket(activeSlug);
      navigate("/markets?tab=outcome", { replace: true });
      return;
    }
    if (canonicalSlug !== undefined && canonicalSlug !== activeSlug) {
      // 出向订阅（useTradeUrlSync）把 store 投影回 URL，replace 不新增历史。
      selectOutcomeCoin(canonicalSlug, { replace: true });
    }
  }, [unresolved, canonicalSlug, activeSlug, navigate]);

  return null;
}
