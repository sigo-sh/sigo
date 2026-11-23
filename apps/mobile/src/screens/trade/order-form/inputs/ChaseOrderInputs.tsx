// Chase 档的表单输入段（SIGLA-494）——实时追价价 + 最大追价距离。
//
// 三样派生全走共享内核：边界价 `resolveChaseBoundary`、首腿 maker 价（ticket 发布的
// `draft.chasePrice`，与 footer Order Value 同一锚点）、边界方向语义 `projectChaseBoundaryPreview`。
// 价源是 order ticket 发布的**真实 BBO**（`draft.bbo`），**不是**盘口 grouping 后的档位（AC 明文）。
// 本组件只格式化，不算钱。
import { useLingui } from "@lingui/react/macro";

import type { PerpMarket, PerpsOrderTicketFields, PerpsSideVerdict } from "@sigla/perps";
import { projectChaseBoundaryPreview, resolveChaseBoundary } from "@sigla/trading-kernel";

import { ChaseDistanceField } from "../../ChaseDistanceField";
import { ChasePriceRow } from "../../ChasePriceRow";
import { usePerpsChaseBoundary } from "../../PerpsOrderTicketContext";
import { perpsOrderFieldIssueText } from "../perpsOrderFeedbackText";

const DASH = "—";

export function ChaseOrderInputs({
  market,
  draft,
  verdict,
}: {
  readonly market: PerpMarket;
  readonly draft: Pick<PerpsOrderTicketFields, "side" | "bbo" | "chasePrice">;
  /** 当前方向的裁决——距离一格的内联错误取自它的 issues。 */
  readonly verdict: PerpsSideVerdict;
}) {
  const { i18n } = useLingui();
  const chaseBoundary = usePerpsChaseBoundary();
  const boundary = resolveChaseBoundary({
    market,
    side: draft.side,
    bbo: draft.bbo,
    enabled: chaseBoundary.enabled,
    unit: chaseBoundary.unit,
    value: chaseBoundary.value,
  });
  const preview = projectChaseBoundaryPreview(draft.side, boundary.boundaryPrice);

  return (
    <>
      <ChasePriceRow
        testID="chase-price-display"
        price={
          draft.chasePrice === null
            ? DASH
            : market.formatOfficialPriceFormattedForDisplay(draft.chasePrice, draft.chasePrice)
        }
      />
      <ChaseDistanceField
        testIDPrefix="chase-distance"
        controller={chaseBoundary}
        preview={
          preview === null
            ? null
            : {
                label: preview.label,
                price: market.formatOfficialPriceFormatted(preview.boundaryPrice),
              }
        }
        error={perpsOrderFieldIssueText(verdict, "chaseDistance", i18n)}
      />
    </>
  );
}
