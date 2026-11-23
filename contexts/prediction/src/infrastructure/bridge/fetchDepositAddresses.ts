/**
 * fetchDepositAddresses — 为一个账户申请 bridge 充值地址（`POST /deposit`）。
 *
 * 🔴 **本文件是「传错地址 = 静默丢钱」这条头号风险的闸门。**
 *
 * 实测（findings §4.2）：该 API 对**任何**地址都返 **201 且不校验语义**——传 owner EOA 和传
 * deposit wallet **都成功**，各给一组**不同**的地址。而官方明写：
 *
 * > "Transfer pUSD to **the deposit wallet address**. pUSD held by the EOA **does not count as
 * > CLOB buying power** for deposit wallet orders."
 * > —— [trading/deposit-wallets](https://docs.polymarket.com/trading/deposit-wallets.md)
 *
 * ⇒ 传错 = **钱到账、余额可见、永远不能下单、全程零报错**。这是 fund-loss 形状的静默陷阱，
 * 是本 effort 的**首要 anti-goal**。
 *
 * **两道闸**：
 * 1. **类型**：只收 `PolymarketWallet` VO，**禁收裸 `string`**（PRD 决策 6）——自然语言里账户地址与
 *    bridge 地址长得一模一样，人靠记忆分不出（findings §7.5 的现场事故）；
 * 2. **运行时**：EOA 档**直接拒绝**——它是唯一「合法的 VO、却是错误的收款目标」的档位，类型拦不住它。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { DepositAddresses } from "../../domain/entities/BridgeAddress";
import type { PolymarketWallet } from "../../domain/entities/PolymarketWallet";
import { bridgeClient } from "./bridgeClient";
import type { BridgeDepositDto } from "./bridgeDto";
import { mapDepositAddresses, mapWarningCodes } from "./mapDepositAddresses";

/**
 * 收款目标是 EOA —— **绝不放行**（官方：EOA 持有的 pUSD 不算 buying power）。
 *
 * 这不是「防御性编程」，是**防呆**：`PolymarketWallet` 的 EOA 档是一个**完全合法的值**，类型系统
 * 没有理由拒绝它，只有这条业务规则能。
 */
export class PredictionEoaDepositTargetError extends Error {
  override readonly name = "PredictionEoaDepositTargetError";
  readonly address: string;

  constructor(address: string) {
    super(
      `Refusing to request a bridge address for EOA ${address}: pUSD held by an EOA does not count as CLOB buying power.`,
    );
    this.address = address;
  }
}

/** bridge 返回的地址集残缺（缺任一族）——不给半真的收款地址，见 `mapDepositAddresses`。 */
export class PredictionBridgeAddressError extends Error {
  override readonly name = "PredictionBridgeAddressError";
  constructor() {
    super("Bridge returned no usable deposit addresses.");
  }
}

export interface FetchDepositAddressesOptions {
  /**
   * 收款账户。**只接受已解析的钱包 VO**——不是 `string`，不是 `Address`。
   * 正常情况下应传 `PredictionAccountSet.active` 的 wallet。
   */
  readonly wallet: PolymarketWallet;
  readonly signal?: AbortSignal;
}

export interface DepositAddressesResult {
  readonly addresses: DepositAddresses;
  /** 响应里的 warning code（如 `missing_builder_code`）——开发期提示用。 */
  readonly warningCodes: readonly string[];
}

/**
 * 申请该账户的四个 bridge 充值地址。
 *
 * **幂等**（实测坐实）：同一账户重复调返回**相同**地址 ⇒ 可随时展示、关掉页面回来仍是同一个
 * （PRD user story 19），不必缓存也不怕重复调用。
 *
 * 非法地址 → bridge 返 `400 {"error":"invalid address"}`，由 ky 抛 `HTTPError`，上层处理。
 */
export async function fetchDepositAddresses(
  options: FetchDepositAddressesOptions,
): Promise<DepositAddressesResult> {
  const { wallet, signal } = options;

  if (wallet.isEoa) throw new PredictionEoaDepositTargetError(wallet.address);

  const dto = await bridgeClient
    .post("deposit", {
      json: { address: wallet.address },
      ...(signal ? { signal } : {}),
    })
    .json<BridgeDepositDto>();

  const addresses = mapDepositAddresses(dto);
  if (addresses === null) throw new PredictionBridgeAddressError();

  const warningCodes = mapWarningCodes(dto);
  warnMissingBuilderCode(warningCodes);
  return { addresses, warningCodes };
}

/**
 * PRD user story 28：**builder code 缺失时得到提示**——「不会静默失去可追溯性」。
 *
 * 这不是防御性编程，是**运维可观测性**：builder code 是 bridge 供应商归因流量、卡单可追溯并优先
 * 处理的唯一凭据；它缺失时**功能完全正常**（实测只多一条 warning，请求照常 201）⇒ **没有任何用户
 * 可见症状会提醒我们**。不在这里响一声，我们会在某天需要追一笔卡住的充值时，才发现从来没归因过。
 *
 * **刻意不做「只响一次」的去重**：调用方 `useDepositAddresses` 是 `staleTime: Infinity`（地址幂等）
 * ⇒ 每个账户每会话本就只取一次，天然不刷屏。加个模块级 once 标志既是**为不存在的问题写代码**，
 * 又会让这个函数带上跨用例泄漏的隐藏状态。
 */
function warnMissingBuilderCode(warningCodes: readonly string[]): void {
  if (!warningCodes.includes("missing_builder_code")) return;
  // 文案用英文：它不是用户可见文案（不走 Lingui），是打给我们自己看的运维诊断——而它指向的
  // URL 与文件路径本就是英文。写中文反而要为 ADR-0059 开一个没必要的 disable。
  // （`console.warn` 本就在 no-console 白名单内，无需 disable。）
  console.warn(
    "[prediction] Bridge received no X-Builder-Code: this deposit won't be attributed to Sigla," +
      " so a stuck transfer can't be traced. Get one at https://polymarket.com/settings?tab=builder" +
      " and set BUILDER_CODE in contexts/prediction/src/infrastructure/bridge/bridgeClient.ts",
  );
}
