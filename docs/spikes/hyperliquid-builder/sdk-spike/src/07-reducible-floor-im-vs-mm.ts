/**
 * Spike 07: isolated 减保证金地板 —— initial margin 还是 maintenance margin?（testnet）
 *
 * ── 为什么重跑（06 为何不决定性）────────────────────────────────────────────
 * HL margining 文档：transfer_margin_required = max(initial_margin_required, 0.1 * notional)
 *   → margin 项是 **initial margin**（= notional / setLeverage）。
 * 本仓 glossary / MEMORY 却写 floor = max(**maintenance margin**, 0.1*notional)。
 * 二者对低杠杆 coin 差约 2×（IM = notional/setLev，MM ≈ notional/(2·maxLev)），
 * 直接影响「available to remove」。
 *
 * 06 的实验**没能区分 IM/MM**，两个设计缺陷：
 *   (a) 测例杠杆高 → 10%notional 在 max() 里占上风，margin 项根本没 bind；
 *   (b) 测仓 unrealized PnL 高 → HL 按 equity=margin+uPnL 卡，rawUsd 减到 <10%notional
 *       仍被 equity 兜住 → 误得「floor 仅维持保证金」。
 * 见 .scratch/isolated-margin-floor/issues/01-im-vs-mm-reducible-floor.md。
 *
 * ── 本 spike 的修正实验设计（关键，照 §手动步骤 开仓）─────────────────────
 *   1) 选 **低 maxLeverage 的 coin**，让 margin 项 > 10%notional（margin 项才会 bind）：
 *        maxLev=3 → IM=33% / MM=16.7% / 10%notional=10%   ← 三者全分离，最佳判别仓
 *        maxLev∈[5,10) 也可（IM>10%>MM，doc 预测 IM、glossary 预测 10%notional，仍可分）
 *   2) 该仓设为 **isolated**、**setLeverage = 一个低值（如 3）**。
 *   3) 开仓后 **立即跑本脚本**，使 **uPnL≈0**（equity≈marginUsed，消除 06 的 (b) 混淆）。
 *   4) 仓位 size 小即可（tier 0，maintenance deduction=0，MM=notional/(2·maxLev) 成立）。
 *   5) ⚠️ 开仓后 **再加一笔已知保证金**（如 +$20）再测：刚开仓 marginUsed≡IM（按定义），
 *        此时文档假设预测「可减=0」、glossary 预测「可减=IM−MM」。加 $X 后——
 *        文档→removable≈$X（只能减回 IM）；glossary→removable≈$X+(IM−MM)（可吃进原始 IM 到 MM）。
 *        这是区分 IM/MM 最干净的信号。
 *
 * ── 判读：真实地板贴哪个候选 ────────────────────────────────────────────
 *   F_im  = positionValue / setLeverage     ← 文档假设（initial margin）
 *   F_mm  = positionValue / (2 × maxLev)     ← glossary 假设（maintenance margin，tier 0）
 *   F_10  = 0.10 × positionValue             ← 10% notional 项
 *   removable = marginUsed − floor。观测到的 removable 贴哪个 → 哪个是真 floor。
 *
 * ── 用法 ────────────────────────────────────────────────────────────────
 *   A) 只读 + 判别仓体检（任何持 isolated 仓的地址，无需 key）：
 *        ADDRESS=0x... pnpm spike:reducible-imm
 *   B) 免私钥决定性：去 testnet App 的减保证金弹窗读「available to remove」，贴回判读：
 *        ADDRESS=0x... COIN=<coin> OBSERVED_REMOVABLE=<UI读到的数> pnpm spike:reducible-imm
 *   C) 广播实测（需该仓 testnet PRIVATE_KEY；自动降序试减、首拒即停、成功即加回还原）：
 *        PRIVATE_KEY=0x... COIN=<coin> CONFIRM=yes pnpm spike:reducible-imm
 *
 * ⚠️ 签名活路径：广播模式（C）属 testnet QA，跑前确认在该 coin 已开好低杠杆 isolated 仓。
 */
import * as hl from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";

const transport = new hl.HttpTransport({ isTestnet: true });
const info = new hl.InfoClient({ transport });

const pk = process.env.PRIVATE_KEY as `0x${string}` | undefined;
const account = pk ? privateKeyToAccount(pk) : null;
const addr = (account?.address ?? process.env.ADDRESS) as `0x${string}` | undefined;
const wantCoin = process.env.COIN;
const observedRemovable = process.env.OBSERVED_REMOVABLE
  ? Number(process.env.OBSERVED_REMOVABLE)
  : undefined;

if (!addr) {
  console.error(
    "用法：\n" +
      "  ADDRESS=0x...                                              （A 只读体检）\n" +
      "  ADDRESS=0x... COIN=ETH OBSERVED_REMOVABLE=98.33            （B 贴回 UI 值判读）\n" +
      "  PRIVATE_KEY=0x... COIN=ETH CONFIRM=yes                     （C 广播实测）",
  );
  process.exit(1);
}

/** assetIndex = meta.universe 下标（HL action 的 asset 字段）+ maxLeverage。 */
async function buildAssetIndex(): Promise<Map<string, { idx: number; maxLeverage: number }>> {
  const meta = await info.meta();
  const m = new Map<string, { idx: number; maxLeverage: number }>();
  meta.universe.forEach((u, idx) => m.set(u.name, { idx, maxLeverage: u.maxLeverage }));
  return m;
}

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
      // isolated 锁定保证金：rawUsd 优先，回退 marginUsed
      marginUsed: ("rawUsd" in p.leverage && p.leverage.rawUsd) || p.marginUsed,
      positionValue: p.positionValue,
      entryPx: p.entryPx,
      liquidationPx: p.liquidationPx,
      unrealizedPnl: p.unrealizedPnl,
    }));
}

type Candidates = ReturnType<typeof candidatesFor>;
function candidatesFor(
  p: { positionValue: string; marginUsed: string; unrealizedPnl: string; leverageValue: number },
  maxLeverage: number,
) {
  const notional = Number(p.positionValue);
  const margin = Number(p.marginUsed);
  const uPnl = Number(p.unrealizedPnl);
  const F_im = notional / p.leverageValue; // 文档假设：initial margin（设定杠杆）
  const F_mm = notional / (2 * maxLeverage); // glossary 假设：maintenance margin（tier 0）
  const F_10 = 0.1 * notional;
  return { notional, margin, uPnl, F_im, F_mm, F_10 };
}

/** 该仓能否干净区分 IM/MM？打印体检结论。 */
function discriminatorCheck(c: Candidates, maxLeverage: number, setLev: number) {
  const issues: string[] = [];
  // (1) margin 项要 bind：至少 F_im 或 F_mm > F_10，否则 10%notional 在 max() 占上风 → 无法判 IM/MM
  const marginBinds = c.F_im > c.F_10 || c.F_mm > c.F_10;
  if (!marginBinds) {
    issues.push(
      `✖ margin 项不 bind（F_im=${c.F_im.toFixed(2)}、F_mm=${c.F_mm.toFixed(2)} 均 ≤ 10%notional=${c.F_10.toFixed(2)}）` +
        ` → 10%notional 占上风，区分不出 IM/MM。需更低杠杆（setLev<10 让 F_im>10%、maxLev<5 让 F_mm>10%）。`,
    );
  }
  // (2) IM 与 MM 要有可观测差距
  const gap = Math.abs(c.F_im - c.F_mm);
  if (gap < 0.5 * c.F_10) {
    issues.push(`⚠️ F_im 与 F_mm 差距小（${gap.toFixed(2)}），观测噪声可能盖过差异。`);
  }
  // (3) uPnL 守卫：equity≈margin 才不被 06 的 (b) 混淆
  const uPnlRatio = c.margin > 0 ? Math.abs(c.uPnl) / c.margin : Infinity;
  if (uPnlRatio > 0.02) {
    issues.push(
      `✖ uPnL 偏大（|uPnl|/margin=${(uPnlRatio * 100).toFixed(1)}% > 2%）→ HL 按 equity=margin+uPnl 卡会混淆地板。` +
        ` 请开仓后立即重跑（uPnL≈0）。`,
    );
  }
  const good = issues.length === 0;
  console.log(
    `  判别仓体检: ${good ? "✅ 适合判 IM/MM" : "见下问题"} (maxLev=${maxLeverage} / setLev=${setLev})`,
  );
  issues.forEach((i) => console.log(`    ${i}`));
  return good;
}

function printCandidates(c: Candidates) {
  console.log(`  positionValue(notional): ${c.notional.toFixed(4)}`);
  console.log(
    `  marginUsed(isolated)   : ${c.margin.toFixed(4)}   unrealizedPnl: ${c.uPnl.toFixed(4)}`,
  );
  console.log(`  --- 候选地板（removable = marginUsed − floor）---`);
  console.log(
    `  F_im 文档/initial margin = ${c.F_im.toFixed(4)}  → removable=${(c.margin - c.F_im).toFixed(4)}`,
  );
  console.log(
    `  F_mm glossary/maint margin = ${c.F_mm.toFixed(4)}  → removable=${(c.margin - c.F_mm).toFixed(4)}`,
  );
  console.log(
    `  F_10 10% notional        = ${c.F_10.toFixed(4)}  → removable=${(c.margin - c.F_10).toFixed(4)}`,
  );
}

/** 把观测到的 removable 归类到最贴近的候选地板，给出裁决。 */
function verdict(c: Candidates, removable: number) {
  // floor = marginUsed − removable，再用 doc 公式 max(margin项, 10%notional) 解释
  const floor = c.margin - removable;
  const cands: Array<{ name: string; floor: number; means: string }> = [
    {
      name: "max(F_im, F_10)",
      floor: Math.max(c.F_im, c.F_10),
      means: "✅ 文档对（initial margin）",
    },
    {
      name: "max(F_mm, F_10)",
      floor: Math.max(c.F_mm, c.F_10),
      means: "✅ glossary 对（maintenance margin）",
    },
  ];
  const tol = Math.max(0.02 * c.notional, 0.5); // 容差：2%notional 或 $0.5
  console.log(
    `\n  观测 removable=${removable.toFixed(4)} → 反推 floor=${floor.toFixed(4)}（容差±${tol.toFixed(2)}）`,
  );
  let hit = false;
  for (const cand of cands) {
    const match = Math.abs(floor - cand.floor) <= tol;
    console.log(
      `    ${cand.name}=${cand.floor.toFixed(4)}  ${match ? `← 命中  ${cand.means}` : ""}`,
    );
    hit ||= match;
  }
  if (!hit) {
    console.log(
      `    ⚠️ 两个假设都没命中：floor 落在别处。` +
        ` 若 floor≈F_10(${c.F_10.toFixed(2)}) 说明 10%notional 占上风（换更低杠杆仓重测）；` +
        ` 否则可能有 tier deduction / equity 口径，贴 HL 原始响应深查。`,
    );
  }
}

// ── 主流程 ───────────────────────────────────────────────────────────────
const positions = await isolatedPositions();
const assetIndex = await buildAssetIndex();

console.log("=== isolated 仓位（read-only 推导）===");
if (positions.length === 0) {
  console.log(
    "  ⚠️ 该地址无 isolated 仓。请照文件头 §手动步骤 在 testnet 开一个低杠杆 isolated 仓。",
  );
  process.exit(0);
}

for (const p of positions) {
  const meta = assetIndex.get(p.coin);
  const c = candidatesFor(p, meta?.maxLeverage ?? 0);
  console.log(`\n[${p.coin}] ${p.isLong ? "Long" : "Short"} szi=${p.szi}`);
  discriminatorCheck(c, meta?.maxLeverage ?? 0, p.leverageValue);
  printCandidates(c);
  // B 模式：贴回 UI removable 即就地裁决
  if (observedRemovable !== undefined && wantCoin === p.coin) {
    verdict(c, observedRemovable);
  }
}

if (observedRemovable !== undefined) {
  console.log(
    "\n（B 模式裁决完毕。如需更硬证据，用 C 广播模式：PRIVATE_KEY + COIN + CONFIRM=yes）",
  );
  process.exit(0);
}

if (!account || process.env.CONFIRM !== "yes") {
  console.log(
    "\n（A 只读模式。\n" +
      "  · 决定性路径 B（免私钥）：去 testnet App 减保证金弹窗读「available to remove」，\n" +
      "    再带 COIN=<coin> OBSERVED_REMOVABLE=<那个数> 重跑本脚本即自动裁决。\n" +
      "  · 决定性路径 C（广播）：带 PRIVATE_KEY + COIN + CONFIRM=yes。）",
  );
  process.exit(0);
}

// ── C 广播探测 ─────────────────────────────────────────────────────────
const target = positions.find((p) => p.coin === wantCoin);
const meta = wantCoin ? assetIndex.get(wantCoin) : undefined;
if (!target || !meta) {
  console.error(
    `\n✖ 找不到 coin=${wantCoin} 的 isolated 仓。可选：${positions.map((p) => p.coin).join(", ")}`,
  );
  process.exit(1);
}
const exchange = new hl.ExchangeClient({ transport, wallet: account! });
const c0 = candidatesFor(target!, meta!.maxLeverage);
console.log(`\n=== C 广播探测 [${wantCoin}]（降序试减，首拒即停，成功即加回还原）===`);
if (!discriminatorCheck(c0, meta!.maxLeverage, target!.leverageValue)) {
  console.log(
    "  ✖ 该仓不适合判 IM/MM（见上），广播也只会得到模糊结论。建议换仓后再跑。中止广播。",
  );
  process.exit(1);
}

function toNtli(amountUsdc: number, sign: 1 | -1): number {
  const micro = Math.floor(Math.abs(amountUsdc) * 1e6); // 向零取整：减不超额、加不超存
  const v = sign * micro;
  if (!Number.isSafeInteger(v)) throw new Error(`ntli 非安全整数: ${v}`);
  return v;
}

async function reduceTo(targetRemaining: number): Promise<{ ok: boolean; raw: string }> {
  const live = (await isolatedPositions()).find((p) => p.coin === wantCoin)!;
  const removal = Number(live.marginUsed) - targetRemaining;
  if (removal <= 0) return { ok: false, raw: "skip: targetRemaining ≥ marginUsed" };
  const ntli = toNtli(removal, -1);
  try {
    const res = await exchange.updateIsolatedMargin({
      asset: meta!.idx,
      isBuy: target!.isLong,
      ntli,
    });
    return { ok: true, raw: JSON.stringify(res) };
  } catch (err) {
    return { ok: false, raw: String(err) };
  }
}
async function restore(amountUsdc: number) {
  if (amountUsdc <= 0) return;
  try {
    await exchange.updateIsolatedMargin({
      asset: meta!.idx,
      isBuy: target!.isLong,
      ntli: toNtli(amountUsdc, 1),
    });
  } catch (err) {
    console.log(`  ⚠️ 加回还原失败（请手动核对仓位）：${String(err)}`);
  }
}

// 在 F_im / F_mm / F_10 三档附近加密试减，定位真实地板落在哪个候选
const probes = [
  { label: "F_im(文档/IM) 略上", remaining: c0.F_im * 1.01 },
  { label: "F_im(文档/IM)", remaining: c0.F_im },
  { label: "F_im 略下", remaining: c0.F_im * 0.99 },
  { label: "F_im/F_mm 之间", remaining: (c0.F_im + Math.max(c0.F_mm, c0.F_10)) / 2 },
  { label: "max(F_mm,F_10) 略上", remaining: Math.max(c0.F_mm, c0.F_10) * 1.01 },
  { label: "max(F_mm,F_10)", remaining: Math.max(c0.F_mm, c0.F_10) },
  { label: "max(F_mm,F_10) 略下", remaining: Math.max(c0.F_mm, c0.F_10) * 0.99 },
].sort((a, b) => b.remaining - a.remaining);

let lastAccepted: number | null = null;
let firstRejected: { label: string; remaining: number; raw: string } | null = null;
for (const t of probes) {
  if (t.remaining >= c0.margin) continue;
  process.stdout.write(`  试减至剩余 ${t.remaining.toFixed(4)} (${t.label}) ... `);
  const r = await reduceTo(t.remaining);
  if (r.ok) {
    console.log(`✅ 接受`);
    lastAccepted = t.remaining;
    const live = (await isolatedPositions()).find((p) => p.coin === wantCoin)!;
    await restore(c0.margin - Number(live.marginUsed)); // 立即还原
    await new Promise((res) => setTimeout(res, 600));
  } else {
    console.log(`✖ 拒绝/跳过\n     ↳ HL 原文: ${r.raw}`);
    firstRejected = { label: t.label, remaining: t.remaining, raw: r.raw };
    break;
  }
}
const final = (await isolatedPositions()).find((p) => p.coin === wantCoin);
if (final) await restore(c0.margin - Number(final.marginUsed)); // 收尾兜底还原

console.log("\n=== 判读（写回 FINDINGS.md「F7」）===");
console.log(`  最后被接受的剩余保证金: ${lastAccepted?.toFixed(4) ?? "（无）"}`);
if (firstRejected) {
  console.log(
    `  首次被拒的剩余保证金  : ${firstRejected.remaining.toFixed(4)} (${firstRejected.label})`,
  );
  const floorMid =
    lastAccepted != null ? (firstRejected.remaining + lastAccepted) / 2 : firstRejected.remaining;
  console.log(
    `  → 真实地板落在 (${firstRejected.remaining.toFixed(4)}, ${lastAccepted?.toFixed(4) ?? "?"}]，取中点估算：`,
  );
  verdict(c0, c0.margin - floorMid);
}
console.log(`  最终 marginUsed 应≈跑前 ${c0.margin.toFixed(4)}（核对收尾还原）。`);
