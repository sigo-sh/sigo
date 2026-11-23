import { PERP_META_URL, SPOT_META_URL } from "./config.mjs";

const FETCH_TIMEOUT_MS = 10_000;

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function unwrap(body) {
  if (body && typeof body === "object" && "data" in body) return body.data;
  return body;
}

function isActiveContract(c) {
  return c?.enableDisplay === true && c?.enableTrade === true;
}

function isActiveSymbol(s) {
  return s?.enableDisplay === true && s?.enableTrade === true;
}

async function fetchPerpPairs() {
  const body = await fetchJson(PERP_META_URL);
  const data = unwrap(body);
  const list = data?.contractList;
  if (!Array.isArray(list)) {
    throw new Error("Perp metadata: contractList missing or not an array");
  }
  return list
    .filter(isActiveContract)
    .map((c) => c.contractName)
    .filter(Boolean)
    .sort();
}

async function fetchSpotPairs() {
  const body = await fetchJson(SPOT_META_URL);
  const data = unwrap(body);
  const list = data?.symbolList;
  if (!Array.isArray(list)) {
    throw new Error("Spot metadata: symbolList missing or not an array");
  }
  return list
    .filter(isActiveSymbol)
    .map((s) => s.symbolName)
    .filter(Boolean)
    .sort();
}

export async function fetchAllPairs() {
  const [perpetuals, spot] = await Promise.all([fetchPerpPairs(), fetchSpotPairs()]);
  return { perpetuals, spot };
}
