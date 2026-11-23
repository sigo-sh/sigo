// SSRF 第二轮：补对照组。第一轮 nip.io 全 1016 / httpbin 403 可能不是 Cloudflare 的行为。
import { readFileSync, writeFileSync } from "node:fs";

const TOKEN = readFileSync(new URL(".spike-token", import.meta.url), "utf8").trim();
const ON = "https://sigla-spike-bot-cn-on.forsigner.workers.dev";
const OFF = "https://sigla-spike-bot-cn-off.forsigner.workers.dev";
const call = async (base, hint, specs) =>
  (
    await fetch(base, {
      method: "POST",
      headers: { "x-spike-token": TOKEN },
      body: JSON.stringify({ hint, specs }),
    })
  ).json();
const short = (r) =>
  r.ok
    ? {
        status: r.status,
        ms: r.totalMs,
        redirected: r.redirected,
        finalUrl: r.finalUrl,
        location: r.location,
        server: r.server,
        preview: r.preview.slice(0, 300),
      }
    : { error: r.error, ms: r.ms };
const doh = async (name, type) =>
  (
    await (
      await fetch(`https://cloudflare-dns.com/dns-query?name=${name}&type=${type}`, {
        headers: { accept: "application/dns-json" },
      })
    ).json()
  ).Answer?.map((a) => a.data) ?? [];

const hosts = [
  "127.0.0.1.nip.io",
  "10.0.0.1.nip.io",
  "169.254.169.254.nip.io",
  "8.8.8.8.nip.io",
  "1.1.1.1.nip.io",
  "140.82.112.3.nip.io",
  "127.0.0.1.sslip.io",
  "10.0.0.1.sslip.io",
  "8.8.8.8.sslip.io",
  "1.1.1.1.sslip.io",
  "localtest.me",
  "lvh.me",
  "--1.sslip.io",
];
const dns = {};
for (const h of hosts) dns[h] = { A: await doh(h, "A"), AAAA: await doh(h, "AAAA") };
console.log(JSON.stringify(dns));

const targets = [
  "https://8.8.8.8.nip.io/",
  "http://8.8.8.8.nip.io/",
  "https://8.8.8.8.sslip.io/",
  "http://8.8.8.8.sslip.io/",
  "https://1.1.1.1.nip.io/cdn-cgi/trace",
  "https://1.1.1.1.sslip.io/cdn-cgi/trace",
  "http://140.82.112.3.nip.io/",
  "https://140.82.112.3.sslip.io/",
  "https://140.82.112.3/",
  "http://140.82.112.3/",
  "https://93.184.215.14/",
  "http://127.0.0.1.sslip.io/",
  "https://10.0.0.1.sslip.io/",
  "http://10.0.0.1.sslip.io/",
  "http://169.254.169.254.sslip.io/latest/meta-data/",
  "http://lvh.me/",
  "https://lvh.me/",
  "https://nip.io/",
  "https://sslip.io/",
];
const redirectEndpoints = {
  "httpbingo→127.0.0.1": "https://httpbingo.org/redirect-to?url=http%3A%2F%2F127.0.0.1%2F",
  "httpbingo→169.254":
    "https://httpbingo.org/redirect-to?url=http%3A%2F%2F169.254.169.254%2Flatest%2Fmeta-data%2F",
  "httpbingo→10.0.0.1.sslip":
    "https://httpbingo.org/redirect-to?url=http%3A%2F%2F10.0.0.1.sslip.io%2F",
  "peer→127.0.0.1": `${ON}/redirect?to=${encodeURIComponent("http://127.0.0.1/")}`,
  "peer→169.254": `${ON}/redirect?to=${encodeURIComponent("http://169.254.169.254/latest/meta-data/")}`,
  "peer→10.0.0.1.sslip": `${ON}/redirect?to=${encodeURIComponent("http://10.0.0.1.sslip.io/")}`,
  "peer→example http": `${ON}/redirect?to=${encodeURIComponent("http://example.com/")}`,
};
const out = { at: new Date().toISOString(), dns };
for (const [flag, base] of [
  ["on", ON],
  ["off", OFF],
]) {
  const r = await call(
    base,
    null,
    targets.map((url) => ({ url, timeoutMs: 15000 })),
  );
  targets.forEach((t, i) => {
    out[`${flag}/${t}`] = short(r.results[i]);
    console.log(flag, t, JSON.stringify(out[`${flag}/${t}`]).slice(0, 200));
  });
  const names = Object.keys(redirectEndpoints);
  const r2 = await call(
    base,
    null,
    names.map((n) => ({ url: redirectEndpoints[n], timeoutMs: 15000 })),
  );
  names.forEach((n, i) => {
    out[`${flag}/follow ${n}`] = short(r2.results[i]);
    console.log(flag, "follow", n, JSON.stringify(out[`${flag}/follow ${n}`]).slice(0, 240));
  });
  const r3 = await call(
    base,
    null,
    names.map((n) => ({ url: redirectEndpoints[n], redirect: "manual", timeoutMs: 15000 })),
  );
  names.forEach((n, i) => {
    out[`${flag}/manual ${n}`] = short(r3.results[i]);
    console.log(flag, "manual", n, JSON.stringify(out[`${flag}/manual ${n}`]).slice(0, 200));
  });
  // Authorization：跨域 / 同域跳转（假值）
  const hdr = { authorization: "Bearer dummy-not-a-key" };
  const r4 = await call(base, null, [
    {
      url: `https://httpbingo.org/redirect-to?url=${encodeURIComponent("https://httpbin.org/headers")}`,
      headers: hdr,
      previewChars: 800,
    },
    {
      url: `https://httpbingo.org/redirect-to?url=${encodeURIComponent("https://httpbingo.org/headers")}`,
      headers: hdr,
      previewChars: 800,
    },
  ]);
  ["cross-origin", "same-origin"].forEach((l, i) => {
    const has = /dummy-not-a-key/.test(r4.results[i].preview ?? "");
    out[`${flag}/auth ${l}`] = {
      status: r4.results[i].status,
      authorizationForwarded: has,
      finalUrl: r4.results[i].finalUrl,
    };
    console.log(flag, "auth", l, JSON.stringify(out[`${flag}/auth ${l}`]));
  });
}
writeFileSync(new URL("results/ssrf2.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
