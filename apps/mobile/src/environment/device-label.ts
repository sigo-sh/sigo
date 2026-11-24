import type { DeviceLabel } from "@herdbeat/access/contract";
import { DeviceType, deviceType, modelName } from "expo-device";
import { Platform } from "react-native";

/** 手机向电脑自报的名称与类型（如「iPhone 17 Pro」），只用于设备列表和「新设备已连接」里辨认。 */
export function mobileDeviceLabel(): DeviceLabel {
  const fallback = Platform.OS === "ios" ? "iPhone" : "Android 手机";
  return {
    name: (modelName ?? fallback).slice(0, 64),
    kind: deviceType === DeviceType.TABLET ? "tablet" : "phone",
  };
}
