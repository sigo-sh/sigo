import {
  DEFAULT_NUMBER_FORMAT,
  NUMBER_FORMATS,
  type Network,
  type NumberFormat,
} from "@sigla/shared-kernel";
import { clampMaxSlippageBps, DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import {
  recoverHiddenWarningKeys,
  withoutNetworkHiddenWarnings,
} from "../hidden-warnings/hiddenWarnings";

/** 抽屉的两个 tab：feature=「设置」，layout=「布局」。 */
export type SettingsTab = "feature" | "layout";

/** 下单区/盘口的左右布局。 */
export type LayoutSide = "right" | "left";

/** 桌面行情区 Order Book / Trades 的共享版式。 */
export type MarketPanelLayout = "tab" | "stacked" | "large";

/** 行情区 Tab 版式下的选中页签（ADR-0284 §3：Order Book / Trades / Chat，记住上次选择）。 */
export type MarketPanelTab = "orderbook" | "trades" | "chat";

/** web compact 布局（窄窗）的市场页签（ADR-0284 §3：同样记住上次选择，SIGLA-2319）。 */
export type CompactTradeTab = "chart" | "form" | "market" | "trades" | "funding" | "chat";

/** 下单入口：先选方向后提交（HL 默认）或买卖双按钮直接提交。 */
export type OrderEntryMode = "single-submit" | "dual-submit";

/** 盘口与下单数量框共用的展示/输入单位。 */
export type OrderSizeUnit = "base" | "quote";
/** 持仓卡 Size 格的展示单位（base = 币数，quote = USDC 名义价值）；与 `OrderSizeUnit` 独立。 */
export type PositionSizeUnit = "base" | "quote";

/** 两个交易 surface 共用的订单类型偏好；当前 surface 不支持时由壳安全回退。 */
export type OrderTypePreference =
  | "limit"
  | "market"
  | "stopLimit"
  | "stopMarket"
  | "takeLimit"
  | "takeMarket"
  | "scale"
  | "twap"
  | "trailingStop"
  | "chase";

/** HL 限价轴的全局 TIF 偏好。 */
export type OrderTifPreference = "Gtc" | "Ioc" | "Alo";

export interface OrderPanelPreferences {
  /** null 表示用户尚未选择，由各 surface 使用自身安全默认值。 */
  readonly orderType: OrderTypePreference | null;
  readonly tif: OrderTifPreference;
  readonly reduceOnly: boolean;
  readonly orderSizeUnit: OrderSizeUnit;
  readonly attachedTpslEnabled: boolean;
  /** perps TWAP Advanced Settings 勾选态（官方 LS `hyperliquid.twap_advanced_settings_checked`）。 */
  readonly twapAdvancedEnabled: boolean;
  readonly attachedTpslAmountUnit: TpslAmountUnit;
}

export type OrderPanelPreferencesListener = (preferences: OrderPanelPreferences) => void;

/** Attached TP/SL 的 Gain/Loss 共用展示单位。 */
export type TpslAmountUnit = "%" | "$";

/**
 * 涨跌配色档（ADR-0139 决策②）——三档，标识符自解释：
 * `classic` 标准市场绿红 / `brand` Sigla teal 对红 / `colorblind` 蓝橙（红绿色盲可读）。
 */
export type ColorPreference = "classic" | "brand" | "colorblind";

/**
 * 涨跌方向轴（ADR-0139 决策③）——`cool` = 冷色涨（默认），`warm` = 暖色涨。
 * 三档全是冷暖有序对（绿·红 / teal·红 / 蓝·橙），故轴名是冷暖不是红绿；与档位严格正交。
 */
export type UpTone = "cool" | "warm";

export const COLOR_PREFERENCES: readonly ColorPreference[] = ["classic", "brand", "colorblind"];
export const UP_TONES: readonly UpTone[] = ["cool", "warm"];

/** 快捷下单浮窗左上角相对图表容器（TradingView 宿主根节点）的偏移，单位 px。 */
export interface QuickOrderFloatingPosition {
  readonly x: number;
  readonly y: number;
}

export interface QuickOrderPreferences {
  readonly enabled: boolean;
  readonly floatingEnabled: boolean;
  readonly plusEnabled: boolean;
  readonly floatingPosition: QuickOrderFloatingPosition;
}

/** tab 重置时的环境：当前网络由调用方传入（ADR-0323 §3，schema 不读 kernel 单例）。 */
export interface TradeSettingsResetContext {
  readonly network: Network;
}

interface TradeSettingField<Value> {
  readonly defaultValue: Value;
  readonly tab: SettingsTab;
  readonly recover: (value: unknown) => Value;
  /**
   * tab 重置时的取值，缺省即回 `defaultValue`。
   *
   * 只有「重置不等于回常量」的字段才需要它：隐藏的 warning 按网络分段存，在 testnet 上按重置
   * 不得把 mainnet 的隐藏一起清掉（mainnet 是真钱）。
   *
   * 入参声明成 `unknown`（而非 `Value`）是为了让整张 schema 的 `reset` 保持同一入参形状——
   * 逐字段 `Value` 会让联合类型不可调用；真实取值在 `defineField` 里先过 `recover` 归一。
   */
  readonly reset?: ((current: unknown, context: TradeSettingsResetContext) => Value) | undefined;
}

function defineField<Value>(
  defaultValue: Value,
  tab: SettingsTab,
  recover: (value: unknown) => Value,
  reset?: (current: Value, context: TradeSettingsResetContext) => Value,
): TradeSettingField<Value> {
  return {
    defaultValue,
    tab,
    recover,
    ...(reset
      ? {
          reset: (current: unknown, context: TradeSettingsResetContext) =>
            reset(recover(current), context),
        }
      : {}),
  };
}

function defineBooleanField(defaultValue: boolean, tab: SettingsTab): TradeSettingField<boolean> {
  return defineField(defaultValue, tab, (value) =>
    typeof value === "boolean" ? value : defaultValue,
  );
}

function defineStringField<Value extends string>(
  defaultValue: Value,
  tab: SettingsTab,
  options: readonly Value[],
): TradeSettingField<Value> {
  return defineField(defaultValue, tab, (value) =>
    typeof value === "string" && options.includes(value as Value) ? (value as Value) : defaultValue,
  );
}

/** 合法尺寸串：`741px` / `22.5%`（与 uikit 拖拽 hook 落盘的两种形态一致）。 */
const PANE_SIZE_PATTERN = /^\d+(\.\d+)?(px|%)$/;

/**
 * 交易页分隔柄拖出的尺寸；`null` = 未拖过，由 web 布局按视口取默认（默认值随视口变，store
 * 不持有常量）。Reset 即回 `null`。
 */
function definePaneSizeField(tab: SettingsTab): TradeSettingField<string | null> {
  return defineField<string | null>(null, tab, (value) =>
    typeof value === "string" && PANE_SIZE_PATTERN.test(value) ? value : null,
  );
}

function defineFloatingPositionField(
  defaultValue: QuickOrderFloatingPosition,
  tab: SettingsTab,
): TradeSettingField<QuickOrderFloatingPosition> {
  return defineField(defaultValue, tab, (value) => {
    if (typeof value !== "object" || value === null) return defaultValue;
    const record = value as Record<string, unknown>;
    return typeof record["x"] === "number" &&
      Number.isFinite(record["x"]) &&
      typeof record["y"] === "number" &&
      Number.isFinite(record["y"])
      ? { x: record["x"], y: record["y"] }
      : defaultValue;
  });
}

const ORDER_TYPES: readonly OrderTypePreference[] = [
  "limit",
  "market",
  "stopLimit",
  "stopMarket",
  "takeLimit",
  "takeMarket",
  "scale",
  "twap",
  "trailingStop",
  "chase",
];

const TRADE_SETTINGS_SCHEMA = {
  layoutSide: defineStringField<LayoutSide>("right", "layout", ["right", "left"]),
  /** 桌面交易页图表行高（SIGLA-1083 起取代 `chartHeight-v1` LS 键，旧值作废）。 */
  chartPaneHeight: definePaneSizeField("layout"),
  /** 桌面交易页下单列宽（取代 `tradeFormWidth-v1`）。 */
  orderFormPaneWidth: definePaneSizeField("layout"),
  /** 桌面交易页下单区高（取代 `tradeFormHeight-v3`）。 */
  orderFormPaneHeight: definePaneSizeField("layout"),
  /** 桌面交易页行情面板宽（取代 `tradeMarketWidth-v1`）。 */
  marketPaneWidth: definePaneSizeField("layout"),
  marketPanelLayout: defineStringField<MarketPanelLayout>("tab", "layout", [
    "tab",
    "stacked",
    "large",
  ]),
  /** 行情区 Tab 版式下选中哪个页签（Chat 只在 tab 版式存在，stacked / large 回落 Order Book）。 */
  marketPanelTab: defineStringField<MarketPanelTab>("orderbook", "layout", [
    "orderbook",
    "trades",
    "chat",
  ]),
  /** web compact 布局选中的市场页签；当前市场没有这个页签（如 perp 没有 Trade）时由壳回落 Chart。 */
  compactTradeTab: defineStringField<CompactTradeTab>("chart", "layout", [
    "chart",
    "form",
    "market",
    "trades",
    "funding",
    "chat",
  ]),
  orderEntryMode: defineStringField<OrderEntryMode>("single-submit", "feature", [
    "single-submit",
    "dual-submit",
  ]),
  orderSizeUnit: defineStringField<OrderSizeUnit>("base", "feature", ["base", "quote"]),
  /** 持仓卡 Size 格单位，与下单区 `orderSizeUnit` 互不联动。 */
  positionSizeUnit: defineStringField<PositionSizeUnit>("base", "feature", ["base", "quote"]),
  orderType: defineField<OrderTypePreference | null>(null, "feature", (value) =>
    typeof value === "string" && ORDER_TYPES.includes(value as OrderTypePreference)
      ? (value as OrderTypePreference)
      : null,
  ),
  tif: defineStringField<OrderTifPreference>("Gtc", "feature", ["Gtc", "Ioc", "Alo"]),
  reduceOnly: defineBooleanField(false, "feature"),
  /** 下单区 attached TP/SL 是否启用/展开。 */
  attachedTpslEnabled: defineBooleanField(false, "feature"),
  /** perps TWAP Advanced Settings 是否勾选；三个价格值属于 market 草稿，不持久化。 */
  twapAdvancedEnabled: defineBooleanField(false, "feature"),
  /** Gain/Loss 共用单位；不持久化两份，避免两个 selector 漂移。 */
  attachedTpslAmountUnit: defineStringField<TpslAmountUnit>("%", "feature", ["%", "$"]),
  colorPreference: defineStringField<ColorPreference>("classic", "layout", COLOR_PREFERENCES),
  upTone: defineStringField<UpTone>("cool", "layout", UP_TONES),
  /**
   * 成交提示音（本账户 userFills 新成交时响）。默认关：对齐官方 Play Sound for Fills 缺省关
   * （`hyperliquid.disable_sound_notifications` 缺省 true，SIGLA-1040 实测）；已持久化值原样保留。
   */
  soundEnabled: defineBooleanField(false, "feature"),
  /** 是否订阅账户级 notification feed 并展示后台成交通知。 */
  backgroundFillNotificationsEnabled: defineBooleanField(true, "feature"),
  /** 下单前是否弹二次确认窗。 */
  confirmBeforeOrder: defineBooleanField(true, "feature"),
  /** 市价平仓是否跳过确认弹窗；UI 取反呈现。 */
  skipMarketCloseConfirm: defineBooleanField(false, "feature"),
  /** 反向开仓是否跳过确认弹窗。 */
  skipReverseConfirm: defineBooleanField(false, "feature"),
  /**
   * Hold to Close All Positions（SIGLA-1027）：开启后 Close All 确认键改为长按满时长才提交（防误触）。
   * 默认关（对齐官方 `hyperliquid.hold_to_close_all` 缺省关）；只改触发方式，不改单据。
   */
  holdToCloseAll: defineBooleanField(false, "feature"),
  /**
   * 隐私模式：隐藏全部金额类数字（账户权益 / 余额 / 持仓名义价值 / 保证金 / PnL / ROE / 分配金额）。
   * ADR-0137 把此前各写各的 `hidePnl` + `hideBalances` 两个开关收敛成这一个，价格/数量/杠杆/
   * 账户风险率不在辖域内。
   */
  hideBalances: defineBooleanField(false, "feature"),
  /**
   * 数字展示分隔符档（官方 Number Formatting 4 档），与语言独立（SIGLA-1038 / ADR-0168）。
   * 仅影响展示；输入框解析恒认 `.` 为小数点。
   */
  numberFormat: defineStringField<NumberFormat>(DEFAULT_NUMBER_FORMAT, "feature", NUMBER_FORMATS),
  /**
   * Animate Order Book（SIGLA-1025）：盘口同价位 Size / Total 变化时整行按侧闪一次。
   * 默认开（对齐官方 `hyperliquid.order_book_flash` 缺省开）。
   */
  animateOrderBook: defineBooleanField(true, "feature"),
  /**
   * Show Buys and Sells on Chart（SIGLA-1035）：K 线是否画本账户成交 B/S 标记。
   * 默认开（对齐官方 `hyperliquid.show_buys_sells_on_chart` 缺省开）。
   */
  showBuysAndSellsOnChart: defineBooleanField(true, "feature"),
  /** 技术写错误是否展示经净化的底层原因。 */
  displayVerboseErrors: defineBooleanField(false, "feature"),
  /**
   * Transaction Delay Protection（SIGLA-1022）：agent 签名的交易写动作带 `expiresAfter = 签名时刻 + 15s`，
   * 网络 / 排队延迟超时即由交易所拒单。默认开（对齐官方）；老存档缺字段按默认开恢复。
   */
  transactionDelayProtection: defineBooleanField(true, "feature"),
  /**
   * 仅用于下单区普通即时市价单；其它 market/close/TP-SL 路径使用 shared-kernel 固定 policy。
   */
  maxSlippageBps: defineField(DEFAULT_MAX_SLIPPAGE_BPS, "feature", (value) =>
    typeof value === "number" && Number.isFinite(value)
      ? clampMaxSlippageBps(value)
      : DEFAULT_MAX_SLIPPAGE_BPS,
  ),
  /** TradingView 快捷下单总开关；关闭时保留子开关与浮窗位置。 */
  quickOrderEnabled: defineBooleanField(true, "feature"),
  quickOrderFloatingEnabled: defineBooleanField(true, "feature"),
  quickOrderPlusEnabled: defineBooleanField(true, "feature"),
  /** 图表容器相对坐标；默认落在 TradingView 顶栏（38px）下方 8px。 */
  quickOrderFloatingPosition: defineFloatingPositionField({ x: 16, y: 46 }, "layout"),
  /**
   * 用户永久隐藏的 warning 键集合（`"<network>:<warningId>@<scopeKey>"`）。
   * 恢复按钮的 enabled 态由本集合派生，不另存 boolean。
   */
  hiddenWarnings: defineField<readonly string[]>(
    [],
    "feature",
    recoverHiddenWarningKeys,
    (current, { network }) => withoutNetworkHiddenWarnings(current, network),
  ),
} as const;

type FieldValue<Field> = Field extends TradeSettingField<infer Value> ? Value : never;

export type TradeSettingsValues = {
  readonly [Key in keyof typeof TRADE_SETTINGS_SCHEMA]: FieldValue<
    (typeof TRADE_SETTINGS_SCHEMA)[Key]
  >;
};

const FIELD_NAMES = Object.keys(TRADE_SETTINGS_SCHEMA) as (keyof TradeSettingsValues)[];

export const TRADE_SETTINGS_DEFAULTS = Object.fromEntries(
  FIELD_NAMES.map((name) => [name, TRADE_SETTINGS_SCHEMA[name].defaultValue]),
) as unknown as TradeSettingsValues;

/**
 * ADR-0137 一次性迁移残留：`hidePnl` 退役前把其值继承进 `hideBalances`
 * （迁移前 `hidePnl: true` ⇒ 迁移后 `hideBalances: true`；`hideBalances` 已显式为 true 则保留)。
 * 何时可删：全量用户完成一次 rehydrate 后，持久化记录里已不会再出现 `hidePnl` 字段。
 */
function migrateLegacyHidePnl(record: Record<string, unknown>): Record<string, unknown> {
  if (!("hidePnl" in record)) return record;
  const { hidePnl, hideBalances, ...rest } = record;
  return { ...rest, hideBalances: hideBalances === true || hidePnl === true };
}

/**
 * ADR-0139 决策⑤ 的存量迁移表：四个内部代号 → 三档人话档位。
 * 未列出的旧值（含脏值）由 `defineStringField` 的 recover 落到默认档 `classic`。
 */
export const LEGACY_COLOR_PREFERENCE_MIGRATION: Readonly<Record<string, ColorPreference>> = {
  /** 旧默认档，绿红；色值从 #18ba86 微调到 #2ebd85，肉眼几乎同色。 */
  popularity: "classic",
  /** 档位删除，并回标准绿红。 */
  "high-contrast": "classic",
  /** 同名换色：旧 classic 是橄榄/玫红，这一档的用户会看到颜色变。 */
  classic: "classic",
  /** 同为蓝/橙，语义一致。 */
  "caring-model": "colorblind",
};

/**
 * ADR-0139 一次性迁移：四档 `colorPreference` 收敛三档，`redGreenReverse` 布尔换冷暖轴
 * （`true` ⇒ `warm`，`false`/缺省 ⇒ `cool`）。已显式写过新字段的记录以新字段为准。
 * 何时可删：全量用户完成一次 rehydrate 后，持久化记录里已不会再出现旧取值与 `redGreenReverse`。
 */
function migrateLegacyColorSettings(record: Record<string, unknown>): Record<string, unknown> {
  const { redGreenReverse, ...rest } = record;
  const legacyPreference =
    typeof rest["colorPreference"] === "string"
      ? LEGACY_COLOR_PREFERENCE_MIGRATION[rest["colorPreference"]]
      : undefined;
  return {
    ...rest,
    ...(legacyPreference ? { colorPreference: legacyPreference } : {}),
    ...(rest["upTone"] === undefined && redGreenReverse !== undefined
      ? { upTone: redGreenReverse === true ? "warm" : "cool" }
      : {}),
  };
}

/** zustand persist `version`：持久化字段语义变更时递增，并在 `migrateTradeSettings` 补一档。 */
export const TRADE_SETTINGS_PERSIST_VERSION = 1;

/**
 * 跨版本迁移（zustand persist `migrate`），产物再交给 `recoverTradeSettingsValues` 逐字段规整。
 * v0 → v1（SIGLA-1039）：`quickOrderFloatingPosition` 由视口坐标改为图表容器相对坐标；
 * 旧值不知道当时图表在视口的哪里，无法换算，直接丢弃回落默认值，不留双语义。
 */
export function migrateTradeSettings(persistedState: unknown, version: number): unknown {
  if (typeof persistedState !== "object" || persistedState === null) return persistedState;
  if (version >= 1) return persistedState;
  const record: Record<string, unknown> = { ...(persistedState as Record<string, unknown>) };
  delete record["quickOrderFloatingPosition"];
  return record;
}

export function recoverTradeSettingsValues(persistedState: unknown): TradeSettingsValues {
  const record =
    typeof persistedState === "object" && persistedState !== null
      ? migrateLegacyColorSettings(migrateLegacyHidePnl(persistedState as Record<string, unknown>))
      : {};
  return Object.fromEntries(
    FIELD_NAMES.map((name) => [name, TRADE_SETTINGS_SCHEMA[name].recover(record[name])]),
  ) as unknown as TradeSettingsValues;
}

export function resetTradeSettingsTab(
  tab: SettingsTab,
  current: TradeSettingsValues,
  context: TradeSettingsResetContext,
): Partial<TradeSettingsValues> {
  return Object.fromEntries(
    FIELD_NAMES.filter((name) => TRADE_SETTINGS_SCHEMA[name].tab === tab).map((name) => {
      const field = TRADE_SETTINGS_SCHEMA[name];
      return [name, field.reset ? field.reset(current[name], context) : field.defaultValue];
    }),
  );
}

/**
 * 「Reset layout」覆盖的布局几何：四条分隔柄尺寸 + 下单区左右。配色 / 方向 / 行情版式是显示偏好，
 * 不在此列（SIGLA-1083，对齐官方 Layout → Reset）。
 */
const TRADE_LAYOUT_GEOMETRY_FIELDS = [
  "layoutSide",
  "chartPaneHeight",
  "orderFormPaneWidth",
  "orderFormPaneHeight",
  "marketPaneWidth",
] as const satisfies readonly (keyof TradeSettingsValues)[];

export type TradeLayoutGeometry = Pick<
  TradeSettingsValues,
  (typeof TRADE_LAYOUT_GEOMETRY_FIELDS)[number]
>;

export const TRADE_LAYOUT_GEOMETRY_DEFAULTS = Object.fromEntries(
  TRADE_LAYOUT_GEOMETRY_FIELDS.map((name) => [name, TRADE_SETTINGS_SCHEMA[name].defaultValue]),
) as unknown as TradeLayoutGeometry;

export function isTradeLayoutGeometryDefault(values: TradeSettingsValues): boolean {
  return TRADE_LAYOUT_GEOMETRY_FIELDS.every(
    (name) => values[name] === TRADE_LAYOUT_GEOMETRY_DEFAULTS[name],
  );
}

export function selectPersistedTradeSettingsValues(
  values: TradeSettingsValues,
): TradeSettingsValues {
  return Object.fromEntries(FIELD_NAMES.map((name) => [name, values[name]])) as TradeSettingsValues;
}
