import { readFileSync } from "node:fs";

// 官方 Web 站点的静态托管配置（apps/web/wrangler.jsonc）：测试夹具用 Miniflare 托管 apps/web/dist 时直接读它，
// 不再手抄一份；站点改了回退规则，夹具跟着变。

/** 去掉 JSONC 的注释和结尾逗号（跳过字符串里的内容），得到标准 JSON。 */
export function stripJsonc(source: string): string {
  let output = "";
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === '"') {
      const start = index;
      for (index++; index < source.length && source[index] !== '"'; index++)
        if (source[index] === "\\") index++;
      output += source.slice(start, index + 1);
    } else if (char === "/" && source[index + 1] === "/") {
      while (index < source.length && source[index] !== "\n") index++;
      output += "\n";
    } else if (char === "/" && source[index + 1] === "*") {
      index = source.indexOf("*/", index + 2);
      if (index < 0) throw new Error("JSONC 块注释没有结束。");
      index++;
    } else output += char;
  }
  return output.replace(/,(\s*[}\]])/g, "$1");
}

/** wrangler.jsonc 里 `assets.not_found_handling` 的值，原样交给 Miniflare 的 `assetConfig`。 */
export function webAssetConfig(): {
  not_found_handling: "single-page-application" | "404-page" | "none";
} {
  const path = new URL("../../apps/web/wrangler.jsonc", import.meta.url);
  const config: unknown = JSON.parse(stripJsonc(readFileSync(path, "utf8")));
  const assets =
    typeof config === "object" && config !== null && "assets" in config ? config.assets : undefined;
  const handling =
    typeof assets === "object" && assets !== null && "not_found_handling" in assets
      ? assets.not_found_handling
      : undefined;
  if (handling !== "single-page-application" && handling !== "404-page" && handling !== "none")
    throw new Error(
      `apps/web/wrangler.jsonc 的 assets.not_found_handling 不合法：${String(handling)}`,
    );
  return { not_found_handling: handling };
}
