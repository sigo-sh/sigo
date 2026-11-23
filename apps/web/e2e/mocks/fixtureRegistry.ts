import { type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { deriveDevAgentPrivateKey } from "../../src/platform/auth/dev/localWalletSource";
import { E2E_DEV_PK } from "../devIdentity";
import {
  candleSnapshot,
  coerceCoin,
  coerceCoinAndUser,
  emptyClearinghouseState,
  load,
  stripPositions,
  stripPositionsWs,
  type WsFrame,
} from "./recordings";

/**
 * 夹具策略注册表（ADR-0050）——「mock 处理哪些 HL 口 + 各自缺录制时怎么办」的**单一事实源**。
 *
 * 三态策略：
 *   - required     目录/骨架口（meta / spotMeta / outcomeMeta …）。空=页面废，缺录制=测试被误导
 *                  → **记违规**（fixture teardown 引爆），同时回安全空 shape 保 app 不挂。
 *   - emptyDefault 用户数据口（fills / orders / balances …）。空=合法「新账户」基线，缺录制放行不记。
 *   - computed     合成夹具（candleSnapshot / onboarding 默认）。由 `compute` 现算，无录制文件。
 *
 * resolution 统一：`override ?? 录制(有则 transform) ?? (required→记违规+empty | emptyDefault→empty | computed→compute)`。
 * **未登记 type 被请求 = 我们漏了 → 记违规**（Q3：默认炸，不静默兜底）。
 */
export type Policy = "required" | "emptyDefault" | "computed";

// ── onboarding 合成默认（DEV_AUTO_AUTH 下派生 Ready 态所需的 4 个 /info 派生口）──
const BUILDER_ADDRESS = "0x1924b8561eef20e70ede628a296175d358be80e5";
/** 已授权额 = 下单 wire `f`（tenths of bp，ADR-0002 §7）；授权闸要求 ≥ f（SIGLA-1395），低于它会掉出 TradingReady。 */
const BUILDER_MAX_FEE_TENTHS_OF_BP = 50;
const VALID_UNTIL_FAR_FUTURE = 4_102_444_800_000; // ~2100-01-01

/**
 * 确定性层 agent 地址——从入库常量派生，**不读 env**。
 *
 * 与浏览器侧同源：`playwright.config.ts` 把同一把 `E2E_DEV_PK` 注入 dev server，app 用
 * `deriveDevAgentPrivateKey` 派生 agent；此处走同一函数 ⇒ 两侧地址结构上不可能漂移。
 * 旧实现读 `process.env.DEV_WALLET_PK` 且缺失时回 `[]`——那是条静默降级路径（没 key ⇒
 * 空 extraAgents ⇒ 到不了 TradingReady ⇒ 症状离根因三层），随 env 依赖一并删除。
 */
function extraAgents(): unknown {
  const agent = privateKeyToAccount(deriveDevAgentPrivateKey(E2E_DEV_PK as Hex)).address;
  return [{ address: agent, name: "sigla-dev", validUntil: VALID_UNTIL_FAR_FUTURE }];
}

/** POST /info 请求体（candleSnapshot 用 `req`；用户级口带 `user`，此处不消费）。 */
export interface InfoRequest {
  type?: string;
  /** 顶层 coin（`l2Book` 等口直接带在 body 上，不裹 `req`）。 */
  coin?: string;
  req?: { coin?: string; interval?: string; startTime?: number; endTime?: number };
}

export interface InfoEntry {
  policy: Policy;
  /** 录制文件名（computed 无；纯空基线口亦可无——用 `empty`）。 */
  recording?: string;
  /** 安全空 shape：emptyDefault 的基线；也作 required 缺录制时的安全放行值（保 app 不挂）。 */
  empty?: unknown;
  /** 录制原始帧 → 服务值的变换（如剥仓）。 */
  transform?: (raw: unknown) => unknown;
  /** computed：现算（candleSnapshot / onboarding）。 */
  compute?: (body: InfoRequest) => unknown;
}

export interface WsEntry {
  policy: Policy;
  recording?: string;
  transform?: (frame: WsFrame | null, coin?: string, user?: string) => WsFrame | null;
  /** 合成帧；收到 spec 的 WS overrides，供派生 channel 与源 channel 保持同一份夹具。 */
  compute?: (overrides?: Readonly<Record<string, WsFrame>>) => WsFrame;
}

/**
 * `activeAssetCtx` 订阅按 coin 分两种回帧（HL WS 文档 activeAssetCtx / activeSpotAssetCtx）：spot coin
 * （`PURR/USDC` / `@n`）回 `activeSpotAssetCtx` channel，SDK 的 spot 订阅只听这个 channel；
 * ctx 取同源 `spotMetaAndAssetCtxs` 录制里该 coin 那条，与 HTTP 元数据、`spotAssetCtxs` 一致。
 * spec 已显式给 spot 帧的照原样改 coin。
 */
function activeAssetCtxFrame(frame: WsFrame | null, coin?: string): WsFrame | null {
  const isSpotCoin = coin !== undefined && (coin.includes("/") || coin.startsWith("@"));
  if (!isSpotCoin || frame?.channel === "activeSpotAssetCtx") return coerceCoin(frame, coin);
  const ctxs =
    load<readonly [unknown, ReadonlyArray<{ readonly coin?: string }>]>(
      "info-spotMetaAndAssetCtxs.json",
    )?.[1] ?? [];
  const ctx = ctxs.find((candidate) => candidate.coin === coin);
  return ctx ? { channel: "activeSpotAssetCtx", data: { coin, ctx } } : null;
}

/** 首s复用冻结盘口；override仍按真实l2 envelope转译，不影响legacy金融full。 */
function incrementalFrame(frame: WsFrame | null, coin?: string): WsFrame | null {
  if (frame === null) return null;
  if (frame.channel !== "l2") return { channel: "l2", data: { s: coerceCoin(frame, coin)?.data } };
  const data = frame.data as { readonly s?: unknown };
  if (data.s === undefined) return frame;
  return {
    channel: "l2",
    data: { s: coerceCoin({ channel: "l2Book", data: data.s }, coin)?.data },
  };
}

/** /info 口全景（当前 nav 触及集；未来加区照 Q5 discover-by-running 增补）。 */
export const infoRegistry: Record<string, InfoEntry> = {
  // ── 目录/骨架：required（空=废页）──
  meta: {
    policy: "required",
    recording: "info-meta.json",
    empty: { universe: [], marginTables: [] },
  },
  metaAndAssetCtxs: {
    policy: "required",
    recording: "info-metaAndAssetCtxs.json",
    empty: [{ universe: [] }, []],
  },
  spotMetaAndAssetCtxs: {
    policy: "required",
    recording: "info-spotMetaAndAssetCtxs.json",
    empty: [{ tokens: [], universe: [] }, []],
  },
  outcomeMeta: {
    policy: "required",
    recording: "info-outcomeMeta.json",
    empty: { outcomes: [], questions: [] },
  },

  // ── 用户数据：emptyDefault（空=合法新账户基线）──
  clearinghouseState: {
    policy: "emptyDefault",
    recording: "info-clearinghouseState.json",
    empty: emptyClearinghouseState(),
    transform: stripPositions,
  },
  spotClearinghouseState: {
    policy: "emptyDefault",
    recording: "info-spotClearinghouseState.json",
    empty: { balances: [] },
  },
  // 干净基线：故意无视录制文件（有挂单场景经 override 注入）。
  frontendOpenOrders: { policy: "emptyDefault", empty: [] },
  openOrders: { policy: "emptyDefault", empty: [] },
  userFillsByTime: { policy: "emptyDefault", empty: [] },
  userFills: { policy: "emptyDefault", recording: "info-userFills.json", empty: [] },
  historicalOrders: { policy: "emptyDefault", empty: [] },
  // TWAP tab 一打开就取 History / Fill History 首帧（行数据由宿主注入共享表，SIGLA-986）。
  twapHistory: { policy: "emptyDefault", empty: [] },
  userTwapSliceFills: { policy: "emptyDefault", empty: [] },
  allMids: { policy: "emptyDefault", empty: {} }, // HTTP 口；实时价走 WS allMids
  recentTrades: { policy: "emptyDefault", empty: [] },
  // discover-by-running 补登（nav 触及的用户数据口；列表口→[]、对象口→{}）
  portfolio: { policy: "emptyDefault", empty: [] },
  userFunding: { policy: "emptyDefault", empty: [] },
  userNonFundingLedgerUpdates: { policy: "emptyDefault", empty: [] },
  subAccounts: { policy: "emptyDefault", empty: null },
  userVaultEquities: { policy: "emptyDefault", empty: [] },
  userFees: { policy: "emptyDefault", empty: {} },
  userAbstraction: { policy: "emptyDefault", empty: {} },
  // Portfolio 返佣卡读它：新账户基线 = 未绑定推荐人、未建码、零返佣。
  referral: {
    policy: "emptyDefault",
    empty: {
      referredBy: null,
      cumVlm: "0",
      unclaimedRewards: "0",
      claimedRewards: "0",
      referrerState: { stage: "needToCreateCode" },
      rewardHistory: [],
    },
  },
  // 未文档化端点，冻结响应见 .scratch/multi-asset-funding/FINDINGS.md。
  usdcRouting: { policy: "emptyDefault", empty: { depositRoute: "cctp", withdrawalRoute: "cctp" } },
  // Destination Pre-Transfer Check：默认「已存在、已发过交易、零费」= 直签路径的基线；
  // 需要确认路径的 spec 自己传 override（费用永远读返回值，不写死在产品代码里）。
  preTransferCheck: {
    policy: "computed",
    compute: () => ({ fee: "0.0", isSanctioned: false, userExists: true, userHasSentTx: true }),
  },
  allBorrowLendReserveStates: { policy: "emptyDefault", empty: [] },
  borrowLendUserState: {
    policy: "emptyDefault",
    empty: { tokenToState: [], health: "healthy", healthFactor: null },
  },
  userBorrowLendInterest: { policy: "emptyDefault", empty: [] },
  // Staking（/staking 页）：公共 validator 列表 + 四个用户态口。
  // validatorSummaries 空 = 全网 Total Staked 为 0、验证人表空态，仍是合法基线，故 emptyDefault。
  validatorSummaries: { policy: "emptyDefault", empty: [] },
  delegatorSummary: {
    policy: "emptyDefault",
    empty: {
      delegated: "0.0",
      undelegated: "0.0",
      totalPendingWithdrawal: "0.0",
      nPendingWithdrawals: 0,
    },
  },
  delegations: { policy: "emptyDefault", empty: [] },
  delegatorRewards: { policy: "emptyDefault", empty: [] },
  delegatorHistory: { policy: "emptyDefault", empty: [] },
  // 交易对选择器的静态注解（分类 / 展示名覆盖）。空=选择器无 sector 分类、展示名回退
  // `<coin>-USDC`，仍是合法基线，故 emptyDefault 而非 required。
  perpConciseAnnotations: { policy: "emptyDefault", empty: [] },
  // 未文档化端点；空值基线沿用 SIGLA-1268 已冻结的实测，不产生项目方外链。
  tokenAnnotation: { policy: "emptyDefault", empty: null },
  // HIP-3 资产类别的唯一来源（ADR-0142）：驱动 Crypto / TradFi 归属与「可发现 Perp Dex」。
  // 本夹具 perpDexs 只有主 dex，空表 = 没有可发现的 HIP-3 dex、不发任何 HIP-3 ctx 请求，
  // 选择器只列主 dex perps（恒归 Crypto）+ spot + outcome，仍是合法基线。
  perpCategories: { policy: "emptyDefault", empty: [] },
  // Outcome 模板表喂浏览分类（ADR-0161）与模板市场标题（SIGLA-975）。空表 = 模板市场归 Other、
  // 标题退回人类化模板 id，Recurring 仍归 Crypto；本夹具 outcomeMeta 无模板市场，结果与有表一致，
  // 故 emptyDefault。
  outcomeTemplates: { policy: "emptyDefault", empty: [] },

  // 真实 BBO 种子（SIGLA-395）：spot 盘口订阅 `bbo` WS 的同时拉一次 full-precision l2Book 补首帧。
  // 复用 WS l2Book 录制的档位，coin 按请求回填，保持与 WS 口同一份档位真相。
  l2Book: {
    policy: "computed",
    compute: (body) => {
      const frame = load<{ data?: { levels?: unknown } }>("ws-l2Book-BTC.json");
      return {
        coin: String(body.coin ?? "BTC"),
        time: 1,
        levels: frame?.data?.levels ?? [[], []],
      };
    },
  },

  // ── computed：合成夹具 ──
  candleSnapshot: { policy: "computed", compute: (body) => candleSnapshot(body.req ?? {}) },
  userRole: { policy: "computed", compute: () => ({ role: "user" }) },
  userToMultiSigSigners: { policy: "computed", compute: () => null },
  approvedBuilders: { policy: "computed", compute: () => [BUILDER_ADDRESS] },
  maxBuilderFee: { policy: "computed", compute: () => BUILDER_MAX_FEE_TENTHS_OF_BP },
  extraAgents: { policy: "computed", compute: () => extraAgents() },
  perpDexs: { policy: "computed", compute: () => [null] },
  allPerpMetas: {
    policy: "computed",
    compute: () => {
      const meta = load<Record<string, unknown>>("info-meta.json") ?? {
        universe: [],
        marginTables: [],
      };
      return [{ ...meta, collateralToken: 0 }];
    },
  },
};

/** `allDexsAssetCtxs` 合成帧：主 dex 的 ctx 取自 `metaAndAssetCtxs` 录制（下标对齐 `info-meta.json`）。 */
export function allDexsAssetCtxsFrame(): WsFrame {
  const ctxs =
    load<readonly [unknown, ReadonlyArray<unknown>]>("info-metaAndAssetCtxs.json")?.[1] ?? [];
  return { channel: "allDexsAssetCtxs", data: { ctxs: [["", ctxs]] } };
}

/** WS channel 全景。market-data 三口 required（录制在→休眠）；账户口 emptyDefault；orderUpdates computed。 */
export const wsRegistry: Record<string, WsEntry> = {
  l2: { policy: "required", recording: "ws-l2Book-BTC.json", transform: incrementalFrame },
  allMids: { policy: "required", recording: "ws-allMids.json" },
  l2Book: { policy: "required", recording: "ws-l2Book-BTC.json", transform: coerceCoin },
  bbo: {
    policy: "computed",
    transform: coerceCoin,
    compute: () => ({
      channel: "bbo",
      data: {
        coin: "BTC",
        time: 1,
        bbo: [
          { px: "58630.0", sz: "1", n: 1 },
          { px: "58649.0", sz: "1", n: 1 },
        ],
      },
    }),
  },
  activeAssetCtx: {
    policy: "required",
    recording: "ws-activeAssetCtx-BTC.json",
    transform: activeAssetCtxFrame,
  },
  clearinghouseState: {
    policy: "emptyDefault",
    recording: "ws-clearinghouseState.json",
    transform: (frame) => stripPositionsWs(frame),
  },
  notification: { policy: "emptyDefault" },
  allDexsClearinghouseState: {
    policy: "computed",
    transform: coerceCoinAndUser,
    // 持仓读面走本 channel（SIG-65）：spec 用 `ws.clearinghouseState` 改了主 DEX 账户，这里同步派生，
    // 否则持仓表仍是录像里的那份、override 静默失效。
    compute: (overrides) => ({
      channel: "allDexsClearinghouseState",
      data: {
        user: "0x0000000000000000000000000000000000000000",
        clearinghouseStates: [
          [
            "",
            (
              overrides?.["clearinghouseState"]?.data as
                { clearinghouseState?: unknown } | undefined
            )?.clearinghouseState ??
              load("info-clearinghouseState.json") ??
              emptyClearinghouseState(),
          ],
        ],
      },
    }),
  },
  userFills: {
    policy: "emptyDefault",
    recording: "ws-userFills.json",
    transform: coerceCoinAndUser,
  },
  orderUpdates: { policy: "computed", compute: () => ({ channel: "orderUpdates", data: [] }) },
  // discover-by-running 补登（nav 触及的流；缺帧=合法基线，emptyDefault 放行不发帧）。
  // 有断言其内容的 spec 经 override 注入帧。
  candle: { policy: "emptyDefault" },
  trades: { policy: "emptyDefault" },
  openOrders: { policy: "emptyDefault" },
  spotState: { policy: "emptyDefault" },
  webData2: { policy: "emptyDefault" },
  // 交易设置抽屉的 Spot Dusting 行（SIGLA-1023）挂载即订阅；缺帧 = 开关停在未知态，合法基线。
  webData3: { policy: "emptyDefault" },
  // 资金 Flow 的到账判据读 HL 账本（SIGLA-952）：缺帧 = 账本无新条目，合法基线；要验到账的 spec 走 info override。
  userNonFundingLedgerUpdates: { policy: "emptyDefault" },
  // 现货估值已由 WS 驱动（SIGLA-699）；HTTP 只读元数据，须重放同源 ctx 才有价格与 PnL。
  spotAssetCtxs: {
    policy: "computed",
    compute: () => ({
      channel: "spotAssetCtxs",
      data:
        load<readonly [unknown, ReadonlyArray<unknown>]>("info-spotMetaAndAssetCtxs.json")?.[1] ??
        [],
    }),
  },
  // 全 dex ctx 快照流（ADR-0152）：全市场表 / 收藏条唯一的 perp ctx 来源，缺帧 = 整列 `--`，不是合法基线
  // ⇒ computed 复用 `metaAndAssetCtxs` 录制的 ctx 数组（与 `allPerpMetas` 的主 dex universe 同源同序）。
  allDexsAssetCtxs: {
    policy: "computed",
    compute: () => allDexsAssetCtxsFrame(),
  },
  // 逐方向 Available / Max（SIGLA-70）：下单区靠它印可用额与滑杆分母，缺帧 = 整块印 `--` / 0，
  // 不是合法基线 ⇒ computed 给一份两侧**不等**的合成帧（不等本身就是本票的语义）。
  activeAssetData: {
    policy: "computed",
    // SDK 对本 channel 同时按 coin **与 user** 过滤回调，只改 coin 帧会被静默丢弃。
    transform: coerceCoinAndUser,
    compute: () => ({
      channel: "activeAssetData",
      data: {
        user: "0x0000000000000000000000000000000000000000",
        coin: "BTC",
        leverage: { type: "cross", value: 20 },
        maxTradeSzs: ["0.121", "0.11"],
        availableToTrade: ["584.97002", "534.196385"],
        markPx: "96700.0",
      },
    }),
  },
  twapStates: { policy: "emptyDefault" },
  userTwapHistory: { policy: "emptyDefault" },
  userTwapSliceFills: { policy: "emptyDefault" },
  userFundings: { policy: "emptyDefault" },
};

/** 违规收集器：required 口缺录制/未登记 type 被请求时记一条；fixture teardown 断言其为空。 */
export interface Violations {
  readonly list: string[];
  record(msg: string): void;
}

export function createViolations(): Violations {
  const list: string[] = [];
  return { list, record: (msg) => list.push(msg) };
}

/** 解析一次 POST /info（override > 录制 > 策略兜底）。缺 required 录制/未登记 → 记违规 + 回安全空。 */
export function resolveInfo(
  body: InfoRequest,
  overrides: Readonly<Record<string, unknown>> | undefined,
  violations: Violations,
  registry: Record<string, InfoEntry> = infoRegistry, // 注入缝：测试用；默认模块 registry
): unknown {
  const type = body.type ?? "";
  if (overrides && type in overrides) {
    const override = overrides[type];
    return typeof override === "function"
      ? (override as (request: InfoRequest) => unknown)(body)
      : override;
  }

  const entry = registry[type];
  if (!entry) {
    violations.record(
      `未登记的 /info type「${type}」被请求 → 去 fixtureRegistry.infoRegistry 补一条`,
    );
    return {};
  }
  if (entry.policy === "computed") return entry.compute ? entry.compute(body) : {};

  const raw = entry.recording ? load(entry.recording) : undefined;
  if (raw !== undefined) return entry.transform ? entry.transform(raw) : raw;

  if (entry.policy === "required") {
    violations.record(
      `required 录制「${entry.recording}」缺失（/info ${type}）→ 跑 \`pnpm e2e:record\` 或在 spec 传 override`,
    );
  }
  return entry.empty;
}

/** 解析一次 WS subscribe（override > 录制 > 策略兜底）。缺 required 录制/未登记 → 记违规 + 回 null（不发帧）。 */
export function resolveWs(
  sub:
    { type?: string; coin?: string; user?: string; c?: string; s?: number; m?: number } | undefined,
  overrides: Readonly<Record<string, WsFrame>> | undefined,
  violations: Violations,
  registry: Record<string, WsEntry> = wsRegistry, // 注入缝：测试用；默认模块 registry
): WsFrame | null {
  const type = sub?.type;
  const coin = sub?.coin ?? sub?.c;
  if (!type) return null;
  const entry = registry[type];
  if (overrides?.[type]) {
    const frame = overrides[type];
    return entry?.transform ? entry.transform(frame, coin, sub?.user) : coerceCoin(frame, coin);
  }
  if (!entry) {
    violations.record(
      `未登记的 WS channel「${type}」被订阅 → 去 fixtureRegistry.wsRegistry 补一条`,
    );
    return null;
  }
  if (entry.policy === "computed") {
    const computed = entry.compute?.(overrides) ?? null;
    // computed 帧同样过 transform——per-coin channel 的合成帧要能改写成被订阅的 coin。
    return entry.transform ? entry.transform(computed, coin, sub?.user) : computed;
  }

  const raw = entry.recording ? (load<WsFrame>(entry.recording) ?? null) : null;
  if (raw) return entry.transform ? entry.transform(raw, coin, sub?.user) : raw;

  if (entry.policy === "required") {
    violations.record(
      `required 录制「${entry.recording}」缺失（WS ${type}）→ 跑 \`pnpm e2e:record\` 或在 spec 传 override`,
    );
  }
  return null;
}
