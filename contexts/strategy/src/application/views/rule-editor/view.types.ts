/**
 * 规则视图（SIG-210 / SIG-212）的形状：两壳读这一份渲染「How it trades」与编辑页。文案不进 context：只有枚举、ID、用户输入的
 * 原始文本（数值是十进制文本，壳负责格式化），壳按枚举翻译。
 *
 * 票面「开关条件」的落地口径（2026-11-20 协调者定）：DSL 的条件没有启用开关（不改 DSL），开关在规则上（`RuleItemView.enabled`）；
 * 条件只有取非（`negated`）与删除。
 */
import type {
  BuiltinObservationId,
  ObservationNumberKey,
} from "../../../domain/structured/observationCatalog";
import type { EntryType, SizeKind } from "./actionEdits";
import type { Comparison, ConditionPath } from "./conditionEdits";
import type { RuleGroup } from "./draft";
import type { RuleIssue } from "./issues";

/**
 * 一个数值：字面量，或绑着参数（`uses` 是这个参数被用了几处）。从规则里改绑着参数的数值（调阈值、改动作数值、带 `scope` 改
 * 观察点设置）：`uses` 为 1 就改参数默认值，大于 1 按写时复制只给这一处建新参数；参数面板上 `setParameter` 是全局改。
 */
export type NumberField =
  | { readonly source: "literal"; readonly text: string }
  | {
      readonly source: "parameter";
      readonly parameterId: string;
      /** 参数标题（运行配置按它覆盖）；引用了不存在的参数为 null。 */
      readonly title: string | null;
      readonly text: string;
      readonly kind: "int" | "float";
      readonly min: string | null;
      readonly max: string | null;
      readonly uses: number;
    };

export interface ParameterView {
  readonly id: string;
  readonly title: string;
  readonly kind: "int" | "float";
  readonly text: string;
  readonly min: string | null;
  readonly max: string | null;
  /** 被规则与观察点用了几处；为 0 的参数仍会编进运行配置。 */
  readonly uses: number;
  /** 草稿里已没有任何地方引用它，可以 `removeParameter`。 */
  readonly removable: boolean;
  /**
   * 删掉它的后果（壳据此出提示文案）：`breaks_existing_run_configs` = 起草时就有的参数，删掉后沿用旧运行配置（带这个参数标题）
   * 的回测、换到新版本会因脚本没有这个参数失败，需要新建运行配置；不可删或本次新建的为 null。
   */
  readonly removeConsequence: "breaks_existing_run_configs" | null;
}

export type ObservationSummary =
  | {
      readonly source: "builtin";
      readonly id: string;
      /** 定义里写的名字（AI 或模板起的）；没有时壳按 `entryId` + 设置翻译。 */
      readonly label: string | null;
      readonly entryId: BuiltinObservationId;
      /** null = 跟运行配置。 */
      readonly coin: string | null;
      readonly interval: string | null;
      readonly settings: Readonly<Partial<Record<ObservationNumberKey, NumberField>>>;
      /** 布林 / MACD 取哪条线。 */
      readonly output: string | null;
      /** 指标读的那条序列（多数是价格）。 */
      readonly input: ObservationOperand | null;
      readonly uses: number;
    }
  | {
      readonly source: "custom";
      readonly id: string;
      readonly label: string | null;
      readonly libraryId: string;
      /** 钉住的修订号（界面显示 v3）。 */
      readonly revision: number | null;
      /** 钉住副本里的名字；副本缺失为 null。 */
      readonly name: string | null;
      readonly output: "number" | "boolean" | null;
      readonly uses: number;
    }
  /** 引用了定义里没有的观察点（校验会报 `unknown_observation`）。 */
  | { readonly source: "missing"; readonly id: string };

export interface ObservationOperand {
  readonly observationId: string;
  /** 取前几根，"0" = 最新一根。 */
  readonly barsAgo: string;
  readonly observation: ObservationSummary;
}

export type ConditionNode =
  | {
      readonly kind: "group";
      readonly path: ConditionPath;
      readonly negated: boolean;
      /** and = 全部满足，or = 任一满足。 */
      readonly join: "and" | "or";
      readonly children: readonly ConditionNode[];
    }
  | {
      readonly kind: "comparison";
      readonly path: ConditionPath;
      readonly negated: boolean;
      readonly comparison: Exclude<Comparison, "isTrue">;
      readonly left: ObservationOperand;
      readonly right:
        | { readonly kind: "observation"; readonly operand: ObservationOperand }
        | { readonly kind: "value"; readonly value: NumberField };
    }
  | {
      readonly kind: "truth";
      readonly path: ConditionPath;
      readonly negated: boolean;
      readonly observation: ObservationOperand;
    };

export interface LevelView {
  readonly kind: "price" | "percent";
  readonly value: NumberField;
}

export interface SizeView {
  readonly kind: SizeKind;
  readonly value: NumberField;
}

export interface TakeProfitTierView {
  readonly level: LevelView;
  readonly qtyPercent: string;
}

export type TakeProfitView =
  | { readonly mode: "off" }
  | { readonly mode: "one"; readonly level: LevelView }
  | {
      readonly mode: "steps";
      readonly tiers: readonly TakeProfitTierView[];
      /** 100 − 各档占比之和（留在仓位里不由分档平掉的部分）；有档位没填好时为 null。 */
      readonly unallocatedPercent: string | null;
    };

export interface ExitView {
  readonly id: string;
  /** `reference`：百分比止损相对持仓均价（entry）还是信号收盘价（signalClose，SIG-207）。 */
  readonly stopLoss: (LevelView & { readonly reference: "entry" | "signalClose" }) | null;
  readonly takeProfit: TakeProfitView;
  readonly trailingStop: {
    readonly distance: LevelView;
    readonly activation: NumberField | null;
  } | null;
  readonly reason: string | null;
}

export type ActionView =
  | {
      readonly kind: "open";
      readonly direction: "long" | "short";
      readonly entryId: string;
      readonly entryType: EntryType;
      /** null = 不写数量（引擎缺省）。 */
      readonly size: SizeView | null;
      readonly limitPrice: NumberField | null;
      readonly triggerPrice: NumberField | null;
      readonly exit: ExitView | null;
      readonly notify: boolean;
      readonly reason: string | null;
    }
  | {
      readonly kind: "add";
      readonly entryId: string;
      readonly size: SizeView;
      /** null = 缺省 3 次。 */
      readonly maxAdds: NumberField | null;
      readonly notify: boolean;
      readonly reason: string | null;
    }
  | {
      readonly kind: "reduce";
      readonly entryId: string;
      readonly percent: NumberField;
      readonly notify: boolean;
      readonly reason: string | null;
    }
  | {
      readonly kind: "close";
      readonly entryId: string;
      readonly notify: boolean;
      readonly reason: string | null;
    }
  | { readonly kind: "skip"; readonly notify: boolean }
  | { readonly kind: "notify" }
  | {
      readonly kind: "moveStop";
      /** 保本 / 持仓均价有利一侧 / 不利一侧。 */
      readonly to: "breakeven" | "profit" | "loss";
      readonly value: NumberField | null;
    }
  | { readonly kind: "moveTakeProfit"; readonly value: NumberField };

export interface RuleItemView {
  readonly id: string;
  readonly group: RuleGroup;
  /** 组内位置（从 0 起），即优先级。 */
  readonly index: number;
  readonly name: string | null;
  readonly enabled: boolean;
  /** null = 还没有条件。 */
  readonly condition: ConditionNode | null;
  /** null = 还没选动作。 */
  readonly action: ActionView | null;
  /** 这条规则自己的问题，加上它用到的参数 / 观察点上的问题。 */
  readonly issues: readonly RuleIssue[];
}

export interface RuleGroupView {
  readonly group: RuleGroup;
  readonly rules: readonly RuleItemView[];
  /** 整组的问题（如至少启用一条进出场规则）。 */
  readonly issues: readonly RuleIssue[];
}

export interface RuleView {
  /** 进出场、离场单管理两组恒在（空组也给，壳可以往里加规则）。 */
  readonly groups: readonly [RuleGroupView, RuleGroupView];
  /** 规则（含停用的）直接与间接用到的观察点，按定义顺序。 */
  readonly observations: readonly ObservationSummary[];
  readonly parameters: readonly ParameterView[];
  /** 开仓动作用的 entry ID（加仓 / 减仓 / 平仓选仓位用）。 */
  readonly entryIds: readonly string[];
  /** 全部问题（失败态整列）。 */
  readonly issues: readonly RuleIssue[];
}

export interface RuleEditorView extends RuleView {
  /** 草稿与起草时相比改过（数值按解析后的值比：`"30"` 与 `"30.0"` 不算改动）。 */
  readonly dirty: boolean;
}
