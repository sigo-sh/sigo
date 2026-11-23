// nightly 摘要链的线程夹具（SIGLA-2017）：由 node 侧用 `@sigla/bot/testing` 的 `genYearThread` 生成（`tests/eval/nightlyFixture.ts`），
// 不进 Worker 产物——填充池 gzip 1.7 MB，打进 bundle 会超 `ci:bundle` 的 1.5 MB 预算，且生产 Worker 不该带测试夹具。
//
// staging Workflow 从 KV `BOT_CONFIG` 按内容哈希读（键里带哈希，读到后再算一遍核对）：生成器或转换一改，`nightlyFixture.test.ts`
// 重算的哈希就对不上下面的常量，提示更新常量并重新上传（README「nightly eval」）；Worker 读到的永远是与本提交逐字节相同的夹具。
import type { ChainFixture } from "./summaryChain";

/** nightly 夹具的生成参数：约半年线程切 40 段（SIGLA-1998 定稿 prompt 的 40 轮长链同规模）。 */
export const NIGHTLY_FIXTURE_PARAMS = { seed: 20_261_107, days: 182, rounds: 40 } as const;

/** `eval:year` 的生成参数：一年线程切 80 段（只在 node 手动跑，不上传）。 */
export const YEAR_FIXTURE_PARAMS = { seed: 20_261_107, days: 365, rounds: 80 } as const;

/** nightly 夹具 JSON（`JSON.stringify(fixture)`）的 SHA-256。 */
export const NIGHTLY_FIXTURE_SHA256 =
  "a74c172fb4861fea8779fc5e1587807fcf807e2d15af8d7226ae963e24dd4248";

export function nightlyFixtureKvKey(sha256: string = NIGHTLY_FIXTURE_SHA256): string {
  return `eval:nightlyFixture:${sha256}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class NightlyFixtureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NightlyFixtureError";
  }
}

/** 从 KV 读夹具并核对哈希：缺键 / 哈希不符都抛（nightly 判红，飞书照发）。 */
export async function readNightlyFixture(kv: KVNamespace): Promise<ChainFixture> {
  const text = await kv.get(nightlyFixtureKvKey(), "text");
  if (text === null) {
    throw new NightlyFixtureError(
      `nightly fixture missing in KV (${nightlyFixtureKvKey()}); upload it, see apps/bot/README.md「nightly eval」`,
    );
  }
  const actual = await sha256Hex(text);
  if (actual !== NIGHTLY_FIXTURE_SHA256) {
    throw new NightlyFixtureError(`nightly fixture hash mismatch (${actual})`);
  }
  return JSON.parse(text) as ChainFixture;
}
