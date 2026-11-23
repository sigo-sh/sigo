// 交易设置面 sheet body（SIGLA-522）—— 交易页齿轮拉起的扁平设置面，perps / spot 共用一份。
//
// 🔒 **准入规则（SIGLA-522 确立，后续加行沿用）**：设置面里的每一行，必须对应一个 Mobile 侧**真实存在的
// 消费者**。共享 `@sigla/trade-settings` store 里有字段不构成充分条件——`soundEnabled`
// 在 Mobile 侧仍零消费者，画出来就是假开关，把「没做」伪装成「做了」。
// 加行前先证明消费者存在，否则该字段各自是独立功能票。
// （`displayVerboseErrors` 于 SIGLA-501 出列：Enable Trading 连签失败与 Deposit 写失败两处已真实消费它。
//   `skipMarketCloseConfirm` 于 SIGLA-527 出列：市价平仓最终 CTA 后的只读 review 消费它；
//   `skipReverseConfirm` 本就有 `PositionsOrdersPanel` 这个消费者，缺的只是「关掉后再打开」的入口。
//   `holdToCloseAll` 于 SIGLA-1027 入列：消费者是全部平仓 sheet 的长按确认键 `CloseAllSheet`。）
//
// 形状：扁平、零下钻——sheet host 是单一常驻 modal，没有栈也没有返回路径（ADR-0063），
// 「一行 → chevron → 二级页」需要 nav stack，这里没有。Max slippage（SIGLA-486）已按此 inline 展开，
// 后续 Order confirmation（SIGLA-500）等行同理。
//
// presentational：当前值与回调由父注入，本体不读 store、不调 sheet host。
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { OrderEntryMode } from "@sigla/trade-settings";
import {
  maxSlippageBpsToPercent,
  normalizeMaxSlippagePercentInput,
  percentToMaxSlippageBps,
} from "@sigla/trading-kernel";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, Input, SheetHeader, SheetScrollView, Toggle } from "../../ui";

const ORDER_ENTRY_MODES: readonly OrderEntryMode[] = ["single-submit", "dual-submit"];

/** 确认段里的一行：左标题、右开关。各行同形，故行本体只此一份。 */
function ConfirmationToggleRow({
  label,
  on,
  onChange,
  testID,
}: {
  readonly label: string;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
  readonly testID: string;
}) {
  return (
    <View className="flex-row items-center justify-between gap-3 py-3.5">
      <Text className="min-w-0 flex-1 text-title font-semibold text-foreground">{label}</Text>
      <Toggle on={on} onChange={onChange} testID={testID} accessibilityLabel={label} />
    </View>
  );
}

/**
 * 二次确认段（SIGLA-500 起，SIGLA-527 补齐）—— 段序照 web 抽屉：Order entry mode → Confirmations → Slippage；
 * 三行的标签与顺序逐字复用 web 源（packages/trade-settings/src/ui/ConfirmationsField.tsx）。
 *
 * - `Order confirmation` 决定**标准 place-order 路径**（perps / spot 的普通 Buy / Sell）提交前弹不弹订单 review。
 * - `Market close` 决定持仓平仓 sheet 在 **Market 模式**点最终 CTA 之后弹不弹只读 review（composer 本身不受它影响）。
 * - `Reverse position` 决定持仓行反手弹不弹确认 sheet。
 * - `Hold to close all positions`（SIGLA-1027）决定全部平仓 sheet 的确认键要不要长按满时长才提交；
 *   本就是正向值，不取反。
 *
 * 🔒 **前三行都以「确认开着吗」正向呈现**：`confirmBeforeOrder` 本就是正向值，另两个 store 存的是
 * `skip*`（反向），取反收在容器 `TradeSettingsSheet` 里一处，本 body 只认正向值。
 * 三处各自 sheet 里的「不再提示」写的是同一批共享值，两处天然双向同步。写它们既不签名也不下单。
 */
function ConfirmationsSection({
  confirmBeforeOrder,
  onChangeConfirmBeforeOrder,
  confirmMarketClose,
  onChangeConfirmMarketClose,
  confirmReverse,
  onChangeConfirmReverse,
  holdToCloseAll,
  onChangeHoldToCloseAll,
}: {
  readonly confirmBeforeOrder: boolean;
  readonly onChangeConfirmBeforeOrder: (on: boolean) => void;
  readonly confirmMarketClose: boolean;
  readonly onChangeConfirmMarketClose: (on: boolean) => void;
  readonly confirmReverse: boolean;
  readonly onChangeConfirmReverse: (on: boolean) => void;
  readonly holdToCloseAll: boolean;
  readonly onChangeHoldToCloseAll: (on: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    <View className="gap-1">
      <Text className="text-caption font-bold uppercase tracking-[0.06em] text-text-3">
        {t`Confirmations`}
      </Text>
      <ConfirmationToggleRow
        label={t`Order confirmation`}
        on={confirmBeforeOrder}
        onChange={onChangeConfirmBeforeOrder}
        testID="order-confirmation-toggle"
      />
      <ConfirmationToggleRow
        label={t`Market close`}
        on={confirmMarketClose}
        onChange={onChangeConfirmMarketClose}
        testID="market-close-confirmation-toggle"
      />
      <ConfirmationToggleRow
        label={t`Reverse position`}
        on={confirmReverse}
        onChange={onChangeConfirmReverse}
        testID="reverse-confirmation-toggle"
      />
      <ConfirmationToggleRow
        label={t`Hold to close all positions`}
        on={holdToCloseAll}
        onChange={onChangeHoldToCloseAll}
        testID="hold-to-close-all-toggle"
      />
    </View>
  );
}

/**
 * Interface 段（SIGLA-501）—— 目前只有 `Display Verbose Errors` 一行：默认 OFF，开启后**只**给
 * 签名 / 授权与资金写失败追加一条命中闭合 allowlist 的、净化且限长的技术原因（`PresentationErrorText`），
 * 稳定摘要在两种模式下都原样保留。它不改写普通 HL order accepted/rejected/partial/unknown 的分类与文案
 * （那条路径走 `orderFeedbackText` 的既有投影，与本开关正交）。段名与两条文案逐字复用 web 源串
 * （packages/trade-settings/src/ui/InterfaceSettingsField.tsx）。写它既不签名也不下单。
 */
function DisplayVerboseErrorsRow({
  displayVerboseErrors,
  onChangeDisplayVerboseErrors,
}: {
  readonly displayVerboseErrors: boolean;
  readonly onChangeDisplayVerboseErrors: (on: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    <View className="gap-1">
      <Text className="text-caption font-bold uppercase tracking-[0.06em] text-text-3">
        {t`Interface`}
      </Text>
      <View className="flex-row items-center justify-between gap-3 py-3.5">
        <View className="min-w-0 flex-1">
          <Text className="text-title font-semibold text-foreground">{t`Display Verbose Errors`}</Text>
          <Text className="font-normal mt-1 text-label leading-relaxed text-text-3">
            {t`Show sanitized technical details for signing and funding failures`}
          </Text>
        </View>
        <Toggle
          on={displayVerboseErrors}
          onChange={onChangeDisplayVerboseErrors}
          testID="display-verbose-errors-toggle"
          accessibilityLabel={t`Display Verbose Errors`}
        />
      </View>
    </View>
  );
}

/**
 * Network 段（SIGLA-1022）—— `Transaction Delay Protection`：默认 ON，开着时 agent 签名的交易写动作带
 * `expiresAfter = 签名时刻 + 15s`，超时由交易所拒单；消费者是 boot 里的 `startTransactionExpiryBridge`
 * （mobile 下单 / 撤单 / 改单经同一 exchange client 签名时现取）。段名与文案逐字复用 web 源串
 * （packages/trade-settings/src/ui/TransactionDelayProtectionField.tsx）。写它既不签名也不下单。
 */
function TransactionDelayProtectionRow({
  transactionDelayProtection,
  onChangeTransactionDelayProtection,
}: {
  readonly transactionDelayProtection: boolean;
  readonly onChangeTransactionDelayProtection: (on: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    <View className="gap-1">
      <Text className="text-caption font-bold uppercase tracking-[0.06em] text-text-3">
        {t`Network`}
      </Text>
      <View className="flex-row items-center justify-between gap-3 py-3.5">
        <View className="min-w-0 flex-1">
          <Text className="text-title font-semibold text-foreground">{t`Transaction Delay Protection`}</Text>
          <Text className="font-normal mt-1 text-label leading-relaxed text-text-3">
            {t`Reject trading actions not accepted by the exchange within 15 seconds`}
          </Text>
        </View>
        <Toggle
          on={transactionDelayProtection}
          onChange={onChangeTransactionDelayProtection}
          testID="transaction-delay-protection-toggle"
          accessibilityLabel={t`Transaction Delay Protection`}
        />
      </View>
    </View>
  );
}

/** Spot Dusting 行的注入形状：值读服务端，`undefined` 整段不渲染（未连接钱包，无账户可读）。 */
export interface SpotDustingSetting {
  readonly enabled: boolean;
  /** 服务端值未到 / 写入中。 */
  readonly disabled: boolean;
  readonly onChange: (on: boolean) => void;
}

/**
 * Trading 段（SIGLA-1023）—— Spot Dusting：账户级**服务端**设置（HL 每日把 < 1 lot 且 ≤ 1 USD 的
 * spot 余额兑换掉，用户可退出）。不同于本面其余行，它不住共享偏好 store：容器从 `@sigla/spot` 读服务端值，
 * 切换发 agent 签名的 `spotUser.toggleSpotDusting`。段名与面向用户文案逐字复用 web 源串
 * （apps/web/src/layout/components/SpotDustingField.tsx）；协议对齐官方，文案用白话。
 */
function SpotDustingRow({ setting }: { readonly setting: SpotDustingSetting }) {
  const { t } = useLingui();
  return (
    <View className="gap-1">
      <Text className="text-caption font-bold uppercase tracking-[0.06em] text-text-3">
        {t`Trading`}
      </Text>
      <View className="flex-row items-center justify-between gap-3 py-3.5">
        <View className="min-w-0 flex-1">
          <Text className="text-title font-semibold text-foreground">{t`Auto-convert dust`}</Text>
          <Text className="font-normal mt-1 text-label leading-relaxed text-text-3">
            {t`Daily convert unsellable small spot balances to USDC (≤ $1)`}
          </Text>
        </View>
        <Toggle
          on={setting.enabled}
          onChange={setting.onChange}
          disabled={setting.disabled}
          testID="spot-dusting-toggle"
          accessibilityLabel={t`Auto-convert dust`}
        />
      </View>
    </View>
  );
}

/**
 * Max slippage 行（SIGLA-486）—— 只作用于**下单区普通即时市价单**；平仓 / 反手 / Close All
 * 固定 8%，独立 Stop/Take Market、attached TP/SL 与 position TP/SL 固定 10%，均不受此值影响
 * （`HyperliquidSlippagePolicy` 的常量表）。说明文案逐字复用 web SlippageField。
 *
 * 百分比 ↔ bps 的规范化、夹取与格式化全在 shared-kernel 的共享契约里（金融比率不在壳内用 `number` 重算）；
 * 本行只持有「编辑中间态」串（`""` / `"8."` 这类展示形态），失焦即丢回注入值。
 *
 * 提交时机 = **失焦 + 卸载时兜底 flush**：与 web 同为「编完才落库」，但多一道卸载 flush——sheet 可被
 * 下滑手势直接划走，划走时输入框随 body 卸载、拿不到可靠 blur，只认 blur 会让用户改完一划就丢值。
 * 反过来「随敲随落库」也不行：`8` 改 `0.5` 的途中会把 `0`（零保护）真写进去，恰好此时划走就静默停在错值。
 * 故中间态只留在本地 draft，落库点唯一（失焦 / 卸载），不可解析的中间态（空串）不落库、保留原值。
 * 写它既不签名也不下单。
 */
function MaxSlippageRow({
  maxSlippageBps,
  onCommitMaxSlippageBps,
}: {
  readonly maxSlippageBps: number;
  readonly onCommitMaxSlippageBps: (bps: number) => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<string | null>(null);

  const editText = (text: string) => {
    const normalized = normalizeMaxSlippagePercentInput(text);
    // 非法 token（字母 / 负号 / 第二个小数点）整串拒收：既不进编辑态，也不落库。
    if (normalized === null) return;
    setDraft(normalized);
  };

  const commitDraft = () => {
    if (draft !== null) {
      const bps = percentToMaxSlippageBps(draft);
      if (bps !== null) onCommitMaxSlippageBps(bps);
    }
    setDraft(null);
  };

  // 卸载兜底：下滑关 sheet 时 body 直接卸载，blur 不保证到达（同 OrderConfirmSheet 的取消信号取法）。
  const commitRef = useRef(commitDraft);
  useEffect(() => {
    commitRef.current = commitDraft;
  });
  useEffect(
    () => () => {
      commitRef.current();
    },
    [],
  );

  return (
    <View className="gap-1">
      <Text className="text-caption font-bold uppercase tracking-[0.06em] text-text-3">
        {t`Slippage`}
      </Text>
      <View className="flex-row items-center justify-between gap-3 py-3.5">
        <View className="min-w-0 flex-1">
          <Text className="text-title font-semibold text-foreground">{t`Max slippage`}</Text>
          <Text className="font-normal mt-1 text-label leading-relaxed text-text-3">
            {t`Market orders from the order form only`}
          </Text>
        </View>
        {/*
         * 🟠 设置行里这格**不走浮动 label 的 `Field`**（照稿 `screen-trade.jsx:2076-2100`，那里就是
         * 一个裸小输入盒）：框名已由左列的「Max slippage」+ 说明句承载，塞进框内既是读屏念两遍，
         * 也在 112pt 宽里装不下 13px 的 label。故这格用输入本体 `Input` 自行组框，不是回到手搓 TextInput。
         */}
        <View className="flex-row items-center gap-1 rounded-md bg-fill-2 px-2.5 py-[7px]">
          <Input
            testID="max-slippage-input"
            accessibilityLabel={t`Max slippage`}
            inputMode="decimal"
            value={draft ?? maxSlippageBpsToPercent(maxSlippageBps)}
            onChangeText={editText}
            onBlur={commitDraft}
            className="w-14 p-0 text-right text-body font-mono-semibold text-foreground"
          />
          <Text className="text-body font-medium text-text-3">%</Text>
        </View>
      </View>
    </View>
  );
}

export function TradeSettingsSheetView({
  orderEntryMode,
  onSelectOrderEntryMode,
  confirmBeforeOrder,
  onChangeConfirmBeforeOrder,
  confirmMarketClose,
  onChangeConfirmMarketClose,
  confirmReverse,
  onChangeConfirmReverse,
  holdToCloseAll,
  onChangeHoldToCloseAll,
  maxSlippageBps,
  onCommitMaxSlippageBps,
  transactionDelayProtection,
  onChangeTransactionDelayProtection,
  displayVerboseErrors,
  onChangeDisplayVerboseErrors,
  spotDusting,
}: {
  readonly orderEntryMode: OrderEntryMode;
  readonly onSelectOrderEntryMode: (mode: OrderEntryMode) => void;
  readonly confirmBeforeOrder: boolean;
  readonly onChangeConfirmBeforeOrder: (on: boolean) => void;
  /** 正向语义：开 = 市价平仓最终 CTA 后仍展示只读 review（store 存 skip，取反在容器）。 */
  readonly confirmMarketClose: boolean;
  readonly onChangeConfirmMarketClose: (on: boolean) => void;
  /** 正向语义：开 = 反手仍弹确认 sheet（store 存 skip，取反在容器）。 */
  readonly confirmReverse: boolean;
  readonly onChangeConfirmReverse: (on: boolean) => void;
  /** 开 = 全部平仓确认键需长按满时长才提交（SIGLA-1027）。 */
  readonly holdToCloseAll: boolean;
  readonly onChangeHoldToCloseAll: (on: boolean) => void;
  readonly maxSlippageBps: number;
  readonly onCommitMaxSlippageBps: (bps: number) => void;
  readonly transactionDelayProtection: boolean;
  readonly onChangeTransactionDelayProtection: (on: boolean) => void;
  readonly displayVerboseErrors: boolean;
  readonly onChangeDisplayVerboseErrors: (on: boolean) => void;
  readonly spotDusting?: SpotDustingSetting | undefined;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  // 文案逐字复用 web 侧源串（packages/trade-settings/src/ui/OrderEntryModeField.tsx），两壳 Published Language 一致。
  const labels: Record<OrderEntryMode, string> = {
    "single-submit": t`Single button`,
    "dual-submit": t`Dual buttons`,
  };
  const descriptions: Record<OrderEntryMode, string> = {
    "single-submit": t`Select Buy / Long or Sell / Short, then place the order`,
    "dual-submit": t`Submit directly with Buy / Long or Sell / Short`,
  };

  return (
    // large 档：根 flex-1 撑满 sheet（宿主 Perps/Spot `size="large"`，同 Routine 表单）
    <View className="flex-1">
      <SheetHeader title={t`Trade settings`} titleTestID="trade-settings-title" />
      <SheetScrollView underHeader contentContainerClassName="pt-[12px]">
        <View testID="trade-settings-sheet" className="gap-4 px-5">
          <View className="gap-1">
            <Text className="text-caption font-bold uppercase tracking-[0.06em] text-text-3">
              {t`Order entry mode`}
            </Text>
            <View accessibilityRole="radiogroup" className="gap-1">
              {ORDER_ENTRY_MODES.map((mode) => {
                const on = orderEntryMode === mode;
                return (
                  <Pressable
                    key={mode}
                    testID={`order-entry-mode-${mode}`}
                    accessibilityRole="radio"
                    accessibilityLabel={labels[mode]}
                    // 整行是一个可访问元素（选中态挂在行上），行内说明文字不会被单独朗读，
                    // 故说明必须走 hint——否则读屏用户只听得到「Single button」四个字。
                    accessibilityHint={descriptions[mode]}
                    accessibilityState={{ selected: on }}
                    onPress={() => onSelectOrderEntryMode(mode)}
                    className="flex-row items-start justify-between gap-3 border-b border-hair py-3.5"
                  >
                    <View className="flex-1">
                      <Text
                        className={`text-title font-bold ${on ? "text-primary" : "text-foreground"}`}
                      >
                        {labels[mode]}
                      </Text>
                      <Text className="font-normal mt-1 text-label leading-relaxed text-text-3">
                        {descriptions[mode]}
                      </Text>
                    </View>
                    {on && (
                      <View testID={`order-entry-mode-checked-${mode}`}>
                        <Icon name="checkmark" size={18} color={colors.primary} />
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>

          <ConfirmationsSection
            confirmBeforeOrder={confirmBeforeOrder}
            onChangeConfirmBeforeOrder={onChangeConfirmBeforeOrder}
            confirmMarketClose={confirmMarketClose}
            onChangeConfirmMarketClose={onChangeConfirmMarketClose}
            confirmReverse={confirmReverse}
            onChangeConfirmReverse={onChangeConfirmReverse}
            holdToCloseAll={holdToCloseAll}
            onChangeHoldToCloseAll={onChangeHoldToCloseAll}
          />

          <MaxSlippageRow
            maxSlippageBps={maxSlippageBps}
            onCommitMaxSlippageBps={onCommitMaxSlippageBps}
          />

          <TransactionDelayProtectionRow
            transactionDelayProtection={transactionDelayProtection}
            onChangeTransactionDelayProtection={onChangeTransactionDelayProtection}
          />

          {spotDusting !== undefined && <SpotDustingRow setting={spotDusting} />}

          <DisplayVerboseErrorsRow
            displayVerboseErrors={displayVerboseErrors}
            onChangeDisplayVerboseErrors={onChangeDisplayVerboseErrors}
          />
        </View>
      </SheetScrollView>
    </View>
  );
}
