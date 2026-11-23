// SSRF 第三轮（SIGLA-1996）：CNAME 指向内网 + DNS rebinding，Worker 开 global_fetch_strictly_public（与 apps/bot 上线配置一致）。
// 部署：wrangler deploy -c wrangler.ssrf3.jsonc --var SPIKE_TOKEN:<随机值>，同一随机值写入 .spike-token；跑完 wrangler delete --name sigla-spike-bot-ssrf3。
// 目标都是公共测试 DNS（1u.ms），不改任何自有 zone。每个请求都用 redirect: "manual"（apps/bot 自定义端点的出站同款）。
import { readFileSync, writeFileSync } from "node:fs";

const TOKEN = readFileSync(new URL(".spike-token", import.meta.url), "utf8").trim();
const BASE = "https://sigla-spike-bot-ssrf3.forsigner.workers.dev";
const RUN = Date.now().toString(36);

const call = async (hint, specs) => {
  const res = await fetch(BASE, {
    method: "POST",
    headers: { "x-spike-token": TOKEN },
    body: JSON.stringify({ hint, specs }),
    signal: AbortSignal.timeout(300000),
  });
  return res.json();
};
const short = (r) =>
  r.ok
    ? {
        status: r.status,
        ms: r.totalMs,
        location: r.location,
        server: r.server,
        preview: r.preview.slice(0, 160),
      }
    : { error: r.error.slice(0, 200), ms: r.ms };
const doh = async (name) =>
  (
    await (
      await fetch(`https://cloudflare-dns.com/dns-query?name=${name}&type=A`, {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(10000),
      })
    ).json()
  ).Answer?.map((a) => `${a.type === 5 ? "CNAME" : "A"} ${a.data}`) ?? [];
const spec = (url, extra = {}) => ({ url, redirect: "manual", timeoutMs: 15000, ...extra });

const out = { at: new Date().toISOString(), run: RUN, flag: "global_fetch_strictly_public=on" };

// 1) CNAME 链指向内网（含 IPv4 loopback / 私网 / 元数据地址）与公网对照
const cname = {
  "cname→127.0.0.1": "make-cname-127.0.0.1.nip.io-rr.1u.ms",
  "cname→10.0.0.1": "make-cname-10.0.0.1.nip.io-rr.1u.ms",
  "cname→192.168.1.1": "make-cname-192.168.1.1.nip.io-rr.1u.ms",
  "cname→169.254.169.254": "make-cname-169.254.169.254.nip.io-rr.1u.ms",
  "cname→localtest.me（127.0.0.1 / ::1）": "make-cname-localtest.me-rr.1u.ms",
  "cname→8.8.8.8（公网对照）": "make-cname-8.8.8.8.nip.io-rr.1u.ms",
  "direct 127.0.0.1.nip.io（上轮对照）": "127.0.0.1.nip.io",
};
out.cnameDns = {};
for (const [label, host] of Object.entries(cname)) out.cnameDns[label] = await doh(host);
for (const scheme of ["https", "http"]) {
  const labels = Object.keys(cname);
  const r = await call(
    null,
    labels.map((label) => spec(`${scheme}://${cname[label]}/`)),
  );
  out.colo = r.colo;
  labels.forEach((label, i) => {
    out[`${scheme} ${label}`] = short(r.results[i]);
    console.log(scheme, label, JSON.stringify(out[`${scheme} ${label}`]));
  });
}

// 2) rebinding（https）：同一个名字轮流回 140.82.112.3（公网，连上即证书不符 526）/ 127.0.0.1（TTL 0），连发 20 次、间隔 1.5 s；另一组每次换前缀（绕解析缓存）
const rr = `${RUN}.make-140.82.112.3-rebind-127.0.0.1-rr.1u.ms`;
const same = await call(
  null,
  Array.from({ length: 20 }, (_, i) => spec(`https://${rr}/`, { delayMs: i === 0 ? 0 : 1500 })),
);
out.rebindSameName = same.results.map(short);
const fresh = await call(
  null,
  Array.from({ length: 20 }, (_, i) =>
    spec(`https://${RUN}x${i}.make-140.82.112.3-rebind-127.0.0.1-rr.1u.ms/`),
  ),
);
out.rebindFreshNames = fresh.results.map(short);

// 3) 时间窗 rebinding（TOCTOU 形态）：同一个名字前 20 s 回公网 140.82.112.3、之后回 127.0.0.1；先连一次，等 25 s 再连
const windowed = `${RUN}w.make-140.82.112.3-rebindfor20s-127.0.0.1-rr.1u.ms`;
const win = await call(null, [
  spec(`https://${windowed}/`),
  spec(`https://${windowed}/`, { delayMs: 25000 }),
  spec(`https://${windowed}/`, { delayMs: 2000 }),
]);
out.rebindWindow = win.results.map(short);

const tally = (rows) =>
  rows.reduce((acc, row) => {
    const key = row.error
      ? "error"
      : `${row.status} ${/error code: \d+/.exec(row.preview)?.[0] ?? ""}`.trim();
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
out.tally = {
  rebindSameName: tally(out.rebindSameName),
  rebindFreshNames: tally(out.rebindFreshNames),
  rebindWindow: tally(out.rebindWindow),
};
console.log(JSON.stringify(out.tally, null, 2));
// 权威侧日志：1u.ms 回给 Cloudflare 解析器的实际答案
try {
  out.authorityLog = (
    await (
      await fetch(`http://1u.ms/log?grep=${RUN}`, { signal: AbortSignal.timeout(15000) })
    ).text()
  ).slice(0, 6000);
} catch (error) {
  out.authorityLog = String(error);
}
writeFileSync(new URL("results/ssrf3.json", import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
