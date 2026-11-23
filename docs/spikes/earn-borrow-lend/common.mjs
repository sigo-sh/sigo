import fs from "node:fs";
import { createRequire } from "node:module";

const req = createRequire(new URL("../../../", import.meta.url).pathname + "apps/web/package.json");
const hl = await import(req.resolve("@nktkas/hyperliquid"));
const { privateKeyToAccount } = await import(req.resolve("viem/accounts"));
const { keccak256, concatHex, stringToHex } = await import(req.resolve("viem"));
const t = fs.readFileSync(
  new URL("../../../", import.meta.url).pathname + "apps/web/.env.local",
  "utf8",
);
const pk = t.match(/^DEV_WALLET_PK=(.*)$/m)[1].trim();
export const master = privateKeyToAccount(pk);
export const agent = privateKeyToAccount(
  keccak256(concatHex([pk, stringToHex("sigla-dev-agent")])),
);
const transport = new hl.HttpTransport({ isTestnet: true });
export const info = new hl.InfoClient({ transport });
export const exMaster = new hl.ExchangeClient({ transport, wallet: master });
export const exAgent = new hl.ExchangeClient({ transport, wallet: agent });
export const post = (body) =>
  fetch("https://api.hyperliquid-testnet.xyz/info", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => r.json());
export const state = () => post({ type: "borrowLendUserState", user: master.address });
export const reserves = () => post({ type: "allBorrowLendReserveStates" });
export const spot = async () =>
  (await post({ type: "spotClearinghouseState", user: master.address })).balances
    .filter((b) => +b.total > 0)
    .map((b) => [b.coin, b.total, b.hold]);
export async function act(label, client, params, opts = {}) {
  try {
    const r = await client.borrowLend(
      params,
      opts.expires === false ? undefined : { expiresAfter: Date.now() + 15000 },
    );
    console.log(`[${label}] OK`, JSON.stringify(params), JSON.stringify(r));
    return true;
  } catch (e) {
    console.log(
      `[${label}] ERR`,
      JSON.stringify(params),
      e?.constructor?.name,
      String(e?.message ?? e).slice(0, 300),
    );
    return false;
  }
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
