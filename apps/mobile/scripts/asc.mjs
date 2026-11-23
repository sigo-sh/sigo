#!/usr/bin/env node
/* eslint-disable no-console -- Node 只读查询脚本，console 即输出手段 */
/**
 * App Store Connect 只读查询（ship-testflight 用）。鉴权复用 eas.json `submit.production.ios`
 * 的 ASC API Key（`.p8` 在 credentials/，已 gitignore），不需要 Apple ID。
 *
 *   pnpm asc apps                      # 列账号下全部 App：Apple ID（= ascAppId）· 名字 · bundle id
 *   pnpm asc builds --network testnet  # 该网 App 最近 10 个 build：号 · 处理状态 · 上传时间
 *   pnpm asc builds --app 6835120216   # 同上，直接给 ascAppId
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { MOBILE_ROOT, NETWORK_PROFILE, readEasJson, resolveSubmitIos } from "./easJson.mjs";

const API = "https://api.appstoreconnect.apple.com/v1";

/** @param {Record<string, string>} ios submit profile 的 ios 段 */
function bearer(ios) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "ES256", kid: ios.ascApiKeyId, typ: "JWT" });
  const body = b64({
    iss: ios.ascApiKeyIssuerId,
    iat: now,
    exp: now + 600,
    aud: "appstoreconnect-v1",
  });
  const signer = createSign("sha256");
  signer.update(`${head}.${body}`);
  const key = readFileSync(resolve(MOBILE_ROOT, ios.ascApiKeyPath));
  const sig = signer.sign({ key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `Bearer ${head}.${body}.${sig}`;
}

async function get(ios, path) {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: bearer(ios) } });
  const json = await res.json();
  if (!res.ok) throw new Error(`ASC ${res.status}: ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

async function main(argv) {
  const [command, ...rest] = argv;
  const flag = (name) => {
    const i = rest.indexOf(`--${name}`);
    return i === -1 ? undefined : rest[i + 1];
  };
  const easJson = readEasJson();
  const keyIos = resolveSubmitIos(easJson, NETWORK_PROFILE.mainnet);

  if (command === "apps") {
    const apps = await get(keyIos, "/apps?fields[apps]=name,bundleId&limit=200");
    for (const app of apps)
      console.log(`${app.id}\t${app.attributes.bundleId}\t${app.attributes.name}`);
    return;
  }

  if (command === "builds") {
    const network = flag("network");
    let appId = flag("app");
    if (!appId && network) {
      const profile = NETWORK_PROFILE[network];
      if (!profile) throw new Error(`未知 --network "${network}"，允许 mainnet | testnet`);
      appId = resolveSubmitIos(easJson, profile).ascAppId;
    }
    if (!appId) throw new Error("builds 需要 --network <mainnet|testnet> 或 --app <ascAppId>");
    const builds = await get(
      keyIos,
      `/builds?filter[app]=${appId}&sort=-uploadedDate&limit=10&fields[builds]=version,processingState,uploadedDate`,
    );
    if (builds.length === 0)
      console.log(`App ${appId} 下还没有 build（上传后 Apple 处理期间也可能暂不显示）`);
    for (const build of builds) {
      const { version, processingState, uploadedDate } = build.attributes;
      console.log(`build ${version}\t${processingState}\t${uploadedDate}`);
    }
    return;
  }

  throw new Error(
    "用法：pnpm asc apps | pnpm asc builds --network <mainnet|testnet> | --app <ascAppId>",
  );
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`✖ ${error.message}`);
  process.exit(1);
});
/* eslint-enable no-console -- 配对文件头 disable */
