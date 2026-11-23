/**
 * 手机 × 扫码电脑的收藏互通（SIGLA-1709，ADR-0205）：手机走钱包证明登录，电脑走扫码配对兑换的会话，
 * 两条会话读写同一用户的同一份收藏。打整个 app + 真 D1。
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  call,
  pairComputer,
  phoneLogin,
  redeem,
  resetUsers,
  type Redeemed,
} from "./testing/pairingTestKit";

interface FavoriteItem {
  marketType: string;
  marketKey: string;
  selected: boolean;
  version: number;
}

function operation(marketKey: string, selected: boolean, baseVersion = 0, marketType = "perps") {
  return { id: crypto.randomUUID(), marketType, marketKey, selected, baseVersion };
}

async function sync(token: string, operations: ReturnType<typeof operation>[]) {
  const response = await call(
    "/me/favorites/sync",
    "POST",
    { network: "testnet", operations },
    token,
  );
  expect(response.status).toBe(200);
  return response.json<{ results: { status: string; item: FavoriteItem }[] }>();
}

async function list(token: string, network = "testnet") {
  const response = await call(`/me/favorites?network=${network}`, "GET", undefined, token);
  expect(response.status).toBe(200);
  return (await response.json<{ items: FavoriteItem[] }>()).items;
}

/** 同一钱包：手机会话 + 扫码电脑会话。 */
async function phoneAndComputer() {
  const phone = await phoneLogin();
  const { pairing } = await pairComputer(phone);
  const redeemed = await redeem(pairing);
  expect(redeemed.status).toBe(200);
  const web = await redeemed.json<Redeemed>();
  return { phone, web };
}

beforeEach(resetUsers);

describe("手机与扫码电脑共用用户收藏", () => {
  it("手机收藏后电脑可见；电脑取消后手机读到取消", async () => {
    const { phone, web } = await phoneAndComputer();
    await sync(phone.token, [operation("BTC", true)]);

    expect(await list(web.accessToken)).toEqual([
      { marketType: "perps", marketKey: "BTC", selected: true, version: 1 },
    ]);

    await sync(web.accessToken, [operation("BTC", false, 1)]);
    expect(await list(phone.token)).toEqual([
      { marketType: "perps", marketKey: "BTC", selected: false, version: 2 },
    ]);
  });

  it("离线并发：不同市场两端都保留；同项设备未见过的云端更新以云端为准；重试幂等", async () => {
    const { phone, web } = await phoneAndComputer();
    await sync(phone.token, [operation("ETH", true)]);
    // 电脑在线时取消又重新收藏 ETH（云端版本前进到 3）；手机基于版本 1 离线取消 ETH、离线收藏 SOL。
    await sync(web.accessToken, [operation("ETH", false, 1)]);
    await sync(web.accessToken, [operation("ETH", true, 2)]);
    await sync(web.accessToken, [operation("HYPE", true)]);

    const offlineCancel = operation("ETH", false, 1);
    const offlineAdd = operation("SOL", true);
    const replay = await sync(phone.token, [offlineCancel, offlineAdd]);
    expect(replay.results).toMatchObject([
      { status: "conflict", item: { marketKey: "ETH", selected: true, version: 3 } },
      { status: "applied", item: { marketKey: "SOL", selected: true, version: 1 } },
    ]);
    // 断网重试同一批操作：结果不变，版本不再前进。
    expect((await sync(phone.token, [offlineCancel, offlineAdd])).results).toEqual(replay.results);

    const expected = [
      { marketType: "perps", marketKey: "ETH", selected: true, version: 3 },
      { marketType: "perps", marketKey: "HYPE", selected: true, version: 1 },
      { marketType: "perps", marketKey: "SOL", selected: true, version: 1 },
    ];
    expect(await list(phone.token)).toEqual(expected);
    expect(await list(web.accessToken)).toEqual(expected);
  });

  it("收藏交易员（地址）跨设备同步：手机 Watch 后电脑读到，电脑取消后手机读到", async () => {
    const { phone, web } = await phoneAndComputer();
    const address = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";
    await sync(phone.token, [operation(address, true, 0, "trader")]);
    expect(await list(web.accessToken)).toEqual([
      { marketType: "trader", marketKey: address, selected: true, version: 1 },
    ]);

    await sync(web.accessToken, [operation(address, false, 1, "trader")]);
    expect(await list(phone.token)).toEqual([
      { marketType: "trader", marketKey: address, selected: false, version: 2 },
    ]);
  });

  it("电脑退出本机后不能再读写，云端收藏留给手机；市场网络与其他用户互相隔离", async () => {
    const { phone, web } = await phoneAndComputer();
    await sync(web.accessToken, [operation("BTC", true)]);

    expect((await call("/auth/session", "DELETE", undefined, web.accessToken)).status).toBe(204);
    expect(
      (await call("/me/favorites?network=testnet", "GET", undefined, web.accessToken)).status,
    ).toBe(401);
    expect(await list(phone.token)).toMatchObject([{ marketKey: "BTC", selected: true }]);

    expect(await list(phone.token, "mainnet")).toEqual([]);
    const stranger = await phoneLogin();
    expect(await list(stranger.token)).toEqual([]);
  });
});
