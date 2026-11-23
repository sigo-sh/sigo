/* eslint-disable no-console -- CLI 脚本：stdout 就是产物 */
// 测试账户体检（只读）——签名活路径 / bot 交易 QA 开跑前先看账户能不能用。
//
//   pnpm -C apps/web testnet:account <地址> [--mainnet]
//
// 打印：账户模式（unified 等）、命名 agent 占用（HL 上限 3，满额拒新名、不淘汰旧的）、spot / perp 余额。
// 只发 /info 读请求，不读私钥、不签名。
const address = process.argv.slice(2).find((arg) => /^0x[0-9a-fA-F]{40}$/.test(arg));
if (!address) {
  console.error("用法：pnpm -C apps/web testnet:account <0x 地址> [--mainnet]");
  process.exit(2);
}
const mainnet = process.argv.includes("--mainnet");
const INFO = mainnet
  ? "https://api.hyperliquid.xyz/info"
  : "https://api.hyperliquid-testnet.xyz/info";
const NAMED_AGENT_CAP = 3;

async function info(body) {
  const response = await fetch(INFO, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, user: address }),
  });
  if (!response.ok) throw new Error(`${body.type} → HTTP ${response.status}`);
  return response.json();
}

const [abstraction, agents, spot, perp] = await Promise.all([
  info({ type: "userAbstraction" }).catch((error) => `读失败：${error.message}`),
  info({ type: "extraAgents" }),
  info({ type: "spotClearinghouseState" }),
  info({ type: "clearinghouseState" }),
]);

console.log(`${mainnet ? "mainnet" : "testnet"} ${address}`);
console.log(
  `账户模式：${typeof abstraction === "string" ? abstraction : JSON.stringify(abstraction)}`,
);

const full = agents.length >= NAMED_AGENT_CAP;
console.log(
  `命名 agent：${agents.length}/${NAMED_AGENT_CAP}${full ? "  ⚠️ 已满——开 bot 交易 / 新设备授权会被 HL 拒，先在 API wallets 撤一个或换账户" : ""}`,
);
for (const agent of agents) {
  console.log(
    `  - ${agent.name}  ${agent.address}  到期 ${new Date(agent.validUntil).toISOString()}`,
  );
}

const balances = spot.balances.filter(
  (balance) => balance.total !== "0.0" && balance.total !== "0",
);
console.log(
  `spot：${balances.length === 0 ? "空" : balances.map((b) => `${b.coin}=${b.total}${b.hold !== "0.0" ? `(hold ${b.hold})` : ""}`).join(" ")}`,
);
console.log(
  `perp：accountValue=${perp.marginSummary.accountValue} withdrawable=${perp.withdrawable} 持仓 ${perp.assetPositions.length} 个`,
);

/* eslint-enable no-console -- 与文件头 disable 成对 */
