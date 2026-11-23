// 开仓附带的离场单（SIG-210，spec §14.4 / SIG-208）：止损、止盈（关 / 一档 / 分批）、追踪止损。百分比相对持仓均价（止损可改成相对信号
// 收盘价，只限市价开仓）；分批止盈每档平一部分，没分完的留在仓位里。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Plus, X } from "lucide-react";

import type {
  ActionField,
  ActionNumberField,
  EntryType,
  ExitView,
  LevelKind,
  LevelView,
  RuleEditorAction,
  TakeProfitMode,
} from "@sigla/strategy";
import { Button } from "@sigla/uikit/ui/button";
import { FieldDescription } from "@sigla/uikit/ui/field";
import { Switch } from "@sigla/uikit/ui/switch";

import { NumberInputField, SegmentField } from "./EditorFields";

type LevelField = "stopLoss" | "takeProfit" | "tierLevel" | "trailingDistance";

/** 分批止盈的档位下标（exactOptionalPropertyTypes：没有档位就不带这个键）。 */
const tierOf = (tier: number | undefined) => (tier === undefined ? {} : { tier });

export interface ActionFormProps {
  readonly ruleId: string;
  readonly dispatch: (action: RuleEditorAction) => void;
  /** 某个字段上的问题（人话）。 */
  readonly errorOf: (field: ActionField, tier?: number) => string | null;
}

function LevelInput({
  label,
  level,
  field,
  numberField,
  tier,
  ruleId,
  dispatch,
  errorOf,
}: ActionFormProps & {
  readonly label: string;
  readonly level: LevelView;
  readonly field: LevelField;
  readonly numberField: ActionNumberField;
  readonly tier?: number;
}) {
  const { t } = useLingui();
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <NumberInputField
          label={label}
          value={level.value.text}
          unit={level.kind === "percent" ? "%" : "USDC"}
          error={errorOf(numberField, tier)}
          onChange={(text) =>
            dispatch({ type: "setActionNumber", ruleId, field: numberField, ...tierOf(tier), text })
          }
          testId={`rule-action-${numberField}`}
        />
      </div>
      <div className="pt-5">
        <SegmentField<LevelKind>
          label={t`Measured as`}
          value={level.kind}
          options={[
            { value: "percent", label: "%" },
            { value: "price", label: t`Price` },
          ]}
          onChange={(kind) =>
            dispatch({ type: "setLevelKind", ruleId, field, ...tierOf(tier), kind })
          }
        />
      </div>
    </div>
  );
}

function TakeProfitFields({ exit, ...props }: ActionFormProps & { readonly exit: ExitView }) {
  const { t, i18n } = useLingui();
  const { ruleId, dispatch, errorOf } = props;
  const { takeProfit } = exit;
  return (
    <div className="flex flex-col gap-3">
      <SegmentField<TakeProfitMode>
        label={t`Take profit`}
        value={takeProfit.mode}
        options={[
          { value: "off", label: t({ message: "Off", context: "toggle-state" }) },
          { value: "one", label: t`One` },
          { value: "steps", label: t`Steps` },
        ]}
        onChange={(mode) => dispatch({ type: "setTakeProfitMode", ruleId, mode })}
        testId="rule-action-take-profit-mode"
      />
      {takeProfit.mode === "one" ? (
        <LevelInput
          {...props}
          label={t`Take profit at`}
          level={takeProfit.level}
          field="takeProfit"
          numberField="takeProfit"
        />
      ) : null}
      {takeProfit.mode === "steps" ? (
        <div className="flex flex-col gap-3">
          {takeProfit.tiers.map((tier, index) => {
            const step = index + 1;
            return (
              // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- 分批档位没有 ID，按位置寻址（编辑动作也按下标 tier），位置即身份
              <div key={index} className="border-border flex flex-col gap-2 border-l-2 pl-3">
                <div className="flex items-center justify-between">
                  <span className="text-label font-medium">
                    {i18n._(msg({ message: `Step ${ph({ step })}` }))}
                  </span>
                  <Button
                    variant="ghost"
                    size="small"
                    iconOnly
                    aria-label={i18n._(msg({ message: `Remove step ${ph({ step })}` }))}
                    title={t`Remove`}
                    disabled={takeProfit.tiers.length <= 1}
                    onClick={() => dispatch({ type: "removeTier", ruleId, tier: index })}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
                <LevelInput
                  {...props}
                  label={t`Price level`}
                  level={tier.level}
                  field="tierLevel"
                  numberField="tierLevel"
                  tier={index}
                />
                <NumberInputField
                  label={t`Close`}
                  value={tier.qtyPercent}
                  unit={t`% of position`}
                  error={errorOf("tierQty", index)}
                  onChange={(text) =>
                    dispatch({
                      type: "setActionNumber",
                      ruleId,
                      field: "tierQty",
                      tier: index,
                      text,
                    })
                  }
                  testId="rule-action-tierQty"
                />
              </div>
            );
          })}
          <Button
            variant="ghost"
            size="small"
            className="self-start"
            leftIcon={<Plus aria-hidden="true" />}
            disabled={takeProfit.tiers.length >= 10}
            onClick={() => dispatch({ type: "addTier", ruleId })}
            data-testid="rule-action-add-tier"
          >
            {t`Add step`}
          </Button>
          <FieldDescription>
            {takeProfit.unallocatedPercent === null || takeProfit.unallocatedPercent === "0"
              ? t`Each step closes part of the position.`
              : i18n._(
                  msg({
                    message: `Each step closes part of the position. ${ph({ rest: takeProfit.unallocatedPercent })}% stays open.`,
                  }),
                )}
          </FieldDescription>
          {errorOf("takeProfitTiers") === null ? null : (
            <span className="text-destructive text-label">{errorOf("takeProfitTiers")}</span>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** 开仓的离场单；`exit` 为 null = 三张都没开。 */
export function ExitOrderFields({
  exit,
  entryType,
  ...props
}: ActionFormProps & { readonly exit: ExitView | null; readonly entryType: EntryType }) {
  const { t } = useLingui();
  const { ruleId, dispatch, errorOf } = props;
  const stopLoss = exit?.stopLoss ?? null;
  const trailing = exit?.trailingStop ?? null;
  return (
    <div className="flex flex-col gap-4">
      <Switch
        size="md"
        label={t`Stop loss`}
        description={t`Placed with the entry`}
        checked={stopLoss !== null}
        onCheckedChange={(on) => dispatch({ type: "setExitOrder", ruleId, order: "stopLoss", on })}
        data-testid="rule-action-stop-loss"
      />
      {stopLoss === null ? null : (
        <>
          <LevelInput
            {...props}
            label={t`Stop at`}
            level={stopLoss}
            field="stopLoss"
            numberField="stopLoss"
          />
          {stopLoss.kind === "percent" && entryType === "market" ? (
            <SegmentField<"entry" | "signalClose">
              label={t`Measured from`}
              value={stopLoss.reference}
              options={[
                { value: "entry", label: t`Entry price` },
                { value: "signalClose", label: t`Signal close` },
              ]}
              onChange={(reference) => dispatch({ type: "setStopReference", ruleId, reference })}
            />
          ) : null}
          {errorOf("stopReference") === null ? null : (
            <span className="text-destructive text-label">{errorOf("stopReference")}</span>
          )}
        </>
      )}
      {exit === null ? (
        <SegmentField<TakeProfitMode>
          label={t`Take profit`}
          value="off"
          options={[
            { value: "off", label: t({ message: "Off", context: "toggle-state" }) },
            { value: "one", label: t`One` },
            { value: "steps", label: t`Steps` },
          ]}
          onChange={(mode) => dispatch({ type: "setTakeProfitMode", ruleId, mode })}
          testId="rule-action-take-profit-mode"
        />
      ) : (
        <TakeProfitFields {...props} exit={exit} />
      )}
      <Switch
        size="md"
        label={t`Trailing stop`}
        description={t`Follows the price at a set distance`}
        checked={trailing !== null}
        onCheckedChange={(on) =>
          dispatch({ type: "setExitOrder", ruleId, order: "trailingStop", on })
        }
        data-testid="rule-action-trailing-stop"
      />
      {trailing === null ? null : (
        <>
          <LevelInput
            {...props}
            label={t`Distance`}
            level={trailing.distance}
            field="trailingDistance"
            numberField="trailingDistance"
          />
          <Switch
            size="md"
            label={t`Start trailing at a price`}
            description={t`Off = trails from the entry`}
            checked={trailing.activation !== null}
            onCheckedChange={(on) => dispatch({ type: "setTrailingActivation", ruleId, on })}
          />
          {trailing.activation === null ? null : (
            <NumberInputField
              label={t`Start at`}
              value={trailing.activation.text}
              unit="USDC"
              error={errorOf("trailingActivation")}
              onChange={(text) =>
                dispatch({ type: "setActionNumber", ruleId, field: "trailingActivation", text })
              }
            />
          )}
        </>
      )}
      {errorOf("exit") === null ? null : (
        <span className="text-destructive text-label">{errorOf("exit")}</span>
      )}
    </div>
  );
}
