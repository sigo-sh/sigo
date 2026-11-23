import type { ReactElement } from "react";
import { Link, useParams } from "@tanstack/react-router";

import { cn } from "@sigla/uikit";

import { CRYPTO_TYPE_ALL, CRYPTO_TYPE_PILLS } from "../predictionSearch";
import { useCryptoTypeLabels } from "./cryptoFacetCopy";

interface CryptoTypePillsProps {
  /** 当前单选 facet slug（决定 pill Link 落哪条路由：facet 面 or 分类根）；`undefined` = 分类根。 */
  readonly activeFacet: string | undefined;
  /** 当前市场类型（`?type=`）；`undefined` = 「All」。 */
  readonly activeType: string | undefined;
}

/** 一个类型 pill 的 class：`on` = 选中态。 */
const pillClass = (on: boolean) =>
  cn(
    "inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-label font-semibold transition-colors",
    on
      ? "bg-fill-2 text-foreground"
      : "text-muted-foreground hover:text-foreground hover:bg-fill-2/60",
  );

/**
 * CryptoTypePills — crypto surface 主栏顶部的市场类型 pills（票 06，照 mockup `CM_TYPES`）。
 *
 * 与侧栏单选 facet **正交的第二维**（PRD D3）：All / Up-Down / Above-Below / Price Range / Hit Price，
 * 选中 → `?type=<slug>`（All = 不写该参、URL 干净）。与当前 facet 做交集（BFF 已支持该参数组）、侧栏计数
 * 随 type 联动（BFF 返回的 facets 计数已含当前 type 口径）。每个 pill 是真 `<Link>` 锚点（原生路由 + 真
 * href），落**当前所在路由**（facet 面保 facet 段、分类根保根）。走 uikit token（ADR-0061）。
 */
export function CryptoTypePills({ activeFacet, activeType }: CryptoTypePillsProps): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const labels = useCryptoTypeLabels();
  const current = activeType ?? CRYPTO_TYPE_ALL;

  return (
    <div className="flex gap-1.5 overflow-x-auto" data-testid="crypto-type-pills">
      {CRYPTO_TYPE_PILLS.map((pill) => {
        const on = current === pill;
        // All → 清 type（URL 干净）；否则写 type=slug。q 恒 undefined（surface 无自由文本搜索）。
        const search = { q: undefined, type: pill === CRYPTO_TYPE_ALL ? undefined : pill };
        const testId = `crypto-type-${pill}`;
        return activeFacet !== undefined ? (
          <Link
            key={pill}
            to="/$locale/prediction/$category/$facet"
            params={{ locale, category: "crypto", facet: activeFacet }}
            search={search}
            // includeSearch：pills 同 path 只差 ?type= ⇒ 默认忽略 search 会让全部 pill 同时 active。
            activeOptions={{ includeSearch: true }}
            className={pillClass(on)}
            data-testid={testId}
            aria-current={on ? "true" : undefined}
          >
            {labels[pill]}
          </Link>
        ) : (
          <Link
            key={pill}
            to="/$locale/prediction/$category"
            params={{ locale, category: "crypto" }}
            search={search}
            // includeSearch：pills 同 path 只差 ?type= ⇒ 默认忽略 search 会让全部 pill 同时 active。
            activeOptions={{ includeSearch: true }}
            className={pillClass(on)}
            data-testid={testId}
            aria-current={on ? "true" : undefined}
          >
            {labels[pill]}
          </Link>
        );
      })}
    </div>
  );
}
