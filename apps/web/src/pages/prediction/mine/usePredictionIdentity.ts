/**
 * usePredictionIdentity — 决定 My Predictions 读**哪个** `PredictionAccount` 的地址。
 *
 * ✅ **seam 已接上**（票 03）。此前它返回 `useMasterAddress()`（**owner EOA**），而真实用户的持仓/活动
 * 在他的 **deposit wallet** 里 ⇒ **对真实用户整页恒空**。这个 bug 一直没暴露，是因为**调试路径与真实
 * 路径在测两种不同种类的地址**：`VITE_POLYMARKET_DEBUG_ADDRESS` 指向的 whale `0x204f72f3…` 本身
 * **就是一个 type-1 POLY_PROXY**（持仓真在它身上 ⇒ 调试时页面有数据），而真实路径传的是 master
 * EOA（一个全新 EOA 上什么都没有）。见 findings §3.3 / ADR-0066。
 *
 * 现在改由 `usePredictionAccount` 解析：owner EOA → 4 类候选钱包 → 官方规则选出 active 账户地址。
 *
 * 🔴 **零签名**：解析只要一个地址（ADR-0013 读身份侧）——连上钱包即有，**不等 `TradingSigner` /
 * Enable Trading**。
 *
 * 🔴 **错地址 = 静默空**（HTTP 200 + `[]`，不报错）⇒ seam 没接对的表现是「页面空着」而非「页面炸了」。
 * 故本 hook 同时露出 `isDebugOverride`，让空态能诚实区分「真没持仓」与「我们还没接对地址」。
 */
import { useMasterAddress } from "@sigla/account";
import { usePredictionAccount } from "@sigla/prediction";
import type { Address } from "@sigla/shared-kernel";

/**
 * DEV-only 覆盖地址（`POLYMARKET_DEBUG_ADDRESS`，无前缀写 `.env.local`；vite.config 仅非生产构建注入）。
 *
 * 🔴 **语义钉死：传入的是「账户地址」本身，不是 owner EOA** —— 直接拿去查，**不做任何推导**。
 * 理由：这个覆盖的用途是「拿一个**已知有数据**的地址验证整条数据链」，而有数据的地址天然是**账户**
 * （持有 ERC1155 outcome token 的那个），不是它背后的 owner。现成的调试值 whale `0x204f72f3…` 正是
 * 一个 type-1 proxy **账户**，其 owner 我们根本不知道 ⇒ 若按 owner EOA 解释它，我们会去推导它的
 * deposit wallet 然后查到**空**，把一个好用的调试设施变成一个恒空的页面。
 *
 * **当年的歧义正是本 seam bug 的温床**（两条路径在测两种不同种类的地址而无人察觉），故此处显式说死，
 * 不留「两种都合理」的余地。
 *
 * **常驻设施非一次性 hack**：Phase-2b 未落地 ⇒ 本页对当前真实用户结构性恒空，这个覆盖是**唯一**能拿
 * 真数字验证整条数据链（ACL / 读模型 / 派生 / 表）的手段。
 */
function readDebugAccount(): Address | undefined {
  if (!import.meta.env.DEV) return undefined;
  const raw: unknown = import.meta.env["VITE_POLYMARKET_DEBUG_ADDRESS"];
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  // 非法值软化成「没配」——DEV 便利设施不该把页面搞崩。
  return /^0x[0-9a-fA-F]{40}$/.test(trimmed) ? (trimmed as Address) : undefined;
}

export interface PredictionIdentity {
  /**
   * 要查的**账户地址**（持有 outcome token 的那个，**不是 owner EOA**）；
   * `undefined` = 身份未就绪（未登录 / 解析在途）⇒ **不发请求**。
   */
  readonly account: Address | undefined;
  /** 该地址是否来自 DEV 覆盖——覆盖生效时会话态**不该**遮蔽数据（覆盖的意义就是脱离身份验数据链）。 */
  readonly isDebugOverride: boolean;
  /** 账户解析在途（已登录、还没算出账户地址）——空态须与「这个地址真没持仓」区分。 */
  readonly isResolving: boolean;
}

export function usePredictionIdentity(): PredictionIdentity {
  const masterAddress = useMasterAddress();
  const debugAccount = readDebugAccount();

  // 覆盖态下**不解析**：我们不知道那个账户的 owner，也就无从推导它的候选集 ⇒ 传 undefined 关掉查询，
  // 而不是拿一个账户地址去冒充 owner（那正是本 seam 当年出错的方式）。
  const owner = debugAccount === undefined ? masterAddress : undefined;
  const { data, isLoading } = usePredictionAccount({ owner });

  if (debugAccount !== undefined) {
    return { account: debugAccount, isDebugOverride: true, isResolving: false };
  }
  return {
    account: data?.active?.address,
    isDebugOverride: false,
    isResolving: owner !== undefined && isLoading,
  };
}
