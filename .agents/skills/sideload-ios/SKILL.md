---
name: sideload-ios
description: 侧载（sideload）iOS 安装包（.ipa）到 USB 连接的 iPhone/iPad 真机——xcrun devicectl 装机。当用户要把构建产物/安装包装到真机、在物理 iPhone 上测试、或 eas build --local / Xcode 出 .ipa 后要装机时用。覆盖设备发现、安装、及锁屏 / 不受信任开发者两大坑。
---

把 `.ipa` **侧载**到 USB 连接的真机——`xcrun devicectl` 三步：定位包 → 找设备 → 装。区别于 `verify-mobile`（iOS simulator + Maestro）：本 skill 是**物理设备**装机。

**前提**：iPhone 已 USB 连接并「信任此电脑」；其 UDID 已注册进 ad-hoc provisioning profile（EAS `device:create` 注册过），否则装上也起不来。

## 步骤

### 1. 定位 .ipa
参数给了路径就用它；否则取项目最新产物：`ls -t apps/mobile/build-*.ipa | head -1`（`eas build --local` 的输出命名）。
**完成判据**：拿到一个**存在**的绝对 `.ipa` 路径（`ls -lh` 确认）。

### 2. 找设备 identifier
```bash
xcrun devicectl list devices
```
取 State 为 `available` / `connected` 的 iPhone 那行的 **Identifier**（形如 `2FBE08F6-…`）。
**完成判据**：恰好一个可用设备的 identifier 在手。
- **0 个** → 没连 / 没信任电脑：让用户 USB 连上、解锁、弹窗点「信任此电脑」+ 输密码，再重跑本步。
- **多个** → 列出来问用户装哪台，别擅自选。

### 3. 安装
```bash
xcrun devicectl device install app --device <identifier> <ipa 绝对路径>
```
**完成判据**：输出 `App installed` + `bundleID: …`。装完告诉用户在手机主屏找该 App 图标打开。

## 失败处置

| 症状 | 真因 | 处置 |
|---|---|---|
| `kAMDMobileImageMounterDeviceLocked` / error 12040 | iPhone 锁屏 | 让用户解锁并**保持亮屏**，重跑步骤 3（别让它息屏） |
| 设备不在 `list devices` 里 | 没连 / 没信任电脑 | USB 连、解锁、点「信任此电脑」、输密码 |
| 真机首次打开弹「不受信任的开发者」| 个人开发者证书未信任 | iPhone 设置 → 通用 → VPN与设备管理 → 点开发者（Apple Team）→ 信任 |
| install 报 provisioning / UDID 相关错 | 该机 UDID 没在 profile 里 | 回构建期 `eas device:create` 注册该机 UDID 后重新出包 |
