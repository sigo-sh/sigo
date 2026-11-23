import { z } from "zod";

export const DecimalText = z.string().regex(/^-?\d+(?:\.\d+)?$/);

const BacktestSampleMetricsSchema = z.object({
  totalReturnPct: DecimalText.nullable(),
  maxDrawdownPct: DecimalText,
  winRatePct: DecimalText.nullable(),
  payoffRatio: DecimalText.nullable(),
  tradeCount: z.int().min(0),
});

/** 线程历史里的旧卡缺省；新卡没有足够的收盘点则为 null。 */
export const StrategyBacktestSampleSchema = z
  .object({
    splitAt: z.iso.datetime(),
    inSample: BacktestSampleMetricsSchema,
    outOfSample: BacktestSampleMetricsSchema,
    parameterCount: z.int().min(0),
    warnings: z.object({
      outOfSampleDegradation: z.boolean(),
      tooManyParameters: z.boolean(),
    }),
  })
  .nullish();

export type StrategyBacktestSampleComparison = z.output<typeof StrategyBacktestSampleSchema>;
