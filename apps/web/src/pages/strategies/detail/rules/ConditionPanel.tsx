// 右栏「条件」（SIG-210，spec §14.5 / §14.8）：选中条件的详情——观察点（换一个 = 打开列表）、指标设置、往前取几根、币种 / 周期（只取
// 已收盘的一根）、比较方式、比较对象（数值 = 阈值参数，或另一个观察点）、Not；底部删除。在这里改共用的观察点 / 参数按写时复制，只改
// 这一处（context 的 `scope` / `setThreshold` 负责）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ChevronRight } from "lucide-react";

import type {
  CandleField,
  CandleInterval,
  Comparison,
  ConditionNode,
  ObservationOperand,
  RuleEditorAction,
  RuleItemView,
} from "@sigla/strategy";
import { builtinObservationEntry } from "@sigla/strategy/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Switch } from "@sigla/uikit/ui/switch";

import { NumberInputField, SegmentField, SelectField, type Option } from "./EditorFields";
import { conditionIssues, withRightValue, type PickTarget } from "./editorSelection";
import {
  builtinName,
  candleFieldName,
  observationName,
  outputName,
  settingName,
} from "./observationCopy";
import { comparisonName, issueText } from "./ruleCopy";

type Leaf = Exclude<ConditionNode, { kind: "group" }>;

const COMPARISONS: readonly Exclude<Comparison, "isTrue">[] = [
  "gt",
  "gte",
  "lt",
  "lte",
  "eq",
  "neq",
  "crossAbove",
  "crossBelow",
];

const SAME_AS_RUN = "run";

function rangeHint(
  i18n: ReturnType<typeof useLingui>["i18n"],
  min: string | null,
  max: string | null,
) {
  if (min !== null && max !== null)
    return i18n._(msg({ message: `Allowed ${ph({ min })}–${ph({ max })}` }));
  if (min !== null) return i18n._(msg({ message: `At least ${ph({ min })}` }));
  if (max !== null) return i18n._(msg({ message: `At most ${ph({ max })}` }));
  return null;
}

function ObservationButton({
  label,
  operand,
  onClick,
  testId,
}: {
  readonly label: string;
  readonly operand: ObservationOperand;
  readonly onClick: () => void;
  readonly testId: string;
}) {
  const { t, i18n } = useLingui();
  const { observation } = operand;
  const kind =
    observation.source === "builtin"
      ? builtinName(i18n, observation.entryId)
      : observation.source === "custom"
        ? t`Custom`
        : t`Missing`;
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Button
        variant="secondary"
        size="large"
        className="justify-between"
        rightIcon={<ChevronRight aria-hidden="true" />}
        onClick={onClick}
        data-testid={testId}
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate">{observationName(i18n, observation)}</span>
          <span className="text-muted-foreground text-label truncate">{kind}</span>
        </span>
      </Button>
    </Field>
  );
}

/** 内置观察点的设置：长度 / 倍数、来源价格、取哪条线、币种、周期。 */
function ObservationSettings({
  ruleId,
  path,
  side,
  operand,
  dispatch,
}: {
  readonly ruleId: string;
  readonly path: Leaf["path"];
  readonly side: "left" | "right";
  readonly operand: ObservationOperand;
  readonly dispatch: (action: RuleEditorAction) => void;
}) {
  const { t, i18n } = useLingui();
  const { observation } = operand;
  if (observation.source !== "builtin") return null;
  const entry = builtinObservationEntry(observation.entryId);
  const base = {
    type: "setObservationSetting",
    observationId: operand.observationId,
    scope: { ruleId, path, side },
  } as const;
  const sourceField =
    observation.input?.observation.source === "builtin"
      ? (observation.input.observation.entryId.replace("price.", "") as CandleField)
      : (entry.selectors.source?.default ?? "close");
  const intervals: Option<string>[] = [
    { value: SAME_AS_RUN, label: t`Same as run` },
    ...(entry.selectors.interval?.options ?? []).map((value) => ({ value, label: value })),
  ];
  return (
    <>
      {entry.settings.map((setting) => {
        const field = observation.settings[setting.key];
        return (
          <NumberInputField
            key={setting.key}
            label={settingName(i18n, setting.key)}
            value={field?.text ?? setting.default}
            hint={rangeHint(
              i18n,
              field?.source === "parameter" ? field.min : String(setting.min),
              field?.source === "parameter"
                ? field.max
                : setting.max === undefined
                  ? null
                  : String(setting.max),
            )}
            onChange={(text) => dispatch({ ...base, key: setting.key, value: text })}
            testId={`rule-condition-setting-${setting.key}`}
          />
        );
      })}
      {entry.selectors.source === undefined ? null : (
        <SelectField
          label={t`Price`}
          value={sourceField}
          options={entry.selectors.source.options.map((value) => ({
            value,
            label: candleFieldName(i18n, value),
          }))}
          onChange={(value) => dispatch({ ...base, key: "source", value })}
        />
      )}
      {entry.selectors.output === undefined ? null : (
        <SelectField
          label={t({ message: "Line", context: "strategy-condition" })}
          value={observation.output ?? entry.selectors.output.default}
          options={entry.selectors.output.options.map((value) => ({
            value,
            label: outputName(i18n, value),
          }))}
          onChange={(value) => dispatch({ ...base, key: "output", value })}
        />
      )}
      {entry.selectors.coin === undefined ? null : (
        <Field>
          <FieldLabel>{t`Coin`}</FieldLabel>
          {/* 改完离开再写进草稿：逐字写会把「B」「BT」也当成币种去找价格观察点 */}
          <Input
            key={observation.coin ?? ""}
            size="md"
            defaultValue={observation.coin ?? ""}
            placeholder={t`Traded coin`}
            aria-label={t`Coin`}
            autoComplete="off"
            onBlur={(event) => {
              const coin = event.target.value.trim().toUpperCase();
              if (coin !== (observation.coin ?? "")) {
                dispatch({ ...base, key: "coin", value: coin === "" ? null : coin });
              }
            }}
            data-testid="rule-condition-coin"
          />
        </Field>
      )}
      {entry.selectors.interval === undefined ? null : (
        <SelectField
          label={t`Candles`}
          value={observation.interval ?? SAME_AS_RUN}
          options={intervals}
          onChange={(value) =>
            dispatch({
              ...base,
              key: "interval",
              value: value === SAME_AS_RUN ? null : (value as CandleInterval),
            })
          }
        />
      )}
    </>
  );
}

function LookBack({
  operand,
  onChange,
}: {
  readonly operand: ObservationOperand;
  readonly onChange: (text: string) => void;
}) {
  const { t } = useLingui();
  return (
    <NumberInputField
      label={t`Look back`}
      value={operand.barsAgo}
      unit={t`candles`}
      hint={t`0 = latest closed candle`}
      onChange={onChange}
      testId="rule-condition-bars-ago"
    />
  );
}

export function ConditionPanel({
  rule,
  node,
  dispatch,
  onPick,
}: {
  readonly rule: RuleItemView;
  readonly node: Leaf;
  readonly dispatch: (action: RuleEditorAction) => void;
  readonly onPick: (target: PickTarget) => void;
}) {
  const { t, i18n } = useLingui();
  const { path } = node;
  const ruleId = rule.id;
  const issues = conditionIssues(rule, path);
  const left = node.kind === "truth" ? node.observation : node.left;
  return (
    <div className="flex flex-col gap-4" data-testid="rule-condition-panel">
      {issues.length === 0 ? null : (
        <FieldError>
          {issues.map((issue) => (
            <div key={`${issue.code}:${issue.path.join(".")}`}>{issueText(i18n, issue)}</div>
          ))}
        </FieldError>
      )}
      <ObservationButton
        label={t`Observation`}
        operand={left}
        onClick={() => onPick({ kind: "left", path })}
        testId="rule-condition-observation"
      />
      <ObservationSettings
        ruleId={ruleId}
        path={path}
        side="left"
        operand={left}
        dispatch={dispatch}
      />
      <LookBack
        operand={left}
        onChange={(text) => dispatch({ type: "setBarsAgo", ruleId, path, side: "left", text })}
      />
      {node.kind === "comparison" ? (
        <>
          <SelectField
            label={t`Comparison`}
            value={node.comparison}
            options={COMPARISONS.map((value) => ({ value, label: comparisonName(i18n, value) }))}
            onChange={(comparison) => dispatch({ type: "setComparison", ruleId, path, comparison })}
            testId="rule-condition-comparison"
          />
          <SegmentField
            label={t`Compare with`}
            value={node.right.kind}
            options={[
              { value: "value", label: t`A value` },
              { value: "observation", label: t`Another observation` },
            ]}
            onChange={(kind) => {
              if (kind === node.right.kind) return;
              if (kind === "observation") {
                onPick({ kind: "right", path });
                return;
              }
              const leftName = observationName(i18n, left.observation);
              dispatch({
                type: "replaceCondition",
                ruleId,
                path,
                condition: withRightValue(
                  node,
                  i18n._(msg({ message: `${ph({ name: leftName })} level` })),
                ),
              });
            }}
          />
          {node.right.kind === "value" ? (
            <NumberInputField
              label={t`Value`}
              value={node.right.value.text}
              hint={
                node.right.value.source === "parameter"
                  ? [
                      node.right.value.title === null
                        ? null
                        : i18n._(
                            msg({ message: `Saved as ${ph({ title: node.right.value.title })}` }),
                          ),
                      rangeHint(i18n, node.right.value.min, node.right.value.max),
                      node.right.value.uses > 1
                        ? t`Shared with other rules; changing it here only changes this one.`
                        : null,
                    ]
                      .filter((part): part is string => part !== null)
                      .join(" · ")
                  : null
              }
              onChange={(text) => dispatch({ type: "setThreshold", ruleId, path, text })}
              testId="rule-condition-threshold"
            />
          ) : (
            <>
              <ObservationButton
                label={t`Other observation`}
                operand={node.right.operand}
                onClick={() => onPick({ kind: "right", path })}
                testId="rule-condition-right-observation"
              />
              <ObservationSettings
                ruleId={ruleId}
                path={path}
                side="right"
                operand={node.right.operand}
                dispatch={dispatch}
              />
              <LookBack
                operand={node.right.operand}
                onChange={(text) =>
                  dispatch({ type: "setBarsAgo", ruleId, path, side: "right", text })
                }
              />
            </>
          )}
        </>
      ) : null}
      <Switch
        size="md"
        label={t({ message: "Not", context: "condition" })}
        description={t`Match when this is false`}
        checked={node.negated}
        onCheckedChange={(negated) => dispatch({ type: "setNegated", ruleId, path, negated })}
        data-testid="rule-condition-not"
      />
      <Button
        variant="ghost"
        size="small"
        className="text-destructive self-start"
        onClick={() => dispatch({ type: "removeCondition", ruleId, path })}
        data-testid="rule-condition-delete"
      >
        {t`Delete condition`}
      </Button>
    </div>
  );
}
