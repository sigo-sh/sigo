// 右栏「动作」（SIG-210，spec §14.3 / §14.4）：「Do this」按规则所在组给选项——进出场组 6 种（开仓、加仓、减仓、平仓、跳过、只通知），
// 离场单管理组 2 种（移动止损、改止盈）；下面按种类出字段，末尾「Also notify me」（只通知与离场单管理动作没有这一项）。规则不能改
// 杠杆、不能停止部署，所以表单里没有这两项。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  ActionKind,
  ActionView,
  EntryExitActionKind,
  EntryType,
  ExitManagementActionKind,
  RuleItemView,
  SizeKind,
  SizeView,
} from "@sigla/strategy";
import { FieldError } from "@sigla/uikit/ui/field";
import { Switch } from "@sigla/uikit/ui/switch";

import { NumberInputField, SegmentField, SelectField } from "./EditorFields";
import { actionIssue, actionLevelIssues } from "./editorSelection";
import { ExitOrderFields, type ActionFormProps } from "./ExitOrderFields";
import { actionKindName, entryTypeName, issueText, sizeKindName } from "./ruleCopy";

const ENTRY_EXIT_KINDS: readonly EntryExitActionKind[] = [
  "open",
  "add",
  "reduce",
  "close",
  "skip",
  "notify",
];
const EXIT_MANAGEMENT_KINDS: readonly ExitManagementActionKind[] = ["moveStop", "moveTakeProfit"];
const ENTRY_TYPES: readonly EntryType[] = ["market", "limit", "stop", "stopLimit"];
const SIZE_KINDS: readonly SizeKind[] = ["percent_of_equity", "cash", "fixed", "risk"];
/** 开仓可以不写数量（引擎缺省）。 */
const DEFAULT_SIZE = "default";

function sizeUnit(i18n: ReturnType<typeof useLingui>["i18n"], kind: SizeKind): string {
  switch (kind) {
    case "percent_of_equity":
      return i18n._(msg`% of equity`);
    case "cash":
      return "USDC";
    case "fixed":
      return i18n._(msg`coins`);
    case "risk":
      return i18n._(msg`% of equity at risk`);
  }
}

function SizeFields({
  size,
  allowDefault,
  ...props
}: ActionFormProps & { readonly size: SizeView | null; readonly allowDefault: boolean }) {
  const { t, i18n } = useLingui();
  const { ruleId, dispatch, errorOf } = props;
  const options = [
    ...(allowDefault
      ? [{ value: DEFAULT_SIZE, label: t({ message: "Default", context: "position-size" }) }]
      : []),
    ...SIZE_KINDS.map((kind) => ({ value: kind, label: sizeKindName(i18n, kind) })),
  ];
  return (
    <>
      <SegmentField
        label={t`Size in`}
        value={size?.kind ?? DEFAULT_SIZE}
        options={options}
        onChange={(kind) =>
          dispatch({
            type: "setSizeKind",
            ruleId,
            kind: kind === DEFAULT_SIZE ? null : (kind as SizeKind),
          })
        }
        testId="rule-action-size-kind"
      />
      {size === null ? null : (
        <NumberInputField
          label={t`Size`}
          value={size.value.text}
          unit={sizeUnit(i18n, size.kind)}
          hint={
            size.kind === "risk"
              ? t`Sized so hitting the stop loses this much. Needs a stop loss.`
              : null
          }
          error={errorOf("size") ?? errorOf("sizeKind")}
          onChange={(text) => dispatch({ type: "setActionNumber", ruleId, field: "size", text })}
          testId="rule-action-size"
        />
      )}
    </>
  );
}

function EntryIdField({
  entryId,
  entryIds,
  ...props
}: ActionFormProps & { readonly entryId: string; readonly entryIds: readonly string[] }) {
  const { t } = useLingui();
  if (entryIds.length <= 1 && entryIds[0] === entryId && props.errorOf("entryId") === null)
    return null;
  return (
    <SelectField
      label={t`Position`}
      value={entryIds.includes(entryId) ? entryId : ""}
      options={entryIds.map((value) => ({ value, label: value }))}
      error={props.errorOf("entryId")}
      onChange={(next) =>
        props.dispatch({ type: "setEntryId", ruleId: props.ruleId, entryId: next })
      }
      testId="rule-action-entry"
    />
  );
}

function OpenFields({
  action,
  ...props
}: ActionFormProps & { readonly action: Extract<ActionView, { kind: "open" }> }) {
  const { t, i18n } = useLingui();
  const { ruleId, dispatch, errorOf } = props;
  const limit = action.entryType === "limit" || action.entryType === "stopLimit";
  const trigger = action.entryType === "stop" || action.entryType === "stopLimit";
  return (
    <>
      <SegmentField<"long" | "short">
        label={t`Direction`}
        value={action.direction}
        options={[
          { value: "long", label: t`Long` },
          { value: "short", label: t`Short` },
        ]}
        onChange={(direction) => dispatch({ type: "setDirection", ruleId, direction })}
        testId="rule-action-direction"
      />
      <SelectField
        label={t`Order`}
        value={action.entryType}
        options={ENTRY_TYPES.map((value) => ({ value, label: entryTypeName(i18n, value) }))}
        onChange={(entryType) => dispatch({ type: "setEntryType", ruleId, entryType })}
        testId="rule-action-entry-type"
      />
      {trigger ? (
        <NumberInputField
          label={t`Trigger price`}
          value={action.triggerPrice?.text ?? ""}
          unit="USDC"
          hint={t`Waits on the exchange until the price gets there`}
          error={errorOf("triggerPrice")}
          onChange={(text) =>
            dispatch({ type: "setActionNumber", ruleId, field: "triggerPrice", text })
          }
          testId="rule-action-triggerPrice"
        />
      ) : null}
      {limit ? (
        <NumberInputField
          label={t`Limit price`}
          value={action.limitPrice?.text ?? ""}
          unit="USDC"
          error={errorOf("limitPrice")}
          onChange={(text) =>
            dispatch({ type: "setActionNumber", ruleId, field: "limitPrice", text })
          }
          testId="rule-action-limitPrice"
        />
      ) : null}
      <SizeFields {...props} size={action.size} allowDefault />
      <ExitOrderFields {...props} exit={action.exit} entryType={action.entryType} />
    </>
  );
}

function KindFields({
  action,
  entryIds,
  ...props
}: ActionFormProps & { readonly action: ActionView; readonly entryIds: readonly string[] }) {
  const { t } = useLingui();
  const { ruleId, dispatch, errorOf } = props;
  switch (action.kind) {
    case "open":
      return <OpenFields {...props} action={action} />;
    case "add":
      return (
        <>
          <EntryIdField {...props} entryId={action.entryId} entryIds={entryIds} />
          <SizeFields {...props} size={action.size} allowDefault={false} />
          <NumberInputField
            label={t`Add at most`}
            value={action.maxAdds?.text ?? ""}
            unit={t`times`}
            hint={action.maxAdds === null ? t`Empty = 3 times` : null}
            error={errorOf("maxAdds")}
            onChange={(text) =>
              dispatch({ type: "setActionNumber", ruleId, field: "maxAdds", text })
            }
            testId="rule-action-maxAdds"
          />
        </>
      );
    case "reduce":
      return (
        <>
          <EntryIdField {...props} entryId={action.entryId} entryIds={entryIds} />
          <NumberInputField
            label={t`Close`}
            value={action.percent.text}
            unit={t`% of position`}
            hint={t`Stop and take profit orders shrink with it`}
            error={errorOf("reducePercent")}
            onChange={(text) =>
              dispatch({ type: "setActionNumber", ruleId, field: "reducePercent", text })
            }
            testId="rule-action-reducePercent"
          />
        </>
      );
    case "close":
      return <EntryIdField {...props} entryId={action.entryId} entryIds={entryIds} />;
    case "moveStop":
      return (
        <>
          <SegmentField<"breakeven" | "profit" | "loss">
            label={t`Move stop to`}
            value={action.to}
            options={[
              { value: "breakeven", label: t`Breakeven` },
              { value: "profit", label: t`In profit` },
              { value: "loss", label: t`In loss` },
            ]}
            onChange={(to) => dispatch({ type: "setMoveStopTo", ruleId, to })}
            testId="rule-action-move-stop-to"
          />
          {action.to === "breakeven" || action.value === null ? null : (
            <NumberInputField
              label={t`Distance from entry`}
              value={action.value.text}
              unit="%"
              error={errorOf("moveStop")}
              onChange={(text) =>
                dispatch({ type: "setActionNumber", ruleId, field: "moveStop", text })
              }
              testId="rule-action-moveStop"
            />
          )}
        </>
      );
    case "moveTakeProfit":
      return (
        <NumberInputField
          label={t`Move take profit to`}
          value={action.value.text}
          unit={t`% from entry`}
          hint={t`Replaces the current take profit order`}
          error={errorOf("moveTakeProfit")}
          onChange={(text) =>
            dispatch({ type: "setActionNumber", ruleId, field: "moveTakeProfit", text })
          }
          testId="rule-action-moveTakeProfit"
        />
      );
    case "skip":
    case "notify":
      return null;
  }
}

export function ActionPanel({
  rule,
  entryIds,
  dispatch,
}: {
  readonly rule: RuleItemView;
  readonly entryIds: readonly string[];
  readonly dispatch: ActionFormProps["dispatch"];
}) {
  const { t, i18n } = useLingui();
  const ruleId = rule.id;
  const { action } = rule;
  const kinds: readonly ActionKind[] =
    rule.group === "entryExit" ? ENTRY_EXIT_KINDS : EXIT_MANAGEMENT_KINDS;
  const errorOf = (field: Parameters<ActionFormProps["errorOf"]>[0], tier?: number) => {
    const issue = actionIssue(rule, field, tier);
    return issue === null ? null : issueText(i18n, issue);
  };
  const props: ActionFormProps = { ruleId, dispatch, errorOf };
  const general = actionLevelIssues(rule);
  const canNotify = action !== null && "notify" in action;
  return (
    <div className="flex flex-col gap-4" data-testid="rule-action-panel">
      {general.length === 0 ? null : (
        <FieldError>
          {general.map((issue) => (
            <div key={`${issue.code}:${issue.path.join(".")}`}>{issueText(i18n, issue)}</div>
          ))}
        </FieldError>
      )}
      <SelectField<ActionKind>
        label={t`Do this`}
        value={action?.kind ?? ""}
        options={kinds.map((value) => ({ value, label: actionKindName(i18n, value) }))}
        error={errorOf("kind")}
        onChange={(kind) => dispatch({ type: "setActionKind", ruleId, kind })}
        testId="rule-action-kind"
      />
      {action?.kind === "skip" ? (
        <span className="text-muted-foreground text-label">{t`Does nothing, so the rules below it don’t run.`}</span>
      ) : null}
      {action?.kind === "notify" ? (
        <span className="text-muted-foreground text-label">
          {t`Sends a push. Muted deployments stay quiet. The rules below it don’t run.`}
        </span>
      ) : null}
      {action === null ? null : <KindFields {...props} action={action} entryIds={entryIds} />}
      {canNotify ? (
        <Switch
          size="md"
          label={t`Also notify me`}
          description={t`Push when this rule runs`}
          checked={action.notify}
          onCheckedChange={(notify) => dispatch({ type: "setNotify", ruleId, notify })}
          data-testid="rule-action-notify"
        />
      ) : null}
    </div>
  );
}
