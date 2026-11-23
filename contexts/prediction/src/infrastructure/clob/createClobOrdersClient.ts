/**
 * createClobOrdersClient — CLOB **authed 读+撤**端（`clob-client-v2`）：列挂单 / 撤单 / 全撤。
 *
 * 🔴 与 `clobWriteClient`（下单）并列的第二个 authed 面，但**只服务 My Predictions 的 Orders tab**
 * （读私有挂单 + 撤单）。分开而非塞进写端：Orders tab 不需要 `postOrder` 那套 order-builder / builderCode
 * 机器（把它挡在这条路的 chunk 外）；且 /mine 与票据页**不共享 session**（页面局部 derive，见 ADR-0071）。
 *
 * 🔴 **一次 L1 签名换 creds，之后 list/cancel/cancelAll 全程零签名**——源码坐实：`getOpenOrders` /
 * `cancelOrder` / `cancelAll` 在 clob-client-v2 里**只走 `createL2Headers`（HMAC）**，无一处 EIP-712
 * 签名（那是 Polymarket **PERPS** 的规则，不是 CLOB）。故解锁签一次后，撤单不再弹钱包。
 *
 * L2 creds **惰性 derive、只内存、不落盘**（ADR-0065 E-2：HMAC secret 落 localStorage = XSS 泄漏面）。
 * clob-client-v2 **dynamic import**：把这把重 SDK（axios/ethers）挡在 /mine 主 chunk 外，只在用户点
 * 「解锁」时加载。
 *
 * 🔴 authed 身份用 owner EOA（creds 派生）+ funder = active deposit wallet + `signatureType` POLY_1271
 * ——与下单**同一具身份**构造，最大化 `getOpenOrders` 命中该 deposit wallet 的挂单（H2 对偶面，
 * 仅剩此点待 mainnet 真钱冒烟坐实，见 ADR-0071）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { WalletClient } from "viem";

import type { Address } from "@sigla/shared-kernel";

import type { PolymarketSignatureType } from "../../domain/entities/PolymarketWallet";

const CLOB_HOST = "https://clob.polymarket.com";

/**
 * CLOB `getOpenOrders` 的原始线格式（SDK `OpenOrder` 的结构镜像）。
 * 刻意本地声明、不 `import type` SDK 类型：ACL 边界只认这几个字段，SDK 版本换字段不牵连 domain。
 */
export interface ClobOpenOrderDto {
  /** CLOB order id（撤单主键）。 */
  readonly id: string;
  readonly status: string;
  /** conditionId（Gamma 富化 join 键）。 */
  readonly market: string;
  /** clobTokenId。 */
  readonly asset_id: string;
  /** `BUY` / `SELL`。 */
  readonly side: string;
  readonly original_size: string;
  readonly size_matched: string;
  readonly price: string;
  readonly outcome: string;
  /** GTD 到期 unix 秒；`"0"` = 永不过期（GTC）。 */
  readonly expiration: string;
  /** `GTC` / `GTD`。 */
  readonly order_type: string;
}

export interface ClobOrdersConfig {
  /** 写/签能力：壳给的 owner EOA viem WalletClient（Polygon 137）。 */
  readonly getWalletClient: () => Promise<WalletClient>;
  /** 资金/账户地址 = active deposit wallet（挂单的 maker/funder）。 */
  readonly funderAddress: Address;
  /** 从钱包类型派生（deposit wallet = 3 / POLY_1271）——绝不独立选。 */
  readonly signatureType: PolymarketSignatureType;
}

/** authed 读+撤端口（headless hook 只见此，不见 clob-client-v2 类型）。 */
export interface ClobOrdersClient {
  /** 列出该账户的**全部**未成交挂单（SDK 内部游标翻页，一次拿全）。 */
  listOpenOrders(): Promise<ClobOpenOrderDto[]>;
  /** 撤单（按 order id；L2 HMAC，无额外签名）。 */
  cancel(orderId: string): Promise<void>;
  /** 全撤（该账户所有挂单；L2 HMAC，无额外签名）。 */
  cancelAll(): Promise<void>;
}

/**
 * 惰性建 authed clob 读+撤端：derive creds（一次 L1 签名）→ 构造 authed client
 * （signatureType/funder）→ 暴露 list/cancel/cancelAll。
 */
export async function createClobOrdersClient(config: ClobOrdersConfig): Promise<ClobOrdersClient> {
  const { ClobClient, Chain } = await import("@polymarket/clob-client-v2");
  const walletClient = await config.getWalletClient();

  // 1. L1 → L2 creds（同 nonce 幂等；只内存）。这是**唯一**的签名。
  const bootstrap = new ClobClient({ host: CLOB_HOST, chain: Chain.POLYGON, signer: walletClient });
  const creds = await bootstrap.createOrDeriveApiKey();

  // 2. authed client。signatureType 数值即 SignatureTypeV2（POLY_1271=3）。
  const client = new ClobClient({
    host: CLOB_HOST,
    chain: Chain.POLYGON,
    signer: walletClient,
    creds,
    signatureType: config.signatureType,
    funderAddress: config.funderAddress,
  });

  return {
    async listOpenOrders(): Promise<ClobOpenOrderDto[]> {
      // SDK 的 `OpenOrder` 是本 DTO 的超集 ⇒ 结构可直接赋值（多余字段丢弃）。
      return client.getOpenOrders();
    },
    async cancel(orderId: string): Promise<void> {
      await client.cancelOrder({ orderID: orderId });
    },
    async cancelAll(): Promise<void> {
      await client.cancelAll();
    },
  };
}
