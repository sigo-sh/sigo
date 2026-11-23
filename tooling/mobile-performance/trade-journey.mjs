// Trade 的可见/隐藏窗口使用真实外层 tab，截图与控件断言确认实际导航。
// 交互脚本从运行时拼 YAML 字符串改为仓内静态 .ad（SIGLA-633）：选择器逐市场展开成
// `trade-<段>.<市场>.ad`，不再拼串，也不再有 maestro 硬编码路径。
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export async function prepareTrade(replayScript, prefix, market) {
  await replayScript(`trade-prepare.${market}.ad`, prefix, "prepare-trade");
}

export async function visitTrade(replayScript, prefix, market) {
  const status = async () => await (await fetch("http://localhost:9898/status")).json();
  const waitTick = async (tick) => {
    while ((await status()).ticks < tick) await delay(200);
  };
  await waitTick(300);
  const visible = await status();
  await writeFile(`${prefix}-visible-demand.json`, JSON.stringify(visible, null, 2));
  await replayScript(`trade-leave.${market}.ad`, prefix, "leave-trade");
  const hidden = await status();
  if (hidden.ticks >= 800) throw new Error("离页断言晚于隐藏采样窗口");
  await writeFile(`${prefix}-leave-confirmed.json`, JSON.stringify(hidden, null, 2));
  await waitTick(940);
  const hiddenDemand = await status();
  await writeFile(`${prefix}-hidden-demand.json`, JSON.stringify(hiddenDemand, null, 2));
  await replayScript(`trade-return.${market}.ad`, prefix, "return-trade");
  const returned = await status();
  await writeFile(`${prefix}-returned-demand.json`, JSON.stringify(returned, null, 2));

  const marketCoin = market === "BTC" ? "BTC" : "@1035";
  const marketTypes =
    marketCoin === "BTC"
      ? ["activeAssetCtx", "l2Book", "bbo", "activeAssetData", "trades"]
      : ["bbo", "activeAssetCtx", "trades", "l2Book"];
  const hasDemand = (snapshot, type) =>
    snapshot.subscriptions.some(
      (subscription) => subscription.type === type && subscription.coin === marketCoin,
    );
  const missingVisible = marketTypes.filter((type) => !hasDemand(visible, type));
  const retainedHidden = marketTypes.filter((type) => hasDemand(hiddenDemand, type));
  const missingReturned = marketTypes.filter((type) => !hasDemand(returned, type));
  const comparison = { marketCoin, marketTypes, missingVisible, retainedHidden, missingReturned };
  await writeFile(`${prefix}-demand-comparison.json`, JSON.stringify(comparison, null, 2));
  if (missingVisible.length || retainedHidden.length || missingReturned.length)
    throw new Error(`Trade 展示需求生命周期失败: ${JSON.stringify(comparison)}`);
}
