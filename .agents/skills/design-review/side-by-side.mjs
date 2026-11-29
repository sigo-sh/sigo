#!/usr/bin/env node
// 画面对照（design-review skill）：把实现截图和画板 PNG 按同一显示宽度左右并排成一张图，标出两边的像素尺寸。
// 不做像素 diff，只产出给 agent 和大佬看的证据。
//
//   node .agents/skills/design-review/side-by-side.mjs \
//     --impl <实现.png | http(s)://…> --board <画板.png> --out <对照.png> \
//     [--size 1440x900] [--selector <css>] [--dpr 2] [--theme dark|light] [--title 说明]
//
// --impl 给 URL 时先用 Playwright 按 --size、--dpr、--theme 截一张，存成 <out 去扩展名>.impl.png；
// 带 --selector 时只截匹配的第一个元素（组件级对照，如 Gallery 页里的一张卡片），视口默认 1024x768。
// 页面要登录的（真实工作台）先按 verify-web / verify-desktop / verify-mobile skill 自己截图，再把 PNG 传给 --impl。
// 画板 PNG 不存在时（画布还没截，pending）右侧画占位，照样出图，报告里写明。
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { argv, exit, stderr, stdout } from "node:process";
import { pathToFileURL } from "node:url";

const USAGE =
  "用法：side-by-side.mjs --impl <png|url> --board <png> --out <png> [--size WxH] [--selector css] [--dpr 2] [--theme dark|light] [--title 文字]";

/** 解析参数；出错时抛 Error，信息直接给人看。 */
export function parseArgs(args) {
  const options = {
    dpr: "2",
    theme: "dark",
    size: undefined,
    selector: undefined,
    title: undefined,
  };
  const known = new Set(["impl", "board", "out", "size", "selector", "dpr", "theme", "title"]);
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index] ?? "";
    const value = args[index + 1];
    const name = flag.replace(/^--/, "");
    if (!flag.startsWith("--") || !known.has(name)) throw new Error(`未知参数 ${flag}。${USAGE}`);
    if (value === undefined || value.startsWith("--"))
      throw new Error(`${flag} 缺少取值。${USAGE}`);
    options[name] = value;
  }
  for (const required of ["impl", "board", "out"]) {
    if (options[required] === undefined) throw new Error(`缺少 --${required}。${USAGE}`);
  }
  if (!options.out.endsWith(".png")) throw new Error("--out 必须是 .png 文件");
  options.dpr = Number(options.dpr); // 命令行取值是字符串，统一转成数字
  if (!(options.dpr > 0)) throw new Error("--dpr 必须是正数");
  if (options.theme !== "dark" && options.theme !== "light")
    throw new Error("--theme 只能是 dark 或 light");
  options.implIsUrl = /^https?:\/\//.test(options.impl);
  if (options.size !== undefined) {
    const match = /^(\d+)x(\d+)$/.exec(options.size);
    if (!match) throw new Error("--size 写成 宽x高，如 1440x900");
    options.size = { width: Number(match[1]), height: Number(match[2]) };
  }
  if (options.selector !== undefined && !options.implIsUrl) {
    throw new Error("--selector 只在 --impl 是 URL 时有效");
  }
  if (options.implIsUrl && options.size === undefined) {
    if (options.selector === undefined) {
      throw new Error(
        "--impl 是 URL 时要给 --size（画板 canvas.json 的 w x h），组件级对照改给 --selector",
      );
    }
    options.size = { width: 1024, height: 768 };
  }
  return options;
}

function escapeHtml(text) {
  return text.replace(
    /[&<>"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char],
  );
}

/**
 * 对照页：两栏同宽，图片按栏宽等比缩放；尺寸标签在浏览器里按 naturalWidth 填，两边不一致时标红。
 * `board` 为 undefined 表示画板 PNG 缺失。
 */
export function comparisonHtml({ title, impl, board }) {
  const column = (label, image) =>
    image === undefined
      ? `<figure><figcaption><b>${label}</b> · <span class="warn">缺失（pending：画板 PNG 要在画布里截）</span></figcaption><div class="missing">无画板 PNG</div></figure>`
      : `<figure><figcaption><b>${label}</b> · ${escapeHtml(basename(image.name))} · <span class="size">…</span></figcaption><img src="${image.src}" alt="${label}"></figure>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:16px;background:#808080;font:13px/18px -apple-system,system-ui,sans-serif;color:#111}
h1{margin:0 0 12px;font-size:14px}
.row{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
figure{margin:0;background:#fff;padding:8px;border-radius:6px}
figcaption{margin-bottom:8px}
img{display:block;width:100%;height:auto;outline:1px solid #0003}
.missing{display:grid;place-items:center;height:160px;border:2px dashed #b00;color:#b00}
.warn{color:#b00}
</style></head><body><h1>${escapeHtml(title)}</h1><div class="row">${column("实现", impl)}${column("画板", board)}</div>
<script>
const images=[...document.images];
Promise.all(images.map((img)=>img.decode())).then(()=>{
  const sizes=images.map((img)=>img.naturalWidth+"×"+img.naturalHeight);
  const mismatch=images.length===2&&sizes[0]!==sizes[1];
  images.forEach((img,i)=>{const s=img.parentElement.querySelector(".size");s.textContent=sizes[i]+(mismatch?"（两边尺寸不同）":"");if(mismatch)s.className="size warn";});
  document.body.dataset.ready="1";
});
if(images.length===0)document.body.dataset.ready="1";
</script></body></html>`;
}

function dataUrl(path) {
  return `data:image/png;base64,${readFileSync(path).toString("base64")}`;
}

async function main() {
  let options;
  try {
    options = parseArgs(argv.slice(2));
  } catch (error) {
    stderr.write(`${error.message}\n`);
    exit(2);
  }
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  try {
    let implPath = options.impl;
    if (options.implIsUrl) {
      implPath = options.out.replace(/\.png$/, ".impl.png");
      const page = await browser.newPage({
        viewport: options.size,
        deviceScaleFactor: options.dpr,
        colorScheme: options.theme,
      });
      await page.goto(options.impl, { waitUntil: "networkidle" });
      const target = options.selector === undefined ? page : page.locator(options.selector).first();
      await target.screenshot({ path: implPath, animations: "disabled" });
      await page.close();
      stdout.write(`实现截图：${implPath}\n`);
    }
    if (!existsSync(implPath)) throw new Error(`找不到实现截图 ${implPath}`);
    const boardExists = existsSync(options.board);
    const html = comparisonHtml({
      title: options.title ?? `${basename(implPath)} ↔ ${basename(options.board)}`,
      impl: { name: implPath, src: dataUrl(implPath) },
      board: boardExists ? { name: options.board, src: dataUrl(options.board) } : undefined,
    });
    const page = await browser.newPage({ viewport: { width: 2000, height: 800 } });
    await page.setContent(html);
    await page.waitForSelector("body[data-ready]");
    await page.screenshot({ path: options.out, fullPage: true });
    stdout.write(`对照图：${options.out}${boardExists ? "" : "（画板 PNG 缺失，右栏为占位）"}\n`);
  } finally {
    await browser.close();
  }
}

if (import.meta.url === pathToFileURL(argv[1] ?? "").href) {
  main().catch((error) => {
    stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    exit(1);
  });
}
