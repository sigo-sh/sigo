/**
 * Spike 05: unified 账户 withdraw3 资金源实测（testnet）
 *
 * 验证什么（HL 文档没写死的边界）：
 * - 文档说 withdraw3 从 perp USDC 余额扣（exchange-endpoint#initiate-a-withdrawal-request），
 *   但 unified 账户经 bridge 充值的 USDC 落在 spot（见 99-mids 同期 available-to-trade 实测）。
 *   那么：unified 账户发 withdraw3，金额 > perp withdrawable 时会被拒还是自动吃 spot 余额？
 * - clearinghouseState.withdrawable 在 unified 账户下的口径是什么？
 *
 * 结论写回本目录 FINDINGS.md，并决定 features/funds WithdrawExecutor 的
 * usdClassTransfer 编排是否保留（当前实现假设需要编排——对两种世界都正确，最多多一次无害划转）。
 *
 * 用法：
 *   只读对账（任何地址）：
 *     ADDRESS=0x... pnpm spike:withdraw
 *   广播实测（需有资金的 testnet key；会真实提现 2 USDC 到自己地址）：
 *     PRIVATE_KEY=0x... CONFIRM=yes pnpm spike:withdraw
 */
import * as hl from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";

const transport = new hl.HttpTransport({ isTestnet: true });
const info = new hl.InfoClient({ transport });

const pk = process.env.PRIVATE_KEY as `0x${string}` | undefined;
const account = pk ? privateKeyToAccount(pk) : null;
const addr = (account?.address ?? process.env.ADDRESS) as `0x${string}` | undefined;

if (!addr) {
  console.error("用法：ADDRESS=0x...（只读）或 PRIVATE_KEY=0x... CONFIRM=yes（广播实测）");
  process.exit(1);
}

async function snapshot(label: string) {
  const [perp, spot] = await Promise.all([
    info.clearinghouseState({ user: addr! }),
    info.spotClearinghouseState({ user: addr! }),
  ]);
  const usdc = spot.balances.find((b) => b.coin === "USDC");
  console.log(`=== ${label} ===`);
  console.log("  perp.withdrawable      :", perp.withdrawable);
  console.log("  perp.accountValue      :", perp.marginSummary.accountValue);
  console.log("  spot USDC total / hold :", usdc?.total ?? "0", "/", usdc?.hold ?? "0");
  return { withdrawable: perp.withdrawable, spotTotal: usdc?.total ?? "0" };
}

const before = await snapshot("before");

if (!account || process.env.CONFIRM !== "yes") {
  console.log("\n（只读模式。要广播实测请带 PRIVATE_KEY + CONFIRM=yes）");
  process.exit(0);
}

// 广播：提 2 USDC 到自己地址。关键观察点——
// 若 perp.withdrawable < 2 但 spot USDC 充足：成功 = withdraw3 自动吃 unified 余额（无需编排）；
// 报错（如 insufficient balance）= 必须先 usdClassTransfer（保留编排）。
const exchange = new hl.ExchangeClient({ transport, wallet: account });
console.log("\n>>> withdraw3 amount=2 destination=self ...");
try {
  const res = await exchange.withdraw3({ destination: addr, amount: "2" });
  console.log("withdraw3 响应：", JSON.stringify(res));
} catch (err) {
  console.log("withdraw3 报错（unified 不自动吃 spot 的证据）：", String(err));
}

// HL 扣账是即时的（到 Arbitrum 才需要 ~5min），稍等后对账看哪边余额降了
await new Promise((r) => setTimeout(r, 5_000));
const after = await snapshot("after (5s)");

console.log("\n=== 判读 ===");
console.log("  perp.withdrawable 变化:", before.withdrawable, "->", after.withdrawable);
console.log("  spot USDC total  变化:", before.spotTotal, "->", after.spotTotal);
console.log("  spot 降 = withdraw3 自动吃 unified（编排可降级为兜底）；");
console.log("  perp 降 / 报错 = 文档口径成立（编排必须保留）。");
