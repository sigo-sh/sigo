/* eslint-disable no-console -- spike 驱动脚本，结果打到 stdout */
// SIGLA-1865：按 run.mjs --billing 记下的整分钟窗口，查 GraphQL Analytics 的 distinctDynamicWorkerCount。
// 依据：https://developers.cloudflare.com/dynamic-workers/pricing/ 「View Dynamic Workers usage」。
// token 取自 wrangler 当前登录态（wrangler auth token --json），不打印、不落盘。
// 用法：node billing-count.mjs [label=online] [YYYY-MM-DD 查全天]
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ACCOUNT = "3dfd0b17e39266ada9e7817c05d83a55";
const here = dirname(fileURLToPath(import.meta.url));
const wrangler = join(here, "../../../apps/bot/node_modules/.bin/wrangler");
const [label = "online", day] = process.argv.slice(2);

const raw = execFileSync(wrangler, ["auth", "token", "--json"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
});
const token = JSON.parse(raw.slice(raw.indexOf("{"))).token;

const QUERY = `query($accountTag: string!, $filter: AccountWorkersInvocationsByOwnerAndScriptGroupsFilter_InputObject) {
  viewer { accounts(filter: { accountTag: $accountTag }) {
    workersInvocationsByOwnerAndScriptGroups(limit: 10000, filter: $filter) {
      uniq { distinctDynamicWorkerCount }
      sum { requests cpuTimeUs }
    }
  } }
}`;

async function count(filter) {
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { accountTag: ACCOUNT, filter } }),
  });
  return r.json();
}

const minute = (iso) => {
  const d = new Date(iso);
  d.setUTCSeconds(0, 0);
  return d.toISOString().replace(".000Z", "Z");
};

const out = { queriedAt: new Date().toISOString(), windows: {} };
if (day) out.day = { filter: { date: day }, result: await count({ date: day }) };
const dir = join(here, "results", label);
for (const f of readdirSync(dir)
  .filter((n) => n.startsWith("billing-") && n !== "billing-count.json" && n.endsWith(".json"))
  .sort()) {
  const b = JSON.parse(readFileSync(join(dir, f), "utf8"));
  // 每步都在独立的整分钟里执行（run.mjs 在步与步之间等到下一分钟 +2s），按该分钟查
  const filter = { datetimeMinute: minute(b.at) };
  out.windows[f] = { filter, result: await count(filter) };
}
writeFileSync(join(dir, "billing-count.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
/* eslint-enable no-console -- 与文件头的 disable 成对 */
