// 资金金额框（Deposit / Withdraw 共用，设计稿 screen-transfer.jsx 的 Amount 卡）。
//
// 三件事绑在一起，故合成一件而不是两面各拼一次：
//   ① 可用额只读展示（走 `formatCapacityQuote` 容量门，方向向下——显示多于实际持有就是骗点 Max）
//   ② 25% / 50% / Max 快捷填入（金额由 `@sigla/funds/shell` 的 `fundingAmountPresets` 按资产协议精度截尾，
//      壳内零金融派生）。⚠️ 填入值**不过** kernel 的 `formatInputQuote` 输入门：那道门写死 2dp
//      （`QUOTE_DISPLAY_DECIMALS`），而这里要保住 route 的 6 位 USDC 精度——按 2dp 回填会把
//      0.00xxxx 的尾数吞掉，用户点 Max 后余额里留一笔取不出来的灰尘。值本身已由 domain 的容量门
//      （FLOOR 到资产精度 `decimals`）量化过，`.toFixed()` 只是序列化，不是第二次舍位。
//   ③ 金额非法时的报错**贴在输入框正下方**（不塞进 CTA label：disabled 按钮在 VoiceOver 下不可用，
//      挂它身上的报错读屏念不到，且反馈离出错点隔了半屏）
//
// 🔒 **为什么不走 `Field` 盒式原语**（`ui/primitives/input/AGENTS.md` 要求不走原语时给具名理由）：这不是一个
//    「外框 + 输入 + 单位」的字段盒，而是稿的**金额卡**——框内还要装可用额、快捷比例 chip 行与报错行，
//    金额本体是 26px 大号数字。`Field` 的浮动 label + md/sm/ticket/auth 四档度量表达不了这个版式
//    （把可用额与 chip 塞进它的 `left`/`onClear` 槽只会把那两个槽撑变形）。输入**本体**照规矩仍是
//    `Input`，只有外框是本件自己排的；
//    三个面共用这一份，故全仓仍只有一处这样的框。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { fundingAmountPresets } from "@sigla/funds/shell";
import { formatCapacityQuote } from "@sigla/shared-kernel";

import { FieldError, Input } from "../../ui";
import { retainValidFundingAmountInput } from "./fundingRoutePresentation";

/** 稿的三档快捷比例；Max = 100%，与前两档同一条截尾路径。 */
const PERCENT_CHIPS = [25, 50] as const;

interface Props {
  readonly asset: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  /** 该方向的容量上限（充值=钱包余额 / 提现=mode-aware 可提额）；未就绪为 null。 */
  readonly capacity: BigNumber | null;
  /**
   * 快捷比例的量化精度 = 资产协议精度（USDC route 传 `route.balance.decimals`，USDT 兑换传 USDT
   * 精度）。由数据源给出，壳不写 6 这个数。
   */
  readonly decimals: number;
  /** 金额非法的原因；合法或「还没填」为 null。 */
  readonly errorText: string | null;
  /** 输入框锚点；Max chip 用 `${testID}-max`、报错行用 `${testID}-error`。 */
  readonly testID: string;
}

export function FundingAmountField({
  asset,
  value,
  onChange,
  capacity,
  decimals,
  errorText,
  testID,
}: Props) {
  const { t, i18n } = useLingui();
  const presets = fundingAmountPresets(decimals, capacity);

  return (
    <View className="rounded-card bg-fill-2 px-4 py-3.5">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="font-normal text-body text-muted-foreground">{t`Amount`}</Text>
        {capacity !== null && (
          <Text testID={`${testID}-capacity`} className="font-mono text-label text-text-3">
            {i18n._(
              msg({
                message: `${ph({ capacity: formatCapacityQuote(capacity) })} ${ph({ asset })} available`,
              }),
            )}
          </Text>
        )}
      </View>
      <View className="mt-1.5 flex-row items-baseline gap-2">
        <Input
          testID={testID}
          accessibilityLabel={t`Amount`}
          value={value}
          onChangeText={(next) => onChange(retainValidFundingAmountInput(next, value))}
          placeholder="0.00"
          keyboardType="decimal-pad"
          className="flex-1 p-0 text-display-sm font-bold tabular-nums text-foreground"
        />
        <Text className="font-normal text-body text-text-3">{asset}</Text>
      </View>
      {errorText !== null && (
        <FieldError testID={`${testID}-error`} className="mt-2">
          {errorText}
        </FieldError>
      )}
      {presets !== null && (
        <View className="-ml-2.5 mt-3 flex-row items-center">
          {PERCENT_CHIPS.map((percent) => (
            <PercentAction
              key={percent}
              testID={`${testID}-percent-${percent}`}
              label={`${percent}%`}
              onPress={() => onChange(presets[percent].toFixed())}
            />
          ))}
          <PercentAction
            testID={`${testID}-max`}
            label={t`Max`}
            onPress={() => onChange(presets[100].toFixed())}
          />
        </View>
      )}
    </View>
  );
}

/** 稿的透明底文字按钮：12/600 muted-foreground，内边距 4×10（首个靠负 margin 对齐左缘）。 */
function PercentAction({
  label,
  onPress,
  testID,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} className="px-2.5 py-1">
      <Text className="text-label font-semibold text-muted-foreground">{label}</Text>
    </Pressable>
  );
}
