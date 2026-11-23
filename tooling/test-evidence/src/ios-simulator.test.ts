import { describe, expect, it } from "vitest";

import { readOnlyBootedIosSimulator } from "./ios-simulator";

describe("readOnlyBootedIosSimulator", () => {
  it("返回唯一 booted iOS simulator", () => {
    expect(
      readOnlyBootedIosSimulator(
        {
          devices: {
            "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [
              { name: "iPhone 17 Pro", udid: "IOS-UDID", state: "Booted" },
              { name: "iPhone 17", udid: "IOS-WITHOUT-APP", state: "Booted" },
            ],
            "com.apple.CoreSimulator.SimRuntime.tvOS-26-4": [
              { name: "Apple TV", udid: "TV-UDID", state: "Booted" },
            ],
          },
        },
        ["IOS-UDID"],
      ),
    ).toEqual({ name: "iPhone 17 Pro", udid: "IOS-UDID" });
  });

  it.each([
    { devices: {}, message: "没有 booted iOS simulator" },
    {
      devices: {
        "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [
          { name: "iPhone 17 Pro", udid: "IOS-1", state: "Booted" },
          { name: "iPhone Air", udid: "IOS-2", state: "Booted" },
        ],
      },
      message: "存在多个已安装 Sigla 的 booted iOS simulator",
    },
  ])("无法唯一确定设备时响亮失败", ({ devices, message }) => {
    const installedUdids = Object.values(devices)
      .flat()
      .map((device) => device.udid);
    expect(() => readOnlyBootedIosSimulator({ devices }, installedUdids)).toThrow(message);
  });

  it("booted 设备都未安装 Sigla 时响亮失败", () => {
    expect(() =>
      readOnlyBootedIosSimulator(
        {
          devices: {
            "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [
              { name: "iPhone 17", udid: "IOS-UDID", state: "Booted" },
            ],
          },
        },
        [],
      ),
    ).toThrow("没有安装 Sigla 的 booted iOS simulator");
  });
});
