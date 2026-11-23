// 盘口档位详情 sheet body（SIGLA-469）——金融字段由 @sigla/perps 投影并在触发点格式化，
// 本组件只发布四项可读值与 Total 用户意图；不持有盘口状态或金融换算。
import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button, Row, SheetHeader } from "../../../../ui";

interface OrderBookLevelDetailSheetProps {
  readonly baseCoin: string;
  /**
   * 抵押币符号；解析不到（HIP-3 降级，SIGLA-595）时为 `undefined`，此时不渲染 quote 总量行——
   * 宁可缺行，也不臆造一个可能是错的 USDC。
   */
  readonly quoteCoin?: string;
  readonly distanceFromMid: string;
  readonly averagePrice: string;
  readonly cumulativeBase: string;
  readonly cumulativeQuote: string;
  readonly onClose: () => void;
  /** 缺省 = 只读盘口，不出「回填」键。 */
  readonly onFillTotal?: () => void;
}

export function OrderBookLevelDetailSheet({
  baseCoin,
  quoteCoin,
  distanceFromMid,
  averagePrice,
  cumulativeBase,
  cumulativeQuote,
  onClose,
  onFillTotal,
}: OrderBookLevelDetailSheetProps) {
  const { t } = useLingui();
  return (
    <>
      <SheetHeader title={<Trans context="order-book">Order book</Trans>} />
      <View className="gap-4 px-5">
        <View>
          <Row
            size="lg"
            mono={false}
            label={<Trans>Distance from Mid</Trans>}
            value={distanceFromMid}
            testID="order-book-detail-distance"
          />
          <Row
            size="lg"
            mono={false}
            divider
            label={<Trans context="order-book">Average price</Trans>}
            value={averagePrice}
            testID="order-book-detail-average-price"
          />
          <Row
            size="lg"
            mono={false}
            divider
            label={
              <>
                <Trans context="order-book">Total size</Trans> {baseCoin}
              </>
            }
            value={cumulativeBase}
            testID="order-book-detail-cumulative-base"
          />
          {quoteCoin !== undefined && (
            <Row
              size="lg"
              mono={false}
              divider
              label={
                <>
                  <Trans context="order-book">Total size</Trans> {quoteCoin}
                </>
              }
              value={cumulativeQuote}
              testID="order-book-detail-cumulative-quote"
            />
          )}
        </View>
        {onFillTotal === undefined ? null : (
          <Button
            testID="order-book-detail-fill-total"
            accessibilityLabel={t({ message: "Total", context: "order-book-total" })}
            onPress={onFillTotal}
            variant="primary"
            size="large"
            full
          >
            {t({ message: "Total", context: "order-book-total" })}
          </Button>
        )}
        <Button
          testID="order-book-detail-close"
          accessibilityLabel={t({ message: "Done", context: "order-book" })}
          onPress={onClose}
          variant="secondary"
          size="large"
          full
        >
          {t({ message: "Done", context: "order-book" })}
        </Button>
      </View>
    </>
  );
}
