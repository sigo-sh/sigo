/**
 * clobWriteClient — CLOB **authed 写**端（`clob-client-v2`，stable/MIT/文档钦定）。
 *
 * 🔴 **只服务签名写**（下单）。公共读（`/book` `/tick-size` `/prices-history`）仍走 `clobClient`（ky，
 * ADR-0065 E-1 不动）——两者别混。clob-client-v2 **dynamic import**：把这把重 SDK（axios/ethers）挡在
 * 票据页主 chunk 外，只在用户真提交时加载。
 *
 * L2 creds **惰性 derive、只内存、不落盘**（ADR-0065 E-2：HMAC secret 落 localStorage = XSS 泄漏面）：
 * 同 nonce 必得同一份 creds ⇒ 没有可丢的状态。**冷启动首单 = 两次签名**（L1 `createOrDeriveApiKey` +
 * order），外部钱包下是两次弹窗——如实接受（ADR-0067）。
 *
 * 🔴 **builderCode 是 client 构造级**（`builderConfig`，落 order struct 的 builder bytes32；ADR-0067
 * 订正 E-3）——不是 per-call。缺省 bytes32Zero = 无归因。
 * 🔴 **type-3 走 `funderAddress` = deposit wallet + `signatureType` POLY_1271**；ERC-7739 wrap 由包内
 * 实现，不手搓。`signatureType` 从钱包类型派生、绝不独立选（ADR-0067）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { WalletClient } from "viem";

import type { Address } from "@sigla/shared-kernel";

import type { PredictionOrderIntent } from "../../application/PredictionOrderIntent";
import type { PolymarketSignatureType } from "../../domain/entities/PolymarketWallet";

const CLOB_HOST = "https://clob.polymarket.com";

export interface ClobWriteConfig {
  /** 写能力：壳给的 owner EOA viem WalletClient。 */
  readonly getWalletClient: () => Promise<WalletClient>;
  /** 资金/账户地址 = active deposit wallet（maker/funder）。 */
  readonly funderAddress: Address;
  /** 从钱包类型派生（deposit wallet = 3 / POLY_1271）——绝不独立选。 */
  readonly signatureType: PolymarketSignatureType;
  /** builder 归因（bytes32）；缺失 = 无归因（DEV 告警在壳，user story 13）。 */
  readonly builderCode: string | undefined;
}

/** 提交结果的归一化投影（壳据此出 toast，不碰 SDK 类型）。 */
export interface ClobOrderResult {
  readonly success: boolean;
  /** CLOB order id（成功时有）。 */
  readonly orderId: string | null;
  /** 撮合状态（`matched` / `live` / …）。 */
  readonly status: string | null;
  /** 失败原因（**别原样透传给用户**——可能是 approve 缓存没同步，见壳层防呆）。 */
  readonly errorMsg: string | null;
}

/** authed 写端口（application 层只见此，不见 clob-client-v2 类型）。 */
export interface ClobWriteClient {
  postOrder(intent: PredictionOrderIntent): Promise<ClobOrderResult>;
}

/**
 * 惰性建 authed clob 写端：derive creds（一次 L1 签名）→ 构造 authed client（signatureType/funder/
 * builderConfig）。返回的 `postOrder` 按 intent 类型分派 GTC（挂单）/ FOK（吃单）。
 */
export async function createClobWriteClient(config: ClobWriteConfig): Promise<ClobWriteClient> {
  const { ClobClient, Chain, Side, OrderType, AssetType } =
    await import("@polymarket/clob-client-v2");
  const walletClient = await config.getWalletClient();

  // 1. L1 → L2 creds（同 nonce 幂等；只内存）。
  const bootstrap = new ClobClient({ host: CLOB_HOST, chain: Chain.POLYGON, signer: walletClient });
  const creds = await bootstrap.createOrDeriveApiKey();

  // 2. authed client。signatureType 数值即 SignatureTypeV2（EOA0/PROXY1/SAFE2/POLY_1271=3）。
  const client = new ClobClient({
    host: CLOB_HOST,
    chain: Chain.POLYGON,
    signer: walletClient,
    creds,
    signatureType: config.signatureType,
    funderAddress: config.funderAddress,
    ...(config.builderCode ? { builderConfig: { builderCode: config.builderCode } } : {}),
  });

  // 3. 同步 CLOB 侧的 balance/allowance 缓存。**下单前置条件、不是授权的一部分**——CLOB 缓存的是
  // 它自己看到的余额/授权视图，不同步则明明批过授权也报 "Order says not enough balance"
  // （ADR-0067 决策 5 硬规则 2）。
  //
  // 🔴 为什么在这里而不在 setup 里（ADR-0067 Addendum 2）：它在 setup 里出过一次事故——beta SDK
  // 的 `AssetType` 是幽灵导出（d.ts 承诺、打包后的 js 摇掉了）⇒ 运行时 TypeError，而授权其实早批
  // 成功了，UI 却报「这步失败了」。**一个缓存同步失败不该伪装成授权失败。** 放在建 authed client
  // 时做：每会话一次、幂等、且天然发生在首单之前。
  //
  // 失败不阻断建端：授权与 creds 都已就绪，下单该让 CLOB 的真实回执说话，不在这里替它判死刑。
  // （stable 包的 `AssetType` 运行时确实存在——与 beta 那个幽灵导出不同，契约测试钉住了这点。）
  await client.updateBalanceAllowance({ asset_type: AssetType.COLLATERAL }).catch(() => undefined);

  return {
    async postOrder(intent: PredictionOrderIntent): Promise<ClobOrderResult> {
      // tick 由 client 运行时取（禁硬编码；用错 tick 直接拒单——ADR-0065 Addendum 3）。
      if (intent.kind === "limit") {
        const response = await client.createAndPostOrder(
          {
            tokenID: intent.tokenId,
            // BigNumber → number 仅在 SDK 提交边界（SDK 契约要 number，非金融运算——见文件头）。
            price: intent.price.toNumber(),
            size: intent.size.toNumber(),
            side: Side.BUY,
          },
          {},
          OrderType.GTC,
        );
        return mapResult(response);
      }
      // market：FOK（与官网「立即成交或取消」心智一致；FAK 的部分成交剩余是额外状态，YAGNI）。
      // orderType 只在第 3 位实参给（`createAndPostMarketOrder` 的 post 参数）——不在 order 对象里重复。
      const response = await client.createAndPostMarketOrder(
        { tokenID: intent.tokenId, amount: intent.amount.toNumber(), side: Side.BUY },
        {},
        OrderType.FOK,
      );
      return mapResult(response);
    },
  };
}

/**
 * 🔴 **SDK 的 post 响应有两副面孔，而 d.ts 只承认一副。**
 *
 * `clob-client-v2` 的 `http-helpers` **HTTP 错误不抛异常**：它 catch 住 axios error 后走 `errorHandling`，
 * 返回 `{ error, status }` —— 与成功路径的 `OrderResponse`（`{ success, orderID, status, errorMsg }`）
 * 是**两个不相交的形状**。但 `.d.ts` 把返回类型无条件声明成 `OrderResponse` ⇒ typecheck 全绿，
 * 运行时递过来的却是另一个对象。这与本文件头记录的 `AssetType` 幽灵导出是**同一类事故**：
 * beta/stable d.ts 承诺了运行时不兑现的东西 ⇒ **凡跨这道边界，一律按 unknown 收、显式收窄**。
 *
 * 事故现场（2026-07）：400 回执里详情在 `error`，而这里只读 `errorMsg` ⇒ `errorMsg` 恒为 `null`，
 * 壳层那条「余额/授权」文案分支从上线起就是死代码，用户只看得到「Order failed. Please try again.」。
 *
 * 两个字段的坑各说一次：
 * - `status` 在成功形状里是撮合状态（`"matched"`/`"live"`），在错误信封里是 **HTTP 数字码**（400）。
 *   同名不同义 ⇒ 只收字符串，数字一律丢，否则 `400` 会伪装成撮合状态流进壳层。
 * - `success` 在错误信封里根本不存在 ⇒ 必须 `=== true` 显式判真，不能靠 falsy 巧合。
 */
export function mapResult(response: unknown): ClobOrderResult {
  // 两副面孔的并集，字段一律收成 unknown——**不复用 SDK 的 d.ts**，它正是撒谎的那一方。
  const raw = (response ?? {}) as {
    readonly success?: unknown;
    readonly orderID?: unknown;
    readonly status?: unknown;
    /** 成功形状的失败原因（实测恒为 ""）。 */
    readonly errorMsg?: unknown;
    /** 错误信封的失败原因（400 走这里）。 */
    readonly error?: unknown;
  };
  const asText = (value: unknown): string | null =>
    typeof value === "string" && value ? value : null;

  return {
    success: raw.success === true,
    orderId: asText(raw.orderID),
    // 撮合状态只认字符串——错误信封里的 `status` 是 HTTP 码，不是撮合态。
    status: asText(raw.status),
    // 成功形状用 `errorMsg`，错误信封用 `error`；后者偶尔是对象（服务端回非 JSON 时）⇒ 兜底序列化。
    errorMsg:
      asText(raw.errorMsg) ??
      asText(raw.error) ??
      (raw.error !== undefined && raw.error !== null ? JSON.stringify(raw.error) : null),
  };
}
