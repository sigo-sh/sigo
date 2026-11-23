// 交易限额（SIGLA-1833，ADR-0218 §2 / §3）——overlay `/bot-trading-policy`，Bot 设置「Trading limits」行进入。调松只在手机：
// 本屏是唯一能切「闸内自动」、调高额度 / 预算 / 价格保护 / 杠杆、扩白名单的地方（服务端按会话再判一次）。切到闸内自动先过风险确认。
// 草稿是本地字符串，保存整份替换；越界由服务端 422 带字段回来标红。底线（kill switch / 日亏 / action 预算）不能关，只能调。
// 连过自定义端点时在档位组下告知「端点上的下单每笔确认，自动档不生效」（稿 `mobile-bot-trading-limits`，SIGLA-1997，ADR-0241 §5）。
// 顶部是 kill switch 的拉下 / 解除（SIGLA-2343，解除只在手机），实盘部署页的 kill switch 横幅与实盘启动检查都指到这里。
import { useState } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useBotCredentials } from "@sigla/model-access";
import { hasCustomEndpoint } from "@sigla/model-access/shell";
import {
  useSaveTradingPolicy,
  useTradingPolicy,
  type TradingPolicyDimension,
  type TradingPolicyView,
} from "@sigla/trade-execution";
import { TradingPolicyError } from "@sigla/trade-execution/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Button,
  Callout,
  Field,
  FieldError,
  FormScrollView,
  Header,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  StatePanel,
  Toggle,
  useConfirmDestructive,
} from "../../../ui";
import { useBotOwnerSession } from "../useBotOwnerSession";
import { BotKillSwitch } from "./BotKillSwitch";
import { draftOf, policyOf, type TradingPolicyDraft } from "./tradingPolicyDraft";

export function BotTradingPolicyScreen() {
  const { t } = useLingui();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const query = useTradingPolicy(session, demand);
  const endpoint = hasCustomEndpoint(useBotCredentials(session, demand).data ?? []);

  return (
    <Screen surface="grouped" underHeader testID="bot-trading-policy-screen">
      <Header title={t`Trading limits`} border={false} />
      {query.isError ? (
        <StatePanel
          testID="bot-trading-policy-error"
          fill
          tone="short"
          message={t`Couldn’t reach Sigla. Check your connection and try again.`}
          onRetry={() => void query.refetch()}
        />
      ) : query.data === undefined ? (
        <LoadingPanel testID="bot-trading-policy-loading" fill />
      ) : (
        // 草稿只在首次拿到视图时取初值；保存成功由回调用服务端规范化后的值重置。不按 updatedAt 重挂：重挂会把
        // 进行中的 mutate 回调（成功提示）随旧组件一起作废
        <PolicyForm session={session} view={query.data} endpoint={endpoint} />
      )}
    </Screen>
  );
}

type DraftField = Exclude<keyof TradingPolicyDraft, "mode">;

function PolicyForm({
  session,
  view,
  endpoint,
}: {
  session: ReturnType<typeof useBotOwnerSession>;
  view: TradingPolicyView;
  /** 连过自定义端点：档位组下常驻告知每笔确认。 */
  endpoint: boolean;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState(() => draftOf(view.policy));
  const save = useSaveTradingPolicy(session);
  const confirmRisk = useConfirmDestructive();
  const set = (field: DraftField) => (text: string) => setDraft({ ...draft, [field]: text });
  const failure = save.error instanceof TradingPolicyError ? save.error : null;
  const invalidField = failure?.failure === "invalid_policy" ? failure.field : null;
  const fieldError = (field: TradingPolicyDimension) =>
    invalidField === field ? (
      <FieldError testID={`bot-trading-policy-${field}-error`}>
        {t`Outside the allowed range.`}
      </FieldError>
    ) : null;

  const setAuto = (auto: boolean) => {
    if (!auto) {
      setDraft({ ...draft, mode: "per_trade" });
      return;
    }
    confirmRisk({
      message: t`The bot will place orders within these limits without asking you first. Orders above a limit still wait for your confirmation. You can stop all bot trading at any time.`,
      confirmLabel: t`Allow automatic orders`,
      onConfirm: () => setDraft({ ...draft, mode: "auto" }),
    });
  };

  const onSave = () =>
    save.mutate(policyOf(draft), {
      onSuccess: (saved) => {
        setDraft(draftOf(saved.policy));
        notify(t`Trading limits saved.`, "success");
      },
    });

  return (
    <FormScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-[24px] px-gutter pb-10 pt-[12px]"
    >
      <BotKillSwitch session={session} killSwitch={view.killSwitch} />

      <SettingsGroup
        footer={
          draft.mode === "auto"
            ? t`Orders within the limits below are placed right away. Anything above a limit, from a routine without automatic orders, or after reading web content waits for you.`
            : t`Every bot order waits for you to confirm it.`
        }
      >
        <SettingsRow
          testID="bot-trading-policy-auto"
          label={t`Auto-place within limits`}
          control={
            <Toggle
              testID="bot-trading-policy-auto-toggle"
              on={draft.mode === "auto"}
              accessibilityLabel={t`Auto-place within limits`}
              onChange={setAuto}
            />
          }
        />
      </SettingsGroup>

      {endpoint && (
        <Callout
          tone="warning"
          testID="bot-trading-policy-custom-endpoint"
          title={t`Custom endpoints: every order needs your confirmation`}
        >
          {t`Automatic orders don’t apply to models on a custom endpoint. Later orders in a chat where one replied wait for you too.`}
        </Callout>
      )}

      <SettingsGroup
        caption={t`Limits`}
        footer={t`Above these, an order waits for your confirmation.`}
      >
        <View className="gap-3 py-3">
          <Field
            testID="bot-trading-policy-order"
            label={t`Per order`}
            unit="USD"
            inputMode="decimal"
            value={draft.maxOrderNotionalUsd}
            onChangeText={set("maxOrderNotionalUsd")}
          />
          {fieldError("maxOrderNotionalUsd")}
          <Field
            testID="bot-trading-policy-daily"
            label={t`Per day`}
            unit="USD"
            inputMode="decimal"
            value={draft.maxDailyNotionalUsd}
            onChangeText={set("maxDailyNotionalUsd")}
          />
          {fieldError("maxDailyNotionalUsd")}
        </View>
      </SettingsGroup>

      <SettingsGroup
        caption={t`Always on`}
        footer={t`These can be adjusted but never turned off. The loss limit counts your whole account over the last 24 hours, including your own trades; reduce-only orders are still allowed. Action budgets leave room for your own trading on Hyperliquid.`}
      >
        <View className="gap-3 py-3">
          <Field
            testID="bot-trading-policy-loss"
            label={t`Daily loss limit`}
            unit="USD"
            inputMode="decimal"
            value={draft.maxDailyLossUsd}
            onChangeText={set("maxDailyLossUsd")}
          />
          {fieldError("maxDailyLossUsd")}
          <Field
            testID="bot-trading-policy-actions-day"
            label={t`Bot actions per day`}
            inputMode="numeric"
            value={draft.dailyActionBudget}
            onChangeText={set("dailyActionBudget")}
          />
          {fieldError("dailyActionBudget")}
          <Field
            testID="bot-trading-policy-actions-minute"
            label={t`Bot actions per minute`}
            inputMode="numeric"
            value={draft.perMinuteActionLimit}
            onChangeText={set("perMinuteActionLimit")}
          />
          {fieldError("perMinuteActionLimit")}
        </View>
      </SettingsGroup>

      <SettingsGroup
        caption={t`Order checks`}
        footer={t`Price protection rejects limit prices this far worse than the mark price. Leave leverage empty to use Hyperliquid’s limit, and markets empty to allow all.`}
      >
        <View className="gap-3 py-3">
          <Field
            testID="bot-trading-policy-price"
            label={t`Price protection`}
            unit="%"
            inputMode="decimal"
            value={draft.maxAdverseDeviationPct}
            onChangeText={set("maxAdverseDeviationPct")}
          />
          {fieldError("maxAdverseDeviationPct")}
          <Field
            testID="bot-trading-policy-leverage"
            label={t`Max leverage`}
            unit="x"
            inputMode="numeric"
            value={draft.maxLeverage}
            onChangeText={set("maxLeverage")}
          />
          {fieldError("maxLeverage")}
          <Field
            testID="bot-trading-policy-markets"
            label={t`Allowed markets`}
            mono={false}
            autoCapitalize="characters"
            value={draft.marketAllowlist}
            onChangeText={set("marketAllowlist")}
          />
          {fieldError("marketAllowlist")}
        </View>
      </SettingsGroup>

      {failure !== null && failure.failure !== "invalid_policy" && (
        <FieldError testID="bot-trading-policy-save-error">
          {failure.failure === "phone_required"
            ? t`Raising limits needs your phone session. Sign in again and retry.`
            : t`Couldn’t save. Check your connection and try again.`}
        </FieldError>
      )}
      <Button
        testID="bot-trading-policy-save"
        variant="primary"
        full
        loading={save.isPending}
        onPress={onSave}
      >
        {t`Save`}
      </Button>
    </FormScrollView>
  );
}
