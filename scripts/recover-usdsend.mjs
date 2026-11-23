/**
 * 一次性取回脚本（临时，跑完删）：把困在 agent 钱包的 USDC 经 HL `usdSend` 转去 master。
 *
 * 背景：内嵌钱包 0x0F47…926B 在 HL testnet 的 userRole=agent，充值的 USDC 桥进 HL 后困在
 * 这个 agent 账户、下不了单（见 ADR-0044 背景）。usdSend 是 HL L1 内部转账（gasless），
 * 由该地址自己的 key 签名，把 USDC 转到真正的 master。
 *
 * 私钥走环境变量，绝不硬编码、不进产品代码。用法（在 packages/hyperliquid-auth 目录下）：
 *   PRIVKEY=0x<从 Privy「导出私钥」拿到的 0x0F47 私钥> node recover-usdsend.mjs
 * 可选覆盖：
 *   DEST=0x7fea6971eb1663623690edbb779a05dd9440d824   # 默认即此 master
 *   AMOUNT=20                                          # 默认 20（留 $1 转账费余量；HL Core USDC transfer 收 $1）
 *   DRY=1                                              # 只读余额、不实际转
 */
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";

const PRIVKEY = process.env.PRIVKEY;
const DEST = process.env.DEST ?? "0x7fea6971eb1663623690edbb779a05dd9440d824";
const AMOUNT = process.env.AMOUNT ?? "20";
const DRY = process.env.DRY === "1";
const EXPECTED_AGENT = "0x0F4766157352c8226933221dd58C9b5221c8926B".toLowerCase();

if (!PRIVKEY) {
  console.error("缺 PRIVKEY 环境变量。用法：PRIVKEY=0x... node recover-usdsend.mjs");
  process.exit(1);
}

const account = privateKeyToAccount(PRIVKEY);
console.log("签名地址 :", account.address);
if (account.address.toLowerCase() !== EXPECTED_AGENT) {
  console.warn(
    `⚠️ 注意：签名地址与预期的 agent 地址 ${EXPECTED_AGENT} 不一致，确认导出的是对的那把 key。`,
  );
}
console.log("转入目标 :", DEST);
console.log("金额     :", AMOUNT, "USDC");

const transport = new HttpTransport({ isTestnet: true });

// 转账前快照
const info = new InfoClient({ transport });
const before = await info.clearinghouseState({ user: account.address });
console.log(
  "转账前 accountValue:",
  before.marginSummary.accountValue,
  "withdrawable:",
  before.withdrawable,
);

if (DRY) {
  console.log("DRY=1，只读不转。去掉 DRY 再跑即执行 usdSend。");
  process.exit(0);
}

const exchange = new ExchangeClient({ transport, wallet: account });
const res = await exchange.usdSend({ destination: DEST, amount: AMOUNT });
console.log("usdSend 结果:", JSON.stringify(res));

// 转账后快照
const afterSrc = await info.clearinghouseState({ user: account.address });
const afterDst = await info.clearinghouseState({ user: DEST });
console.log("转账后 源 accountValue:", afterSrc.marginSummary.accountValue);
console.log("转账后 目标 accountValue:", afterDst.marginSummary.accountValue);
console.log("✅ 完成。现在把 master 钱包连进 Sigla 即可用这笔钱交易。");
