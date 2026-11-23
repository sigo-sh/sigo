/**
 * 动作编辑（SIG-210 / SIG-212，spec §14.4）：选动作种类与填表单。进出场组 6 种动作（开仓含限价 / 突破挂单 / stop-limit，加仓、
 * 减仓、平仓、跳过、只通知），离场单管理组 2 种（移动止损、改止盈）。新出现的必填数值留空串，由校验报出来让用户填，不替用户
 * 编默认值。绑着参数的数值改参数默认值。
 */
import { actionNumberPath, getIn, setIn, type ActionNumberField } from "./actionFields";
import type { DraftAnyRule, Fields, RuleDraft, RuleGroup } from "./draft";
import { ownParameter, setParameterText } from "./parameterEdits";
import { freshId, openedEntryIds, rulesOf } from "./references";
import { updateRule } from "./ruleEdits";

export type EntryExitActionKind = "open" | "add" | "reduce" | "close" | "skip" | "notify";
export type ExitManagementActionKind = "moveStop" | "moveTakeProfit";
export type ActionKind = EntryExitActionKind | ExitManagementActionKind;
export type SizeKind = "percent_of_equity" | "cash" | "fixed" | "risk";
/** 开仓方式：市价、限价、突破挂单（stop-market）、突破后限价（stop-limit）。 */
export type EntryType = "market" | "limit" | "stop" | "stopLimit";
export type TakeProfitMode = "off" | "one" | "steps";
export type LevelKind = "price" | "percent";

export type ActionEdit =
  | { readonly type: "setActionKind"; readonly ruleId: string; readonly kind: ActionKind }
  | {
      readonly type: "setActionNumber";
      readonly ruleId: string;
      readonly field: ActionNumberField;
      /** `tierLevel` / `tierQty` 的档位下标。 */
      readonly tier?: number;
      readonly text: string;
    }
  | { readonly type: "setDirection"; readonly ruleId: string; readonly direction: "long" | "short" }
  /** 加仓 / 减仓 / 平仓管哪笔仓位（开仓动作的 entry ID，`ruleEditorView` 的 `entryIds`）。 */
  | { readonly type: "setEntryId"; readonly ruleId: string; readonly entryId: string }
  /** 仓位大小的写法；开仓可为 null（不写 = 引擎缺省数量）。 */
  | { readonly type: "setSizeKind"; readonly ruleId: string; readonly kind: SizeKind | null }
  | { readonly type: "setEntryType"; readonly ruleId: string; readonly entryType: EntryType }
  | {
      readonly type: "setExitOrder";
      readonly ruleId: string;
      readonly order: "stopLoss" | "trailingStop";
      readonly on: boolean;
    }
  | { readonly type: "setTakeProfitMode"; readonly ruleId: string; readonly mode: TakeProfitMode }
  | { readonly type: "addTier"; readonly ruleId: string }
  | { readonly type: "removeTier"; readonly ruleId: string; readonly tier: number }
  | {
      readonly type: "setLevelKind";
      readonly ruleId: string;
      readonly field: "stopLoss" | "takeProfit" | "tierLevel" | "trailingDistance";
      readonly tier?: number;
      readonly kind: LevelKind;
    }
  /** 百分比止损相对谁：持仓均价（缺省）或信号收盘价（只限市价开仓，SIG-207）。 */
  | {
      readonly type: "setStopReference";
      readonly ruleId: string;
      readonly reference: "entry" | "signalClose";
    }
  | { readonly type: "setTrailingActivation"; readonly ruleId: string; readonly on: boolean }
  | {
      readonly type: "setMoveStopTo";
      readonly ruleId: string;
      readonly to: "breakeven" | "profit" | "loss";
    }
  /** 附带通知（只通知动作与离场单管理动作没有这一项）。 */
  | { readonly type: "setNotify"; readonly ruleId: string; readonly notify: boolean };

const EXIT_MANAGEMENT_KINDS: readonly ActionKind[] = ["moveStop", "moveTakeProfit"];
const EMPTY_PERCENT = { kind: "percent", value: "" } as const;
const EMPTY_SIZE = { kind: "percent_of_equity", value: "" } as const;

function without(fields: Fields, ...keys: string[]): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => !keys.includes(key)));
}

/** 换动作种类：通用的 entry ID、仓位大小与附带通知带过去，其余（reason、离场单等）随旧动作丢掉。 */
function actionOfKind(
  draft: RuleDraft,
  ruleId: string,
  previous: Fields | null,
  kind: ActionKind,
): Fields {
  const notify = previous?.["notify"] === true && kind !== "notify" ? { notify: true } : {};
  const opened = openedEntryIds(draft, ruleId);
  // 原来管着某笔仓位（加仓 / 减仓 / 平仓）就接着管它；原来是开仓或没有动作，管别的规则开的第一笔。
  const entryId =
    previous?.["kind"] !== "open" && typeof previous?.["entryId"] === "string"
      ? previous["entryId"]
      : (opened[0] ?? "");
  switch (kind) {
    case "open": {
      const direction = previous?.["direction"] === "short" ? "short" : "long";
      return { kind, direction, entryId: freshId(direction, opened), ...notify };
    }
    case "add":
      return { kind, entryId, size: previous?.["size"] ?? EMPTY_SIZE, ...notify };
    case "reduce":
      return { kind, entryId, percent: "", ...notify };
    case "close":
      return { kind, entryId, ...notify };
    case "skip":
      return { kind, ...notify };
    case "notify":
      return { kind };
    case "moveStop":
      return { kind, to: { kind: "breakeven" } };
    case "moveTakeProfit":
      return { kind, to: EMPTY_PERCENT };
  }
}

/** 离场单：一张都不剩就去掉整个 `exit`（空的离场单校验不过）；新开出来的用 `<entryId>-exit` 作 ID。 */
function withExit(action: Fields, update: (exit: Fields) => Fields): Fields {
  const current = (action["exit"] as Fields | undefined) ?? {
    id: `${String(action["entryId"])}-exit`,
  };
  const next = update(current);
  const hasOrder = ["stopLoss", "takeProfit", "takeProfitTiers", "trailingStop"].some(
    (key) => next[key] !== undefined,
  );
  return hasOrder ? { ...action, exit: next } : without(action, "exit");
}

function setEntryType(action: Fields, entryType: EntryType): Fields {
  const keep = (key: "limitPrice" | "triggerPrice", on: boolean): Fields =>
    on ? { [key]: action[key] ?? EMPTY_PERCENT } : {};
  return {
    ...without(action, "limitPrice", "triggerPrice"),
    ...keep("triggerPrice", entryType === "stop" || entryType === "stopLimit"),
    ...keep("limitPrice", entryType === "limit" || entryType === "stopLimit"),
  };
}

function setTakeProfitMode(exit: Fields, mode: TakeProfitMode): Fields {
  const tiers = exit["takeProfitTiers"] as readonly Fields[] | undefined;
  const level =
    (exit["takeProfit"] as Fields | undefined) ?? tiers?.[0]?.["level"] ?? EMPTY_PERCENT;
  const rest = without(exit, "takeProfit", "takeProfitTiers");
  if (mode === "one") return { ...rest, takeProfit: level };
  if (mode === "steps") return { ...rest, takeProfitTiers: tiers ?? [{ level, qtyPercent: "" }] };
  return rest;
}

const LEVEL_PATHS = {
  stopLoss: ["exit", "stopLoss"],
  takeProfit: ["exit", "takeProfit"],
  trailingDistance: ["exit", "trailingStop", "distance"],
} as const;

function setLevelKind(
  action: Fields,
  field: "stopLoss" | "takeProfit" | "tierLevel" | "trailingDistance",
  tier: number,
  kind: LevelKind,
): Fields {
  const path =
    field === "tierLevel" ? ["exit", "takeProfitTiers", tier, "level"] : LEVEL_PATHS[field];
  const level = getIn(action, path) as Fields | undefined;
  if (level === undefined || level["kind"] === kind) return action;
  // 换单位（价格 ↔ 百分比）旧数值没有意义：清空让用户重填（`missing_value`），绑着的参数随之不再引用。价格止损没有
  // `reference`（只有百分比止损相对信号收盘价）。
  return setIn(action, path, { kind, value: "" });
}

function setActionNumber(
  draft: RuleDraft,
  action: Fields,
  field: ActionNumberField,
  tier: number,
  text: string,
): { readonly draft: RuleDraft; readonly action: Fields } {
  const path = actionNumberPath(field, tier);
  const current = getIn(action, path);
  if (typeof current === "object" && current !== null) {
    const ref = current as { readonly kind?: unknown; readonly id?: unknown };
    if (ref.kind !== "parameter" || typeof ref.id !== "string") return { draft, action };
    // 参数别处也在用：只给这个字段复制一份再改（写时复制）
    const owned = ownParameter(draft, ref.id);
    return {
      draft: setParameterText(owned.draft, owned.id, text),
      action:
        owned.id === ref.id ? action : setIn(action, path, { kind: "parameter", id: owned.id }),
    };
  }
  // 加仓次数只属于加仓、可不写（缺省 3）：清空即去掉。
  if (field === "maxAdds") {
    if (action["kind"] !== "add") return { draft, action };
    if (text.trim() === "") return { draft, action: without(action, "maxAdds") };
  } else if (current === undefined) {
    return { draft, action };
  }
  return { draft, action: setIn(action, path, text) };
}

function editAction(
  draft: RuleDraft,
  ruleId: string,
  action: Fields,
  edit: ActionEdit,
): { draft: RuleDraft; action: Fields } {
  const same = (next: Fields) => ({ draft, action: next });
  switch (edit.type) {
    case "setActionKind":
      return same(
        action["kind"] === edit.kind ? action : actionOfKind(draft, ruleId, action, edit.kind),
      );
    case "setActionNumber":
      return setActionNumber(draft, action, edit.field, edit.tier ?? 0, edit.text);
    case "setDirection":
      return same(action["kind"] === "open" ? { ...action, direction: edit.direction } : action);
    case "setEntryId":
      return same(
        "entryId" in action && action["kind"] !== "open"
          ? { ...action, entryId: edit.entryId }
          : action,
      );
    case "setSizeKind": {
      if (action["kind"] !== "open" && action["kind"] !== "add") return same(action);
      const size = action["size"] as Fields | undefined;
      if (edit.kind === null)
        return same(action["kind"] === "open" ? without(action, "size") : action);
      if (size?.["kind"] === edit.kind) return same(action);
      // 换写法（权益 % / 金额 / 数量 / 风险 %）旧数值没有意义：清空让用户重填（`missing_value`）。
      return same({ ...action, size: { kind: edit.kind, value: "" } });
    }
    case "setEntryType":
      return same(action["kind"] === "open" ? setEntryType(action, edit.entryType) : action);
    case "setExitOrder": {
      if (action["kind"] !== "open") return same(action);
      const initial = edit.order === "stopLoss" ? EMPTY_PERCENT : { distance: EMPTY_PERCENT };
      return same(
        withExit(action, (exit) =>
          edit.on
            ? { ...exit, [edit.order]: exit[edit.order] ?? initial }
            : without(exit, edit.order),
        ),
      );
    }
    case "setTakeProfitMode":
      return same(
        action["kind"] === "open"
          ? withExit(action, (exit) => setTakeProfitMode(exit, edit.mode))
          : action,
      );
    case "addTier":
    case "removeTier": {
      const tiers = getIn(action, ["exit", "takeProfitTiers"]) as readonly Fields[] | undefined;
      if (tiers === undefined) return same(action);
      const next =
        edit.type === "addTier"
          ? [...tiers, { level: EMPTY_PERCENT, qtyPercent: "" }]
          : tiers.filter((_, index) => index !== edit.tier);
      return same(
        withExit(action, (exit) =>
          next.length === 0 ? without(exit, "takeProfitTiers") : { ...exit, takeProfitTiers: next },
        ),
      );
    }
    case "setLevelKind":
      return same(setLevelKind(action, edit.field, edit.tier ?? 0, edit.kind));
    case "setStopReference": {
      const stop = getIn(action, ["exit", "stopLoss"]) as Fields | undefined;
      if (stop?.["kind"] !== "percent") return same(action);
      return same(
        setIn(
          action,
          ["exit", "stopLoss"],
          edit.reference === "entry"
            ? without(stop, "reference")
            : { ...stop, reference: "signalClose" },
        ),
      );
    }
    case "setTrailingActivation": {
      const trailing = getIn(action, ["exit", "trailingStop"]) as Fields | undefined;
      if (trailing === undefined) return same(action);
      return same(
        setIn(
          action,
          ["exit", "trailingStop"],
          edit.on
            ? { ...trailing, activationPrice: trailing["activationPrice"] ?? EMPTY_PERCENT }
            : without(trailing, "activationPrice"),
        ),
      );
    }
    case "setMoveStopTo": {
      if (action["kind"] !== "moveStop") return same(action);
      const value = (action["to"] as Fields)["value"] ?? "";
      return same({
        ...action,
        to:
          edit.to === "breakeven"
            ? { kind: "breakeven" }
            : { kind: "percent", side: edit.to, value },
      });
    }
    case "setNotify":
      if (
        action["kind"] === "notify" ||
        EXIT_MANAGEMENT_KINDS.includes(action["kind"] as ActionKind)
      ) {
        return same(action);
      }
      return same(edit.notify ? { ...action, notify: true } : without(action, "notify"));
  }
}

function belongsTo(group: RuleGroup, kind: ActionKind): boolean {
  return EXIT_MANAGEMENT_KINDS.includes(kind) === (group === "exitManagement");
}

export function applyActionEdit(draft: RuleDraft, edit: ActionEdit): RuleDraft {
  const found = rulesOf(draft).find(([, rule]) => rule.id === edit.ruleId);
  if (found === undefined) return draft;
  const [group, rule] = found;
  if (edit.type === "setActionKind" && !belongsTo(group, edit.kind)) return draft;
  const previous = rule.action as Fields | null;
  if (previous === null && edit.type !== "setActionKind") return draft;
  const edited =
    previous === null
      ? { draft, action: actionOfKind(draft, rule.id, null, (edit as { kind: ActionKind }).kind) }
      : editAction(draft, rule.id, previous, edit);
  if (edited.action === previous) return edited.draft;
  // 动作按所在组的种类改（`belongsTo` 已挡住跨组的种类），这里按组的联合类型写回。
  return updateRule(
    edited.draft,
    edit.ruleId,
    (current) => ({ ...current, action: edited.action }) as unknown as DraftAnyRule,
  );
}
