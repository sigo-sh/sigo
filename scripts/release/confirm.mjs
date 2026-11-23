#!/usr/bin/env node
// confirm.mjs — 逐 Worker 上线确认（ADR-0318 §4.2）：轮询探针到回出刚上传的版本，并用 CF API 核对 active deployment。
//
//   node scripts/release/confirm.mjs --self-test
//
// 探针形状：Worker `/version` → `{ ok, versionId, release }`（version_metadata + 发布注入的 SIGLA_RELEASE）；
// 前端壳 web 的 `version.json` 是静态资源、拿不到 version id → `{ ok, release }`，只比 release，version id 靠 CF API 核。
import { fileURLToPath } from "node:url";

import { cfApi, main, selfTester } from "./lib.mjs";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** `wrangler versions upload` 输出里的新版本 id。 */
export function parseUploadVersionId(output) {
  return output.match(new RegExp(`Worker Version ID:\\s*(${UUID})`, "i"))?.[1] ?? null;
}

/** `wrangler deploy` 输出里的新版本 id。 */
export function parseDeployVersionId(output) {
  return output.match(new RegExp(`Current Version ID:\\s*(${UUID})`, "i"))?.[1] ?? null;
}

/** `versions upload` 因待应用的 DO migration 被拒（只能 `wrangler deploy`，ADR-0318 §4.3）。 */
export function isPendingDoMigration(text) {
  return /pending Durable Object migration/i.test(text);
}

/** 首次发布的 Worker 还不存在：`versions upload` 拒绝，须先 `wrangler deploy` 创建。 */
export function isWorkerMissing(text) {
  return /cannot upload a new version of a Worker that does not yet exist/i.test(text);
}

/** CF API deployments 列表（新的在前）里当前 100% 的版本 id；灰度中 / 空回 null。 */
export function activeVersionOf(deployments) {
  const latest = [...(deployments ?? [])].sort((a, b) =>
    String(b.created_on).localeCompare(String(a.created_on)),
  )[0];
  const full = (latest?.versions ?? []).filter((v) => v.percentage === 100);
  return full.length === 1 ? full[0].version_id : null;
}

/** CF API deployments 列表（新的在前）里最新一条的版本拆分 `[{ versionId, percentage }]`；空回 []（渐进档确认用）。 */
export function activeSplitOf(deployments) {
  const latest = [...(deployments ?? [])].sort((a, b) =>
    String(b.created_on).localeCompare(String(a.created_on)),
  )[0];
  return (latest?.versions ?? []).map((v) => ({
    versionId: v.version_id,
    percentage: v.percentage,
  }));
}

/** 探针响应是否就是这次发布。 */
export function probeMatches(body, { versionId, release, frontend }) {
  if (!body || body.ok !== true || String(body.release ?? "") !== String(release)) return false;
  return frontend ? true : body.versionId === versionId;
}

/**
 * 首次发布的新 Worker 还没有 deployments 记录，CF 回 404；这不是错误，等价于「没有 active 版本」。
 * @param {string} text
 */
export function isMissingDeploymentRecord(text) {
  return /\s404\s/.test(String(text ?? ""));
}

/** @param {string} worker */
async function deploymentsOf(worker) {
  try {
    return await cfApi(`/workers/scripts/${worker}/deployments`);
  } catch (error) {
    if (isMissingDeploymentRecord(error?.message)) return null;
    throw error;
  }
}

export async function activeVersion(worker) {
  const result = await deploymentsOf(worker);
  return activeVersionOf(result?.deployments);
}

export async function activeSplit(worker) {
  const result = await deploymentsOf(worker);
  return activeSplitOf(result?.deployments);
}

/**
 * 轮询 CF active deployment 直到等于 versionId 或超时。versions deploy 刚成功时 deployments 列表偶尔仍回上一条
 * （读后写延迟，frontend 探针只比 release 号、不会替它等），一次性读会误判确认失败。
 * @returns {Promise<{ ok: boolean, active: string | null }>}
 */
export async function waitForActive(
  versionId,
  { getActive, timeoutMs = 60_000, intervalMs = 3_000, sleep = defaultSleep, now = Date.now },
) {
  const deadline = now() + timeoutMs;
  for (;;) {
    const active = await getActive();
    if (active === versionId) return { ok: true, active };
    if (now() >= deadline) return { ok: false, active };
    await sleep(intervalMs);
  }
}

/**
 * 轮询探针直到匹配或超时。`fetchImpl` / `sleep` 可注入（self-test）。
 * @returns {Promise<{ ok: boolean, last: string, at: string | null }>}
 */
export async function waitForProbe(
  url,
  expected,
  { timeoutMs, intervalMs = 3_000, fetchImpl = fetch, sleep = defaultSleep, now = Date.now } = {},
) {
  const deadline = now() + timeoutMs;
  let last = "未请求";
  for (;;) {
    try {
      const response = await fetchImpl(`${url}?release=${expected.release}&t=${now()}`, {
        headers: { "cache-control": "no-cache" },
      });
      const text = await response.text();
      last = `${response.status} ${text.slice(0, 160).trim()}`;
      if (response.ok && probeMatches(JSON.parse(text), expected))
        return { ok: true, last, at: new Date(now()).toISOString() };
    } catch (error) {
      last = error.message;
    }
    if (now() >= deadline) return { ok: false, last, at: null };
    await sleep(intervalMs);
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function selfTest() {
  const t = selfTester("release/confirm");
  const id = "43da8da2-a208-4b9c-9a9d-569e4fb91b3c";
  t.expect(
    "upload 输出取版本 id",
    parseUploadVersionId(`Uploaded sigla-api-testnet\nWorker Version ID: ${id}\n`) === id,
  );
  t.expect(
    "deploy 输出取版本 id",
    parseDeployVersionId(`Deployed\nCurrent Version ID: ${id}\n`) === id,
  );
  t.expect("没有版本行回 null", parseUploadVersionId("Uploaded x") === null);
  t.expect(
    "识别待应用 DO migration 的拒绝",
    isPendingDoMigration(
      "This Worker has a pending Durable Object migration, which cannot be applied by `wrangler versions upload`.",
    ),
  );
  t.expect(
    "其它错误不当 DO migration",
    !isPendingDoMigration("Authentication error [code: 10000]"),
  );
  t.expect(
    "识别首次发布 Worker 不存在",
    isWorkerMissing(
      "You cannot upload a new version of a Worker that does not yet exist. Please run the `deploy` command first.",
    ),
  );
  t.expect("普通错误不当 Worker 不存在", !isWorkerMissing("Authentication error [code: 10000]"));
  t.expect(
    "新 Worker 的 deployments 404 视为无 active 版本",
    isMissingDeploymentRecord(
      "Cloudflare GET /client/v4/accounts/x/workers/scripts/sigla-ops-testnet/deployments → 404 {",
    ),
  );
  t.expect("其它错误不当 404", !isMissingDeploymentRecord("Cloudflare … → 500 {}"));
  t.expect(
    "最新一条部署的单一 100% 版本即 active",
    activeVersionOf([
      { created_on: "2026-11-18T01:00:00Z", versions: [{ version_id: "old", percentage: 100 }] },
      { created_on: "2026-11-18T02:00:00Z", versions: [{ version_id: id, percentage: 100 }] },
    ]) === id,
  );
  t.expect(
    "灰度中不算单一版本",
    activeVersionOf([
      {
        created_on: "x",
        versions: [
          { version_id: id, percentage: 50 },
          { version_id: "y", percentage: 50 },
        ],
      },
    ]) === null,
  );
  t.expect("空列表回 null", activeVersionOf([]) === null && activeVersionOf(undefined) === null);
  t.expect(
    "渐进档读出最新一条的拆分",
    JSON.stringify(
      activeSplitOf([
        { created_on: "2026-11-18T01:00:00Z", versions: [{ version_id: "old", percentage: 100 }] },
        {
          created_on: "2026-11-18T02:00:00Z",
          versions: [
            { version_id: id, percentage: 10 },
            { version_id: "old", percentage: 90 },
          ],
        },
      ]),
    ) ===
      JSON.stringify([
        { versionId: id, percentage: 10 },
        { versionId: "old", percentage: 90 },
      ]),
  );
  t.expect("拆分空列表回 []", activeSplitOf(undefined).length === 0);
  const want = { versionId: id, release: "42", frontend: false };
  t.expect(
    "Worker 探针 id + release 都对才过",
    probeMatches({ ok: true, versionId: id, release: "42" }, want),
  );
  t.expect(
    "Worker 探针 id 不对不过（旧版还在接请求）",
    !probeMatches({ ok: true, versionId: "old", release: "42" }, want),
  );
  t.expect("release 不对不过", !probeMatches({ ok: true, versionId: id, release: "41" }, want));
  t.expect("旧形状 { ok, sha } 不过", !probeMatches({ ok: true, sha: "abc" }, want));
  t.expect(
    "前端只比 release",
    probeMatches({ ok: true, release: "42" }, { release: "42", frontend: true }),
  );

  // 轮询：第二次回到新版本即过；一直旧版到超时即不过。
  let clock = 0;
  const responses = [
    { ok: true, versionId: "old", release: "41" },
    { ok: true, versionId: id, release: "42" },
  ];
  const fakeFetch = async () => {
    const body = responses.shift() ?? { ok: true, versionId: "old", release: "41" };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const timing = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    intervalMs: 1000,
  };
  const hit = await waitForProbe("https://x/version", want, {
    ...timing,
    timeoutMs: 10_000,
    fetchImpl: fakeFetch,
  });
  t.expect("轮询到新版本即确认", hit.ok && clock === 1000);
  clock = 0;
  const miss = await waitForProbe("https://x/version", want, {
    ...timing,
    timeoutMs: 5_000,
    fetchImpl: fakeFetch,
  });
  t.expect(
    "一直旧版到超时 = 失败，带最后响应",
    !miss.ok && miss.last.includes("old") && clock >= 5_000,
  );
  clock = 0;
  const seq = ["old", "old", "new"];
  const lagged = await waitForActive("new", {
    ...timing,
    getActive: async () => seq.shift() ?? "new",
  });
  t.expect("active 先旧后新 = 轮询到确认", lagged.ok && lagged.active === "new");
  clock = 0;
  const stuck = await waitForActive("new", {
    ...timing,
    timeoutMs: 5_000,
    getActive: async () => "old",
  });
  t.expect(
    "active 一直旧到超时 = 失败，带最后值",
    !stuck.ok && stuck.active === "old" && clock >= 5_000,
  );
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async (argv) => {
    if (argv[0] === "--self-test") return selfTest();
    throw new Error("confirm.mjs 只有 --self-test；确认由 deploy.mjs 调用");
  });
}
