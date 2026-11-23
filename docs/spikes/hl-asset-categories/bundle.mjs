// 只读抓官方前端 bundle，搜分类名单与分类 endpoint 调用
import { mkdirSync, writeFileSync } from "node:fs";

const origin = process.argv[2] ?? "https://app.hyperliquid.xyz";
const dir = new URL("./bundle_" + new URL(origin).hostname + "/", import.meta.url);
mkdirSync(dir, { recursive: true });
const html = await (await fetch(origin + "/trade")).text();
const queue = [...html.matchAll(/(?:src|href)="(\/?assets\/[^"]+\.js)"/g)].map((m) =>
  m[1].replace(/^\//, ""),
);
const seen = new Set();
const needles = [
  "CHIP FET RNDR",
  "perpCategories",
  "perpConciseAnnotations",
  "perpAnnotation",
  "preipo",
  "km:USBOND",
  '"xyz","hyna"',
  "Pre-IPO",
];
const hits = {};
while (queue.length && seen.size < 1500) {
  const p = queue.shift();
  if (seen.has(p)) continue;
  seen.add(p);
  let t;
  try {
    t = await (await fetch(origin + "/" + p)).text();
  } catch {
    continue;
  }
  for (const m of t.matchAll(/["'`(/]((?:assets\/)?[\w.-]+-[\w-]{6,}\.js)["'`)]/g)) {
    const q = m[1].startsWith("assets/") ? m[1] : "assets/" + m[1];
    if (!seen.has(q)) queue.push(q);
  }
  for (const n of needles)
    if (t.includes(n)) {
      (hits[n] ??= []).push(p);
      writeFileSync(new URL(p.replace("assets/", ""), dir), t);
    }
}
console.log("fetched", seen.size);
console.log(JSON.stringify(hits, null, 1));
