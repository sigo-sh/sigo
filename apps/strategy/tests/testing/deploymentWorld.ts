import { env, exports } from "cloudflare:workers";

import type { ArchivedTimeframe } from "@sigla/strategy/server";
import {
  archiveKeys,
  SAMPLE_CHUNKS,
  sampleCoverageIndex,
  syntheticFifteenMinuteChunks,
} from "@sigla/strategy/testing";

// 模拟部署集成测的共用摆设（SIGLA-1877 / SIGLA-1878）：行情是样例归档（BTC 4h + 资金费）整体挪到 2031 Q1（与 2025 Q1 一样
// 不是闰年，月份一一对应）——workerd 按真实时钟调度 alarm，拨到真实时间的过去会被立刻触发，挪到未来才能由测试手动推进。
// 测试用假时钟把「现在」拨到 2031-03-01 02:00 启动（DO 与测试同一个 isolate，Date 一起被换掉；沙箱不读时间）。采集进度由
// 覆盖范围索引模拟。

export const ORIGIN = "https://strategy.testnet.sigla.pro";
export const H4 = 4 * 60 * 60 * 1000;
export const ARCHIVE_FROM = Date.UTC(2031, 0, 1);
const SHIFT = ARCHIVE_FROM - Date.UTC(2025, 0, 1);
export const START = Date.UTC(2031, 2, 1, 2);
export const LAST_WARM_BAR = Date.UTC(2031, 1, 28, 20);
export const WARM_BARS = (LAST_WARM_BAR + H4 - ARCHIVE_FROM) / H4;
/** 第 k 根交易的 K 线（k = 1 是启动后第一根）收盘之后 10 秒。 */
export const afterClose = (k: number) => LAST_WARM_BAR + (k + 1) * H4 + 10_000;

/** 带会话打一次 HTTP。 */
export async function call<T>(method: string, path: string, token: string, body?: unknown) {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: response.status, json: (await response.json()) as T };
}

type Row = readonly [number, ...string[]];

/** 样例分块挪到 2031：时刻加上 SHIFT，月份键跟着换年。 */
function shifted([key, value]: readonly [string, unknown]): [string, unknown] {
  const chunk = value as { month?: string; candles?: Row[]; rates?: Row[] };
  const month = chunk.month?.replace("2025", "2031");
  if (month === undefined) return [key, value];
  const move = (rows: Row[]) => rows.map(([time, ...rest]) => [time + SHIFT, ...rest]);
  if (chunk.candles !== undefined) {
    const { coin, interval } = value as { coin: string; interval: ArchivedTimeframe };
    return [
      archiveKeys.candles(coin, interval, month),
      { ...chunk, month, candles: move(chunk.candles) },
    ];
  }
  const { coin } = value as { coin: string };
  return [archiveKeys.funding(coin, month), { ...chunk, month, rates: move(chunk.rates ?? []) }];
}

/** 把挪到 2031 的样例归档灌进本地 R2，采集进度拨到启动那一刻。 */
export async function seedSampleArchive(): Promise<void> {
  for (const entry of [...SAMPLE_CHUNKS, ...syntheticFifteenMinuteChunks()]) {
    const [key, value] = shifted(entry);
    await env.MARKET_ARCHIVE.put(key, JSON.stringify(value));
  }
  await publishCoverage(START);
}

/** 采集进度：4h 收录到 `through` 之前收盘的那根，资金费收录到 `through` 之前。 */
export async function publishCoverage(through: number): Promise<void> {
  const coverage = sampleCoverageIndex(through, { from: ARCHIVE_FROM });
  await env.MARKET_ARCHIVE.put(archiveKeys.coverage, JSON.stringify(coverage));
}

/** 建脚本、存版本、建运行配置（BTC 4h、1 倍、零成本）。 */
export async function createDeployable(source: string, token: string) {
  const script = await call<{ script: { id: string } }>("POST", "/scripts", token, {
    name: "deployed",
  });
  const scriptId = script.json.script.id;
  const version = await call<{ version: { id: string } }>(
    "POST",
    `/scripts/${scriptId}/versions`,
    token,
    { source },
  );
  const runConfig = await call<{ runConfig: { id: string } }>(
    "POST",
    `/scripts/${scriptId}/run-configs`,
    token,
    { coin: "BTC", interval: "4h", leverage: 1, costs: { slippageBps: 0, hlFeeRate: "0" } },
  );
  return {
    scriptId,
    versionId: version.json.version.id,
    runConfigId: runConfig.json.runConfig.id,
  };
}

/** tests/fakeServer.js 的测试专用 RPC：它同时是推送 Queue 的消费者，并替 users 答最近活跃时间。 */
export const server = env.SERVER as unknown as {
  pushedIntents(): Promise<
    { readonly deploymentId?: string; readonly notice?: string; readonly userId: string }[]
  >;
  setLastSeen(userId: string, at: string): Promise<void>;
};

/** 等推送 Queue 把这个部署的意图送到消费者（Queue 投递是异步的）。 */
export async function pushesFor(deploymentId: string, count: number) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const found = (await server.pushedIntents()).filter(
      (intent) => intent.deploymentId === deploymentId,
    );
    if (found.length >= count) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`expected ${count} pushes for ${deploymentId}`);
}
