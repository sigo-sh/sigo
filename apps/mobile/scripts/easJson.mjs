/**
 * 读 `eas.json`（JSONC：带 `//` 注释）并解析 profile 的 extends 链。
 * `ship:build` 与 `asc` 两个出包脚本共用：网络 ↔ profile 映射、ascAppId、ASC API Key 只认这里。
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** HL 网络 → build / submit profile（两者同名，ship-testflight 步骤 0）。 */
export const NETWORK_PROFILE = Object.freeze({
  mainnet: "production",
  testnet: "production-testnet",
});

/**
 * 去掉 JSONC 的 `//` 行注释与 `/* *\/` 块注释，字符串内的 `//`（如 URL）原样保留。
 * @param {string} text
 */
export function stripJsonComments(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") out += text[++i] ?? "";
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2);
      if (i === -1) break;
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}

/** @returns {any} */
export function readEasJson(path = join(MOBILE_ROOT, "eas.json")) {
  return JSON.parse(stripJsonComments(readFileSync(path, "utf8")));
}

/**
 * 沿 extends 链合并 submit profile 的 ios 段（子覆盖父）。
 * @param {any} easJson
 * @param {string} profile
 * @returns {Record<string, string>}
 */
export function resolveSubmitIos(easJson, profile) {
  const chain = [];
  for (let name = profile; name; name = easJson.submit?.[name]?.extends) {
    const entry = easJson.submit?.[name];
    if (!entry) throw new Error(`eas.json 没有 submit.${name}`);
    if (chain.includes(entry)) throw new Error(`eas.json submit.${name} 的 extends 成环`);
    chain.unshift(entry);
  }
  return Object.assign({}, ...chain.map((entry) => entry.ios ?? {}));
}

/**
 * ascAppId 必须是 ASC 的纯数字 Apple ID；占位（如 `PENDING-…`）在出包前就拦，别等 submit 被拒。
 * @param {Record<string, string>} ios
 * @returns {string[]} problems
 */
export function checkAscAppId(ios) {
  const id = ios.ascAppId;
  if (typeof id === "string" && /^\d+$/.test(id)) return [];
  return [
    `submit 的 ascAppId 是 ${JSON.stringify(id)}，不是 ASC 的纯数字 Apple ID。` +
      "跑 `pnpm asc apps` 找该 bundle 的记录回填 eas.json。",
  ];
}

/**
 * 沿 extends 链合并 build profile 的 `env`（子覆盖父），即出包时生效的 profile 环境变量。
 * @param {any} easJson
 * @param {string} profile
 * @returns {Record<string, string>}
 */
export function resolveBuildEnv(easJson, profile) {
  const chain = [];
  for (let name = profile; name; name = easJson.build?.[name]?.extends) {
    if (chain.includes(name)) throw new Error(`eas.json build profile extends 成环：${name}`);
    chain.push(name);
  }
  return Object.assign({}, ...chain.reverse().map((name) => easJson.build?.[name]?.env ?? {}));
}
