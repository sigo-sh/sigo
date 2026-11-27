import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { Plugin } from "vite";

const INLINE_SCRIPT = /<script(?<attrs>(?:\s[^>]*)?)>(?<body>[\s\S]*?)<\/script\s*>/gi;

/**
 * 改写后的壳必须满足 CSP：每个 `<script>` 开标签都带 `src`、标签之间没有内容，任何标签都没有 `on*=` 内联事件属性。
 * 只看开标签本身（`<script\b[^>]*>`）：属性值里带 `>`、大写标签、单引号属性这类改写正则没认出来的写法，
 * 在这里一律因为找不到 `src` 或带了内容而失败，构建停下，不会带着内联脚本发布。
 */
export function assertShellScriptsExternal(html: string): void {
  for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
    if (!/\ssrc\s*=/i.test(tag)) throw new Error(`SPA 壳里还有内联脚本：${tag.slice(0, 120)}`);
  }
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    if (match[1]?.trim()) throw new Error(`SPA 壳的外链脚本带了内容：${match[0].slice(0, 120)}`);
  }
  const handler = /<[a-z][^>]*\son[a-z]+\s*=/i.exec(html);
  if (handler) throw new Error(`SPA 壳里有内联事件属性：${handler[0].slice(0, 120)}`);
}

/**
 * 把 SPA 壳 `index.html` 里 Start 写的内联脚本（路由脱水数据、流边界清理）挪成同源外链文件。
 *
 * 静态站（`public/_headers`）和桌面工作台的 CSP 都是 `script-src 'self'`，不放行内联脚本；
 * 预渲染发生在构建期，没有运行时可签 nonce，所以在 Start 预渲染之后改写产物。
 * 脚本靠 `document.currentScript` 定位自己，外链的经典脚本同样可用。
 *
 * 内联脚本在解析时同步执行，一定早于入口模块；外链后要等下载，`async` 的入口模块可能在排在它后面的
 * 壳脚本（流边界清理会移除自己）执行前就开始水合，水合时多出一个节点。所以同时去掉入口模块的 `async`：
 * 不带 `async` 的模块按 defer 在文档解析完后执行，晚于全部同步脚本，恢复内联时的顺序。
 */
export function externalizeShellScripts(): Plugin {
  return {
    name: "sigo:externalize-shell-scripts",
    apply: "build",
    // Start 在 `enforce: "post"` 插件的 buildApp post 阶段预渲染 index.html；本插件同样 post 且排在它之后。
    enforce: "post",
    buildApp: {
      order: "post",
      async handler(builder) {
        const client = builder.environments["client"];
        if (!client) throw new Error("缺少 client 构建环境。");
        const outDir = resolve(client.config.root, client.config.build.outDir);
        const shellPath = join(outDir, "index.html");
        const html = await readFile(shellPath, "utf8");
        const files = new Map<string, string>();
        const rewritten = html.replaceAll(INLINE_SCRIPT, (tag, attrs = "", body = "") => {
          if (/\ssrc\s*=/i.test(attrs) || !body.trim()) return tag;
          const name = `assets/shell-${createHash("sha256").update(body).digest("hex").slice(0, 10)}.js`;
          files.set(name, body);
          return `<script${attrs} src="/${name}"></script>`;
        });
        const ordered = rewritten.replaceAll(
          /<script(?=[^>]*\stype=["']?module\b)([^>]*?)\sasync(?:=(?:""|''))?([^>]*)>/gi,
          "<script$1$2>",
        );
        assertShellScriptsExternal(ordered);
        await Promise.all(
          [...files].map(([name, body]) => writeFile(join(outDir, name), body, "utf8")),
        );
        await writeFile(shellPath, ordered, "utf8");
      },
    },
  };
}
