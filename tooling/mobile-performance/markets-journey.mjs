// SIGLA-2085：All markets push 页 → 返回搜索并切 Trade → 搜索 → All markets。
// 列表离场会卸载，与旧 Markets 常驻 tab 的隐藏窗口不再可比。
// 交互脚本从运行时拼 YAML 字符串改为仓内静态 .ad（SIGLA-633）：选择器逐市场展开成
// `markets-<段>.<市场>.ad`，不再拼串，也不再有 maestro 硬编码路径。
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

export async function prepareMarkets(replayScript, prefix, market) {
  await writeFile(
    `${prefix}-navigation-scenario.json`,
    JSON.stringify(
      {
        schemaVersion: 2,
        journey: "trade-search-all-markets-roundtrip",
        baselineCompatibleSince: "SIGLA-2085",
        previousBaseline: "invalidated: Markets tab removed",
      },
      null,
      2,
    ) + "\n",
  );
  await replayScript(`markets-prepare.${market}.ad`, prefix, "prepare");
}

export async function visitMarkets(replayScript, prefix, market) {
  const status = async () => await (await fetch("http://localhost:9898/status")).json();
  const waitTick = async (tick) => {
    while ((await status()).ticks < tick) await delay(200);
  };
  await waitTick(300);
  await writeFile(`${prefix}-visible-demand.json`, JSON.stringify(await status(), null, 2));
  await replayScript(`markets-leave.${market}.ad`, prefix, "leave");
  const hidden = await status();
  if (hidden.ticks >= 800) throw new Error("Trade 可见确认晚于隐藏采样窗口，本轮无效");
  await writeFile(`${prefix}-leave-confirmed.json`, JSON.stringify(hidden, null, 2));
  await waitTick(940);
  await writeFile(`${prefix}-hidden-demand.json`, JSON.stringify(await status(), null, 2));
  await replayScript(`markets-return.${market}.ad`, prefix, "return");
  await writeFile(`${prefix}-returned-demand.json`, JSON.stringify(await status(), null, 2));
}
