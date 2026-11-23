/**
 * Spike：HL「每用户最多 10 个生效 builder 授权」满额后再授权，/exchange 回什么报错原文？
 * 顺带测：授权额设 0%（撤销）能否腾出名额；授权给账户无资金的 builder 地址是否被拒。
 *
 * HL doc（只写上限，未写报错原文）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes
 *
 * 做法：新生成一把一次性钱包（不占共享测试账户的名额），由 funder（DEV_WALLET_PK）usdSend 少量 USDC
 * 激活；依次授权 10 个随机 builder → 第 11 个授权 Sigla builder → 撤销 1 个 → 再授权 Sigla。
 * 用法：复制到 packages/shared-kernel/ 下（借它的 @nktkas/hyperliquid 与 viem），
 *   `FUNDER_PK=0x... OUT=path.json pnpm exec tsx .spike-builder-limit.mts`
 */
import { writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const N_BUILDERS = Number(process.env.N_BUILDERS ?? 12);
const SIGLA_BUILDER = "0x1924b8561eef20e70ede628a296175d358be80e5" as const;
const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

const funder = privateKeyToAccount(process.env.FUNDER_PK as Hex);
const freshPk = generatePrivateKey();
const fresh = privateKeyToAccount(freshPk);
const funderEx = new ExchangeClient({ wallet: funder, transport, signatureChainId: "0x66eee" });
const freshEx = new ExchangeClient({ wallet: fresh, transport, signatureChainId: "0x66eee" });

const log: Array<Record<string, unknown>> = [];
const record = (entry: Record<string, unknown>) => {
  log.push({ at: new Date().toISOString(), ...entry });
  console.log(JSON.stringify(entry));
};

function describe(err: unknown) {
  const e = err as { name?: string; message?: string; response?: unknown };
  return { name: e?.name, message: e?.message, response: e?.response };
}

async function approve(label: string, builder: Hex, maxFeeRate: string) {
  try {
    const res = await freshEx.approveBuilderFee({ builder, maxFeeRate });
    record({ step: label, builder, maxFeeRate, ok: true, res });
  } catch (err) {
    record({ step: label, builder, maxFeeRate, ok: false, err: describe(err) });
  }
  const approved = await info.approvedBuilders({ user: fresh.address });
  record({ step: `${label}:approvedBuilders`, count: approved.length });
}


record({ step: "wallets", funder: funder.address, fresh: fresh.address });

// funder 是 unified account：usdSend / spotSend 均回「Action disabled when unified account is active」，
// 改走 sendAsset（spot→spot，与 funds CoreEvmTransferExecutor 同形）
const usdcToken = (await info.spotMeta()).tokens.find((t) => t.index === 0)!;
const usdc = (destination: Hex) => ({
  destination,
  sourceDex: "spot",
  destinationDex: "spot",
  token: `${usdcToken.name}:${usdcToken.tokenId}`,
});
try {
  const res = await funderEx.sendAsset({ ...usdc(fresh.address), amount: "20" });
  record({ step: "fund:sendAsset", ok: true, res });
} catch (err) {
  record({ step: "fund:sendAsset", ok: false, err: describe(err) });
  process.exit(1);
}
await new Promise((r) => setTimeout(r, 3000));
record({
  step: "fresh:state",
  perps: (await info.clearinghouseState({ user: fresh.address })).marginSummary,
  spot: (await info.spotClearinghouseState({ user: fresh.address })).balances,
});

// builder 账户须 ≥100 USDC 才能被授权（随机空地址回「Builder has insufficient balance to be approved.」），
// 故生成 10 把一次性 builder 钱包、各注资 101 USDC，跑完把钱退回 funder。
const builderKeys = Array.from({ length: N_BUILDERS }, () => generatePrivateKey());
const builders = builderKeys.map((k) => privateKeyToAccount(k));
// 一次性 builder 私钥先落 stderr：中途崩也能手动追回注资
builderKeys.forEach((k, i) => console.error(`builder#${i + 1} pk: ${k}`));
const builderExs = builders.map(
  (b) => new ExchangeClient({ wallet: b, transport, signatureChainId: "0x66eee" }),
);
const builderEx = (i: number) => builderExs[i]!;
for (const [i, b] of builders.entries()) {
  try {
    await funderEx.sendAsset({ ...usdc(b.address), amount: "101" });
    // 只看 perps account value：spot 里的 101 USDC 仍回 insufficient，须划进 perp
    await builderEx(i).usdClassTransfer({ amount: "101", toPerp: true });
    record({ step: `fund:builder#${i + 1}`, builder: b.address, ok: true });
  } catch (err) {
    record({ step: `fund:builder#${i + 1}`, ok: false, err: describe(err) });
    process.exit(1);
  }
}
await new Promise((r) => setTimeout(r, 3000));

for (const [i, b] of builders.entries()) await approve(`approve#${i + 1}`, b.address, "0.001%");
await approve(`approve#${N_BUILDERS + 1}:sigla`, SIGLA_BUILDER, "0.05%");
record({ step: "approvedBuilders", list: await info.approvedBuilders({ user: fresh.address }) });

// 授权不设限 ⇒ 看「10 active」是否在下单时卡：fresh 划 15 USDC 进 perp，挂远离盘口的 ALO 买单带 builder 码
await freshEx.usdClassTransfer({ amount: "15", toPerp: true });
const [meta, ctxs] = await info.metaAndAssetCtxs();
const btc = meta.universe.findIndex((u) => u.name === "BTC");
const px = new BigNumber(ctxs[btc]!.markPx).times(0.5).integerValue(BigNumber.ROUND_FLOOR).toString();
async function orderWith(label: string, builder: Hex, f: number) {
  try {
    const res = await freshEx.order({
      orders: [{ a: btc, b: true, p: px, s: "0.001", r: false, t: { limit: { tif: "Alo" } } }],
      grouping: "na",
      builder: { b: builder, f },
    });
    record({ step: `order:${label}`, builder, f, ok: true, res });
    const st = res.response.data.statuses[0] as { resting?: { oid: number } };
    if (st.resting) await freshEx.cancel({ cancels: [{ a: btc, o: st.resting.oid }] });
  } catch (err) {
    record({ step: `order:${label}`, builder, f, ok: false, err: describe(err) });
  }
}
await orderWith("builder#1", builders[0]!.address, 1);
await orderWith(`builder#${N_BUILDERS}`, builders[N_BUILDERS - 1]!.address, 1);
await orderWith("sigla(last approved)", SIGLA_BUILDER, 50);

// 撤销是否腾出计数
await approve("revoke#1(0%)", builders[0]!.address, "0%");
await orderWith("builder#1-after-revoke", builders[0]!.address, 1);

// 退款：builder 钱包把 spot USDC 余额全额发回 funder（新账户激活可能扣费，按实际余额发）
for (const [i, b] of builders.entries()) {
  const ex = builderEx(i);
  const perp = (await info.clearinghouseState({ user: b.address })).withdrawable;
  try {
    await ex.usdClassTransfer({ amount: perp, toPerp: false });
  } catch (err) {
    record({ step: `refund:builder#${i + 1}:toSpot`, ok: false, err: describe(err) });
  }
  const balance = (await info.spotClearinghouseState({ user: b.address })).balances.find(
    (x) => x.token === 0,
  );
  try {
    await ex.sendAsset({ ...usdc(funder.address), amount: balance?.total ?? "0" });
    record({ step: `refund:builder#${i + 1}`, amount: balance?.total, ok: true });
  } catch (err) {
    record({ step: `refund:builder#${i + 1}`, amount: balance?.total, ok: false, err: describe(err) });
  }
}

writeFileSync(
  process.env.OUT ?? "builder-limit.json",
  JSON.stringify({ freshAddress: fresh.address, log }, null, 2),
);
// 一次性钱包私钥只写 stderr 供手动追查，不进产物
console.error(`fresh pk (testnet throwaway): ${freshPk}`);
