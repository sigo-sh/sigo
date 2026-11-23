import assert from "node:assert/strict";

import { dust, facts, facts2 } from "./facts";
import { createProbe, credentials, market } from "./hl";
import { run } from "./run";

// SIG-205 testnet 实测入口。`facts`：只记 HL 对逐仓加仓 / 减仓 / 整仓止盈止损的处理（不经产品代码）；`dust`：减仓后剩余
// 名义不到 $10 时整仓只减仓还收不收；`facts2`：25% 减仓（区分减仓保证金模型）与空头加减仓；`run`：产品链路（结构化定义 → 编译 → 信号运行时 → 实盘规划 → 回执记账 → 整仓止盈止损）。

const mode = process.argv[2] ?? "read";
assert(
  ["read", "facts", "facts2", "dust", "run"].includes(mode),
  "模式只有 read / facts / facts2 / dust / run",
);
// 测试账户由几个会话共用：缺省 SOL，避开别的会话常用的 BTC
const coin = process.argv[3] ?? "SOL";
assert(["SOL", "AVAX"].includes(coin), "只允许 SOL / AVAX");

const probe = createProbe(mode, coin);

async function main() {
  probe.record("market", await market(coin));
  if (mode === "facts") await facts(probe, credentials());
  if (mode === "facts2") await facts2(probe, credentials());
  if (mode === "dust") await dust(probe, credentials());
  if (mode === "run") await run(probe, credentials());
}

main()
  .catch((error: unknown) => {
    probe.record("fatal", { message: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  })
  .finally(() => process.stdout.write(`evidence: ${probe.output}\n`));
