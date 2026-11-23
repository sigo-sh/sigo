// 生成一次性 CDP 表达式；运行在局部 IIFE 内，不读账户、不改 App store 或持久化。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";

const requireMobile = createRequire(new URL("../../../apps/mobile/package.json", import.meta.url));
const umd = readFileSync(join(dirname(requireMobile.resolve("fflate")), "../umd/index.js"), "utf8");
const { fixtures } = JSON.parse(
  readFileSync(
    new URL(
      "../../../packages/shared-kernel/src/testing/fixtures/l2-incremental/wire-fixtures.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const compressed = fixtures.flatMap(({ frames }) =>
  frames.flatMap(({ frame }) => (frame.c ? [frame.c] : [])),
);
const expected = compressed.map((value) =>
  inflateRawSync(Buffer.from(value, "base64")).toString("utf8"),
);
const expression = `(()=>{let module={exports:{}};let exports=module.exports;${umd};const cases=${JSON.stringify(compressed)};const expected=${JSON.stringify(expected)};let verified=0;for(let i=0;i<cases.length;i++){const bytes=Uint8Array.from(atob(cases[i]),x=>x.charCodeAt(0));const text=module.exports.strFromU8(module.exports.inflateSync(bytes));if(text!==expected[i])throw Error("inflate mismatch "+i);verified++;}return JSON.stringify({hermes:typeof HermesInternal!=="undefined",decompressionStream:typeof DecompressionStream,verified});})()`;
const result = spawnSync(
  "pnpm",
  [
    "exec",
    "agent-device",
    "--session",
    process.argv[2] ?? "default",
    "cdp",
    "runtime",
    "eval",
    "--expr",
    expression,
    "--json",
  ],
  { encoding: "utf8" },
);
assert.equal(result.status, 0, result.stderr);
const value = JSON.parse(JSON.parse(result.stdout));
assert.equal(value.hermes, true);
assert.equal(value.verified, 39);
console.log(JSON.stringify(value));
