/**
 * Spike 06: isolated 仓位「减保证金」真实拒绝边界实测（testnet）
 *
 * 验证什么（HL 文档没写死的边界）：
 *   `updateIsolatedMargin({asset, isBuy, ntli})` 减保证金（ntli 负）时，HL 在「剩余保证金」
 *   降到哪个值开始拒绝？官方文档无闭式 reducible 公式：
 *     - liquidations 页只给清算地板 isolated_margin ≥ maintenance_margin
 *     - margining 页「remaining margin ≥ 10% notional」原文是讲【取出 unrealized PnL】的条件，
 *       不是直接的减保证金上限
 *   三个候选「剩余保证金地板」（对 positionValue 取）：
 *     F_mm  = positionValue / (2 × maxLeverage)   ← 维持保证金（= max-lev IM 的一半）
 *     F_10  = 0.10 × positionValue                ← 10% notional
 *     F_lev = positionValue / leverage.value       ← 回到设定杠杆的 IM（CEX 常见，文档未提）
 *   本 spike 经验测出真值，反写 features/perps MarginService 的 maxReducible deduction 项。
 *
 * 结论写回本目录 FINDINGS.md（见文件末尾「判读」段的打印），并钉死 CONTEXT.md
 * 「逐仓保证金调整」词条里 maxReducible 暂定公式。
 *
 * 安全设计：
 *   - 降序试减，**首次被拒即停**（floor 被夹在「最后接受」与「首次拒绝」之间）→ 最少广播
 *   - 每次成功试减后**立刻加回等额**还原仓位；正常结束仓位状态≈跑前
 *   - 全程 verbatim 打印 HL 响应/错误串（错误串常含真实上限，是最高信号）
 *
 * 用法：
 *   只读推导（任何持有 isolated 仓的地址，无需 key）：
 *     ADDRESS=0x... pnpm spike:reducible
 *   广播实测（需有 isolated 仓的 testnet key；会对该仓反复加减保证金后还原）：
 *     PRIVATE_KEY=0x... COIN=ETH CONFIRM=yes pnpm spike:reducible
 *
 * ⚠️ 跑前请在 testnet 该 COIN 上开好一个 isolated 仓（任意方向/杠杆）。
 */
import * as hl from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";

const transport = new hl.HttpTransport({ isTestnet: true });
const info = new hl.InfoClient({ transport });

const pk = process.env.PRIVATE_KEY as `0x${string}` | undefined;
const account = pk ? privateKeyToAccount(pk) : null;
const addr = (account?.address ?? process.env.ADDRESS) as `0x${string}` | undefined;
const wantCoin = process.env.COIN; // 广播模式必填，选定要试的 isolated 仓

if (!addr) {
  console.error("用法：ADDRESS=0x...（只读）或 PRIVATE_KEY=0x... COIN=ETH CONFIRM=yes（广播）");
  process.exit(1);
}

/** assetIndex = meta.universe 里的下标（HL action 的 asset 字段）。 */
async function buildAssetIndex(): Promise<Map<string, { idx: number; maxLeverage: number }>> {
  const meta = await info.meta();
  const m = new Map<string, { idx: number; maxLeverage: number }>();
  meta.universe.forEach((u, idx) => m.set(u.name, { idx, maxLeverage: u.maxLeverage }));
  return m;
}

/** 取该地址当前所有 isolated 仓位的关键字段。 */
async function isolatedPositions() {
  const state = await info.clearinghouseState({ user: addr! });
  return state.assetPositions
    .map((ap) => ap.position)
    .filter((p) => p.leverage.type === "isolated")
    .map((p) => ({
      coin: p.coin,
      szi: p.szi,
      isLong: !p.szi.startsWith("-"),
      leverageValue: p.leverage.value,
      // isolated 锁定保证金：rawUsd 优先（leverage.rawUsd），回退 marginUsed
      marginUsed: ("rawUsd" in p.leverage && p.leverage.rawUsd) || p.marginUsed,
      positionValue: p.positionValue,
      entryPx: p.entryPx,
      liquidationPx: p.liquidationPx,
      unrealizedPnl: p.unrealizedPnl,
    }));
}

function printCandidates(p: {
  coin: string;
  positionValue: string;
  marginUsed: string;
  liquidationPx: string | null;
  leverageValue: number;
}, maxLeverage: number) {
  const notional = Number(p.positionValue);
  const margin = Number(p.marginUsed);
  const F_mm = notional / (2 * maxLeverage);
  const F_10 = 0.1 * notional;
  const F_lev = notional / p.leverageValue;
  console.log(`  positionValue (notional): ${notional}`);
  console.log(`  marginUsed (isolated)    : ${margin}`);
  console.log(`  liquidationPx            : ${p.liquidationPx}`);
  console.log(`  maxLeverage / setLeverage: ${maxLeverage} / ${p.leverageValue}`);
  console.log(`  --- 候选「剩余保证金地板」（reducible = marginUsed − floor）---`);
  console.log(`  F_mm  维持保证金   = ${F_mm.toFixed(4)}  → reducible=${(margin - F_mm).toFixed(4)}`);
  console.log(`  F_10  10% notional = ${F_10.toFixed(4)}  → reducible=${(margin - F_10).toFixed(4)}`);
  console.log(`  F_lev 设定杠杆 IM  = ${F_lev.toFixed(4)}  → reducible=${(margin - F_lev).toFixed(4)}`);
  return { notional, margin, F_mm, F_10, F_lev };
}

const positions = await isolatedPositions();
const assetIndex = await buildAssetIndex();

console.log("=== isolated 仓位推导（read-only）===");
if (positions.length === 0) {
  console.log("  ⚠️ 该地址当前无 isolated 仓位。广播实测前请先在 testnet 开一个 isolated 仓。");
}
for (const p of positions) {
  const meta = assetIndex.get(p.coin);
  console.log(`\n[${p.coin}] ${p.isLong ? "Long" : "Short"} szi=${p.szi}`);
  printCandidates(p, meta?.maxLeverage ?? 0);
}

if (!account || process.env.CONFIRM !== "yes") {
  console.log("\n（只读模式。要广播实测请带 PRIVATE_KEY + COIN + CONFIRM=yes）");
  process.exit(0);
}

// ── 广播探测 ──────────────────────────────────────────────
const target = positions.find((p) => p.coin === wantCoin);
const meta = wantCoin ? assetIndex.get(wantCoin) : undefined;
if (!target || !meta) {
  console.error(`\n✖ 找不到 coin=${wantCoin} 的 isolated 仓（或 meta 缺失）。可选：${positions.map((p) => p.coin).join(", ")}`);
  process.exit(1);
}

const exchange = new hl.ExchangeClient({ transport, wallet: account! });
const cand = printCandidates(target!, meta!.maxLeverage);

/** float USDC → 有符号整数微 USDC（ROUND_FLOOR 向零取整，与生产 ntli 口径一致）。 */
function toNtli(amountUsdc: number, sign: 1 | -1): number {
  const micro = Math.floor(Math.abs(amountUsdc) * 1e6); // 向零取整：减不超额、加不超存
  const v = sign * micro;
  if (!Number.isSafeInteger(v)) throw new Error(`ntli 非安全整数: ${v}`);
  return v;
}

async function reduceTo(targetRemaining: number): Promise<{ ok: boolean; raw: string }> {
  // 当前真实 marginUsed（每次操作后会变，实时读回保持 grounded）
  const live = (await isolatedPositions()).find((p) => p.coin === wantCoin)!;
  const removal = Number(live.marginUsed) - targetRemaining;
  if (removal <= 0) return { ok: false, raw: "skip: targetRemaining ≥ marginUsed" };
  const ntli = toNtli(removal, -1);
  try {
    const res = await exchange.updateIsolatedMargin({ asset: meta!.idx, isBuy: target!.isLong, ntli });
    return { ok: true, raw: JSON.stringify(res) };
  } catch (err) {
    return { ok: false, raw: String(err) };
  }
}

async function restore(amountUsdc: number) {
  if (amountUsdc <= 0) return;
  const ntli = toNtli(amountUsdc, 1);
  try {
    await exchange.updateIsolatedMargin({ asset: meta!.idx, isBuy: target!.isLong, ntli });
  } catch (err) {
    console.log(`  ⚠️ 加回还原失败（请手动核对仓位）：${String(err)}`);
  }
}

// 降序「目标剩余保证金」= notional 的若干比例 + 维持保证金档；10% 附近加密以判定是否就是 10% 地板
const fractions = [0.2, 0.15, 0.12, 0.11, 0.105, 0.1, 0.095, 0.08, 0.06, 0.04, 0.02];
const targets = [
  ...fractions.map((f) => ({ label: `${(f * 100).toFixed(1)}% notional`, remaining: f * cand.notional })),
  { label: "= F_mm (维持保证金)", remaining: cand.F_mm },
].sort((a, b) => b.remaining - a.remaining);

console.log("\n=== 广播探测（降序试减，首拒即停，成功即加回还原）===");
let lastAccepted: number | null = null;
let firstRejected: { label: string; remaining: number; raw: string } | null = null;

for (const t of targets) {
  if (t.remaining >= cand.margin) continue; // 比当前还高，跳过
  process.stdout.write(`  试减至剩余 ${t.remaining.toFixed(4)} (${t.label}) ... `);
  const r = await reduceTo(t.remaining);
  if (r.ok) {
    console.log(`✅ 接受  ${r.raw}`);
    lastAccepted = t.remaining;
    // 加回还原到跑前 marginUsed
    const live = (await isolatedPositions()).find((p) => p.coin === wantCoin)!;
    await restore(cand.margin - Number(live.marginUsed));
    await new Promise((res) => setTimeout(res, 600)); // 轻微节流，避让 rate limit
  } else {
    console.log(`✖ 拒绝/跳过`);
    console.log(`     ↳ HL 原文: ${r.raw}`);
    firstRejected = { label: t.label, remaining: t.remaining, raw: r.raw };
    break; // 首拒即停
  }
}

// 收尾：确保 marginUsed 还原
const final = (await isolatedPositions()).find((p) => p.coin === wantCoin);
if (final) await restore(cand.margin - Number(final.marginUsed));

console.log("\n=== 判读（写回 FINDINGS.md）===");
console.log(`  最后被接受的「剩余保证金」: ${lastAccepted ?? "（无，第一档即拒）"}`);
if (firstRejected) {
  console.log(`  首次被拒的「剩余保证金」  : ${firstRejected.remaining.toFixed(4)} (${firstRejected.label})`);
  console.log(`  → 真实地板落在 (${firstRejected.remaining.toFixed(4)}, ${lastAccepted ?? "?"}] 之间`);
}
console.log(`  对照候选: F_mm=${cand.F_mm.toFixed(4)}  F_10=${cand.F_10.toFixed(4)}  F_lev=${cand.F_lev.toFixed(4)}`);
console.log(`  哪个候选最贴近「首拒剩余」即真实 floor；HL 错误串若含数字优先采信。`);
console.log(`  最终 marginUsed 应≈跑前 ${cand.margin}（核对上面收尾还原是否成功）。`);
