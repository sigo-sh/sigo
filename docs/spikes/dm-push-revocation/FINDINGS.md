# 私信推送：跨设备撤销已显示通知与 iOS 角标校准

> 2026-11-09 · SIGLA-2142（spike）· 父票 SIGLA-2120 · 架构判官 ADR-0252 · 推送实现票 SIGLA-2143
>
> 问题：任一设备读过私信后，怎样撤销其他 iOS / Android 设备上**已显示**的通知，并校准 iOS 角标。
> 判官：Apple UserNotifications / APNs、Android NotificationManager / FCM、Expo Notifications 官方文档；能用 iOS 模拟器 `simctl push` 验证的都实测（证据在 `evidence/`，探针在 `ios-probe/`）。
> 本文只给结论与最小可行路径；产品代码改动全部留给 SIGLA-2143。

## 0. 结论速览

1. **推送服务端没有「删除已送达通知」的 API。** APNs / FCM / Expo Push Service 都只能发新消息；撤销已显示的通知只能由客户端调用系统 API：iOS `UNUserNotificationCenter.removeDeliveredNotifications(withIdentifiers:)`，Android `NotificationManager.cancel(tag, id)`（Expo 封装为 `dismissNotificationAsync` / `dismissAllNotificationsAsync`）。
2. **iOS 上唯一能远程触发「客户端撤销」的受支持机制是静默 / 后台推送**（`aps.content-available = 1`、`apns-push-type: background`、`apns-priority: 5`）。App 被唤醒后 30 秒内枚举已送达通知并按会话撤销。**Apple 明确不保证送达**：系统会限流（建议不超过 2–3 条/小时）、低电量/后台限制下延迟或丢弃、用户强杀 App 后丢弃。所以跨设备撤销只能是**尽力而为 + 最终一致**，不能承诺秒级。
3. **Notification Service Extension（NSE）不能用来撤销。** NSE 只对「带 alert 且 `mutable-content: 1`」的可见推送运行，职责是改内容；它不能阻止本条显示，也不能把「撤销其他通知」做成一条不可见的远程指令。为了撤销而加 NSE = 多一个原生 target + EAS 凭据 + 构建复杂度，却仍要发一条可见推送，产品上不可接受。
4. **collapse id 不是撤销，是「每会话只留一条」。** iOS `apns-collapse-id`（Expo `collapseId`）会替换同会话已显示通知；Android 用 `tag`（Expo `tag`）替换已显示通知，`collapseId` 只在离线传输中合并。`thread-id` 只做视觉分组，**不会替换**（已实测：同一 `thread-id` 连发两条，Notification Center 里是两条）。用 collapse/tag 把每会话压成一条，能显著缩小需要撤销的面，也让新消息自然覆盖旧预览。
5. **角标：`aps.badge` 是绝对值，iOS 系统直接应用。** 实测发现 **badge-only push**（只有 `aps.badge`、没有 alert/sound）在 App 未运行时也能把角标改成 9 / 清成 0，且**不出现任何通知**。这比静默推送更可靠，是「读过之后校准其他设备角标」的首选通道。静默推送的 `aps` 按 Apple 文档不能带 `badge`；需要角标就在自定义 `data` 里带 `unreadTotal`，App 醒来后 `setBadgeCountAsync`。
6. **推荐方案（SIGLA-2143）**：
   - 每条私信推送：`collapseId = conversationId`（iOS 替换）、`tag = conversationId`（Android 替换）、`threadId = conversationId`（iOS 分组，可选）、`badge = 该设备未读总数`（iOS）、`data.conversationId`。
   - 新消息延迟约 10 秒再决定是否发：期间任一设备已读（收件箱 `unread = 0` / `readSeq >= lastSeq`）就取消，不发。这解决「桌面已读、手机还响」。
   - 已读之后：对每台**其他**设备发 1 条 badge-only（iOS，校准角标）+ 1 条静默 data-only（iOS/Android，触发撤销该会话通知 + `setBadgeCountAsync`）。两条都做设备级去重/合并，避免刷爆静默推送配额。
   - App 前台 / 打开时再对账一次（枚举已送达通知、按 `conversationId` 撤销、按收件箱未读设角标）。静默推送丢了也不会长期错。
   - 桌面端不需要服务端推送：Electron `Notification` 用 `id`/`groupId = conversationId`，已读后 `Notification.remove(conversationId)`（macOS）/ `notification.close()`（Windows/Linux），角标 `app.setBadgeCount`（macOS/Linux）。
7. **代价**：mobile 加 `expo-task-manager` 依赖、`expo-notifications` 的 `enableBackgroundRemoteNotifications` 配置、`dm` Android channel、原生重编；server 加 `dm` / `dm_request` / `dm_read` 三类 intent、延迟合并、设备级角标聚合、静默推送通道；桌面加 DM 通知与撤销。粗估 2–3 周 + 真机 QA（静默推送与 Expo badge-only 必须在真机验证，模拟器验证不了）。

## 1. 现状盘点（这次要接的地方）

### 1.1 server 通知队列

| 位置 | 现状 | 对 DM 的影响 |
|---|---|---|
| `apps/server/src/routes/notifications/contracts.ts` | `PUSH_KINDS = ["fills","bot","sign","strategy"]`；订阅按 `kind` 开通 | 加 `dm` / `dm_request`；`dm` 默认开意味着 App 要自动开通订阅，不能只做一个默认开着的开关 |
| `apps/server/migrations/0005_push_kinds.sql` | `push_kinds` 参照表已有 `social` 占位 | 按 ADR-0252 §24 另起迁移插 `dm` / `dm_request`；`social` 占位是否保留由 2143 决定 |
| `apps/server/src/routes/notifications/delivery.ts` | 每个 intent 按 `user_id + kind` 找订阅，逐设备占 `push_delivery_tickets` 再调 Expo；`expoMessage` 把 `collapseId`/`tag` 设成 `intentId`；TTL 来自 `expiresAt`；回执 15 分钟后查 | DM 要改成 `collapseId`/`tag = conversationId`；静默推送不应走「可见通知 + 回执」这条重路径 |
| `apps/server/src/routes/notifications/expoPush.ts` | `sendExpoPush` 固定 `priority: "high"`、`sound: null` | **DM 默认会被发成静音**：`sound` 被硬编码覆盖；要按消息放行 `sound`（或明确 DM 也静音） |
| `apps/server/src/routes/notifications/notificationText.ts` | 按设备 locale 渲染标题/正文；18 个 locale | 加 DM 模板（`New message from {name}` / 隐藏预览的 `You have a new message`），18 份翻译 |
| `apps/server/src/routes/social/SocialInbox.ts` | `applyConversationUpdate` 是收件箱投影入口；DO 没有 alarm | 推送决策放这里最自然；延迟/取消要么给 DO 加 alarm + pending 表，要么走 Queue `delaySeconds` + 消费时回查收件箱 |
| `contexts/social/src/application/inbox/inboxState.ts` | `inboxEntryUnreadCount` 已把 requests/spam 排除出角标 | 角标总数直接复用这个口径（primary 才计） |

### 1.2 mobile

| 位置 | 现状 | 对 DM 的影响 |
|---|---|---|
| `apps/mobile/src/platform/notifications/nativeNotifications.ts` | `nativePushEnabled()` 只看 `EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS/ANDROID`；`getNotificationToken` 只建 `fills-silent` channel；请求权限时 `allowBadge: false` | DM 需要自己的开关或把 flag 改名；需要 `dm` channel（否则 Android 默认落到 `fills-silent`，静音）；角标权限要显式申请 |
| `apps/mobile/app.json` | `expo-notifications` 插件只配 `defaultChannel: "fills-silent"`；没有 `enableBackgroundRemoteNotifications`；没有 `expo-task-manager` | 后台静默推送需要 `enableBackgroundRemoteNotifications: true`（写 `UIBackgroundModes: remote-notification`）+ 加 `expo-task-manager` |
| `apps/mobile/src/platform/notifications/NotificationRuntime.tsx` | 只接前台 `addNotificationReceivedListener` 和点击 response；没有后台 task | 后台撤销/角标逻辑要新增 `TaskManager.defineTask` + `registerTaskAsync`，并在 `index.js` 最早期 import |
| `apps/mobile/index.js` | 只 import `./src/bootstrap` 和 `expo-router/entry` | 后台 task 模块必须在这里尽早 import（`expo-task-manager` 在后台加载 JS bundle 时执行 side effect） |
| `apps/mobile/src/platform/notifications/installation.ts` | `PushKind = "fills" \| "bot" \| "sign"`；订阅按账户 × 种类 | 加 `dm` / `dm_request`；`dm` 默认开需要自动开通 |
| `apps/mobile/src/platform/notifications/notificationPayload.ts` | 每种推送一个白名单投影（fills/bot/sign） | 加 `readDmNotice`（只取 `conversationId` / `u` / `intentId`） |

### 1.3 desktop

`apps/desktop/src/main/notificationsIpc.ts` 现在只处理成交/强平：`new Notification({ title, body, silent: true })`，没有 `id` / `groupId`，也没有按会话撤销。Electron 文档提供 `Notification` 的 `id`、`groupId`、`Notification.remove(id)`、`Notification.removeGroup(groupId)`、`notification.close()` 和 `app.setBadgeCount()`，所以桌面端可以完全本地做「已读 → 撤销 + 角标」，不需要服务端推送。

## 2. iOS

### 2.1 可用手段对比

| 手段 | 能撤销已显示通知？ | 能校准角标？ | 限制 | 结论 |
|---|---|---|---|---|
| `apns-collapse-id`（Expo `collapseId`） | 只能**替换**同 collapse id 的通知，不能删除 | 新推送带 `aps.badge` 时可以 | 必须再发一条推送；不能「空通知」 | 用，但只用于每会话压一条，不用于撤销 |
| `aps.thread-id`（Expo `threadId`） | 否 | 否 | 只做视觉分组；实测两条同 thread 都在 | 可选，用于分组；不要当撤销 |
| 静默/后台推送（`content-available: 1`） | **能**（App 醒来调 `removeDeliveredNotifications`） | 不能直接带 `aps.badge`（Apple 要求 background push 不含 alert/badge/sound）；App 醒来后可 `setBadgeCount` | 不保证送达、2–3 条/小时建议、强杀后丢弃、30 秒执行窗口 | **撤销的唯一远程触发手段**，按尽力而为设计 |
| badge-only push（只有 `aps.badge`） | 否（不唤醒 App） | **能**，系统直接改角标；实测 App 未运行时也生效，且不出现通知 | 需要用户允许 badge；只改角标，不能撤销通知 | **角标校准首选** |
| Notification Service Extension | 否 | 可以改 `bestAttemptContent.badge`，但只对可见 alert 生效 | 只处理 `mutable-content: 1` + alert；不能阻止本条显示；多一个原生 target | **不用** |
| App 前台 / 打开时对账 | 能（`getDeliveredNotifications` + remove） | 能（`setBadgeCount`） | 只在 App 运行时 | 兜底，必须有 |
| 直接 APNs（绕过 Expo） | 同静默推送 | 同 badge-only | 需要 APNs Key、HTTP/2 客户端、token 管理；Expo 已暴露 `contentAvailable` / `collapseId` / `badge` | 不需要；除非 Expo 的 badge-only 行为在真机上不符合预期 |

### 2.2 官方文档依据

- `aps.badge`：Number，"The number to display in a badge on your app's icon. Specify `0` to remove the current badge, if any." — <https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification>
- 静默推送：`aps` 只含 `content-available`，`apns-push-type: background`，`apns-priority: 5`；"The system treats background notifications as low priority... doesn't guarantee their delivery... may throttle... don't try to send more than two or three per hour." — <https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app>
- `apns-collapse-id`：Optional，"An identifier you use to merge multiple notifications into a single notification for the user... must not exceed 64 bytes." — <https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns>
- 撤销 API："Removes your app's notifications from Notification Center that match the specified identifiers." — <https://developer.apple.com/documentation/usernotifications/unusernotificationcenter/removedeliverednotifications(withidentifiers:)>
- 角标 API："Updates the badge count for your app's icon." — <https://developer.apple.com/documentation/usernotifications/unusernotificationcenter/setbadgecount(_:withcompletionhandler:)>
- NSE：只在 `mutable-content: 1` + `alert` 时运行，约 30 秒改内容 — <https://developer.apple.com/documentation/usernotifications/modifying-content-in-newly-delivered-notifications>
- Expo 字段语义：`collapseId` 在 iOS "both coalesces messages in transit and replaces already-displayed notifications"；`threadId` "no notification is replaced or removed"；`badge` iOS-only；`contentAvailable` iOS-only — <https://docs.expo.dev/push-notifications/sending-notifications/>
- Expo 后台通知：必须加 `expo-task-manager`、配置 `UIBackgroundModes: remote-notification`、payload 只含 `data`（无 title/body）并设 `contentAvailable: true` — <https://docs.expo.dev/versions/latest/sdk/notifications/#run-javascript-in-response-to-incoming-notifications>
- Expo 角标权限：`setBadgeCountAsync` 在 iOS 需要 `allowBadge`；`getPermissionsAsync().ios.allowsBadge` 可能为 false 而顶层 `status` 仍是 `granted` — <https://docs.expo.dev/versions/latest/sdk/notifications/#setbadgecountasyncbadgecount-options>

### 2.3 模拟器实测

环境：iPhone 17 Pro simulator，iOS 26.5，Xcode 26.6。探针 `docs/spikes/dm-push-revocation/ios-probe/`（bundle id `pro.sigla.spike.dmpush`，单文件 UIKit App，ad-hoc 签名，**不进产品**）。

| # | 操作 | 结果 | 证据 |
|---|---|---|---|
| 1 | `simctl push` 两条 alert，`badge` 3 / 4，`thread-id` `dm_A` / `dm_B`，自定义 `conversationId` | 横幅出现；角标 4；`getDeliveredNotifications` 返回 2 条，identifier 是系统 UUID（不是 collapse id），`threadIdentifier` = `dm_A`/`dm_B`，`userInfo.conversationId` 可读 | `evidence/badge-payload-4.jpg` |
| 2 | 同一 `thread-id: dm_C` 连发两条不同正文 | 两条都留在 Notification Center；`thread-id` 只分组，**不替换** | `--action dump` 返回 2 条同 thread 的通知 |
| 3 | 枚举 delivered，按 `threadIdentifier == "dm_A"` 过滤后 `removeDeliveredNotifications` | 只删掉 A；B 仍在；Notification Center 只剩 Bob | `evidence/notification-center-after-remove-a.jpg` |
| 4 | 删除通知后不设角标 | 角标仍是 4：**撤销通知不会自动减角标**，必须显式设 | dump + 截图 |
| 5 | App 终止状态下 `setBadgeCount(1)` | 角标 1 | `evidence/home-after-remove-a-badge-1.jpg` |
| 6 | badge-only push `{"aps":{"badge":9}}`，App 终止 | 角标 9，**没有出现通知**；再发 `{"aps":{"badge":0}}` 角标清 0 | `evidence/badge-only-push-9.jpg`、`evidence/badge-only-push-0.jpg` |
| 7 | `{"aps":{"content-available":1,"badge":7}}` | 角标 7，没有通知；但 App 后台 handler **没有执行**（探针没有 `aps-environment`，且 `content-available` push 在模拟器上没送达） | `evidence/content-available-badge-7.jpg` |
| 8 | 给探针加 `aps-environment=development` 再 ad-hoc 签名 | 安装后启动被 `SBMainWorkspace` 拒绝（模拟器不接受无 provisioning profile 的 push entitlement） | 无法继续；静默推送需真机 / 正规签名的 dev build |
| 9 | 请求权限只传 `[.alert, .sound]`（模拟现有 `allowBadge: false`） | iOS 26.5 上 `getNotificationSettings().badgeSetting` 仍为 2（enabled），`setBadgeCount(7)` 角标显示 7 | `evidence/badge-after-alert-only-permission.jpg`；说明这个 OS 上初始授权不因少传 badge 而关掉，但按 Expo 文档仍应显式 `allowBadge: true` |

关键 dump（节选）：

```json
{
  "delivered": [
    {
      "identifier": "A9AE4393-366A-45B6-BCE1-08B03509E7A7",
      "thread": "dm_B",
      "title": "Bob",
      "body": "hello from B",
      "badge": 4,
      "userInfo": { "conversationId": "dm_B", "kind": "dm" }
    },
    {
      "identifier": "CDAE3A8A-4784-4449-BA5E-761A7C9F14D3",
      "thread": "dm_A",
      "title": "Alice",
      "body": "hello from A",
      "badge": 3,
      "userInfo": { "conversationId": "dm_A", "kind": "dm" }
    }
  ]
}
```

### 2.4 iOS 实现要点

- **identifier 不可预知**：远程通知的 `UNNotificationRequest.identifier` 是系统 UUID，不是 `collapseId`。撤销必须 `getDeliveredNotifications` 枚举，按 `threadIdentifier == conversationId` 或 `content.userInfo.conversationId` 过滤，再 `removeDeliveredNotifications(withIdentifiers:)`。Expo 对应 `getPresentedNotificationsAsync()` + `dismissNotificationAsync(identifier)`。
- **静默推送只负责唤醒**：payload 只放 `data`（`action: "remove"`、`conversationId`、`unreadTotal`、`u`），不要放 title/body/badge/sound；`contentAvailable: true`。App 在后台 task 里撤销 + `setBadgeCountAsync(unreadTotal)`。
- **角标单独用 badge-only push**：`{ to, badge: unreadTotal }`，无 title/body/sound。它不唤醒 App，但系统直接改角标；实测 App 终止也生效。**这是「读过之后其他设备角标」最可靠的通道。**
- **不要依赖 `content-available + badge` 的组合**：Apple 文档明确 background push 不应带 badge；实测虽然角标变了，但 App 没被唤醒，行为不是文档承诺的。拆成两条（badge-only + silent）更稳。
- **权限**：`getNotificationToken` 应显式 `allowBadge: true`；设置页要能提示用户去系统 Settings 打开 Badges（`ios.allowsBadge === false` 时）。现有 `allowBadge: false` 在 iOS 26.5 上没造成实际关闭，但这是文档要求，且旧系统/用户设置可能不同。
- **前台**：如果用户正打开该会话，`setNotificationHandler` 应返回 SILENT（不弹横幅），并 `dismissNotificationAsync`；否则用户会看到自己正在读的消息弹窗。可以复用 bot 的 `isBotThreadVisible` 思路，加 `isDmConversationVisible`。
- **强杀**：用户从 App Switcher 划掉后，系统丢弃挂起的 background push；此时只能等 App 打开后对账。产品上接受「最终一致」。

## 3. Android

### 3.1 可用手段对比

| 手段 | 能撤销已显示通知？ | 能校准角标？ | 限制 | 结论 |
|---|---|---|---|---|
| FCM `notification.tag`（Expo `tag`） | **替换**同 tag 的已显示通知 | 通知上的 `number` 可影响 launcher badge，但不保证 | 必须再发一条；不能删除 | 用，每会话一条 |
| FCM `collapse_key`（Expo `collapseId`） | 否；只在离线时合并传输 | 否 | 已显示的通知不受影响 | 只用于离线合并 |
| data-only FCM / Headless Background Notification（Expo `contentAvailable`） | **能**（App 后台 task 调 `dismissNotificationAsync`） | `setBadgeCountAsync`（launcher 支持时） | Doze 延迟、force-stop 后收不到、OEM 后台限制、FCM 可能把「不产生用户可见通知」的高优先级消息降级 | **撤销的唯一远程触发手段**，尽力而为 |
| `NotificationManager.cancel(tag, id)` | 能 | 否 | 只能 App 内调用；需要知道 `(tag, id)` | Expo 已封装；客户端用 |
| App 前台 / 打开时对账 | 能 | 能 | 只在 App 运行时 | 兜底 |

### 3.2 官方文档与 Expo 实现事实

- Android 通知的 `(tag, id)` 是系统标识；用同一对调用 `notify` 会更新/替换，`cancel(tag, id)` 删除 — <https://developer.android.com/reference/android/app/NotificationManager>
- 删除通知的四种方式：用户划掉、点击（`setAutoCancel`）、`cancel(id)`、`cancelAll()` — <https://developer.android.com/develop/ui/views/notifications/build-notification#Removing>
- FCM 通知消息总是可折叠；data message 默认不可折叠；`collapse_key` 只影响未送达的消息 — <https://firebase.google.com/docs/cloud-messaging/customize-messages/collapsible-message-types>
- data message 在后台由 `onMessageReceived` 处理；notification message 在后台由系统直接展示 — <https://firebase.google.com/docs/cloud-messaging/customize-messages/set-message-type>
- 高优先级 FCM 如果长期不产生用户可见通知，可能被降级为 normal 或交给 Google Play services 代理 — <https://firebase.google.com/docs/cloud-messaging/android-message-priority>
- Expo `tag`：Android only，"replacing notifications already displayed on the device... separate from collapseId" — <https://docs.expo.dev/push-notifications/sending-notifications/>
- **Expo 实现事实（`expo-notifications` 58.1.6 源码）**：
  - `node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/service/delegates/FirebaseMessagingDelegate.kt` 的 `getNotificationIdentifier()`（约 117–129 行）：`remoteMessage.data["tag"] ?: remoteMessage.messageId ?: UUID` — 即 Expo 把 FCM `data.tag` 当作通知 identifier。
  - `.../delegates/ExpoPresentationDelegate.kt` 的 `presentNotificationInternal()`（约 127–148 行）：`val tag = request.identifier; val id = getNotifyId(request); notificationManager.notify(tag, id, ...)` — 即 Expo 用 identifier 作为 Android tag，id 是常量。
  - 同文件 `dismissNotifications()`（约 253–270 行）：先尝试解析内部 identifier，否则按 `notificationRequest.identifier == identifier` 找已显示通知，再 `notificationManager.cancel(identifier, notifyId)`。
  - 结论：**只要服务端给 DM 推送设 `tag = conversationId`，客户端就可以直接 `dismissNotificationAsync(conversationId)` 撤销该会话通知**；为防 Expo 未来改实现，再用 `getPresentedNotificationsAsync()` 按 `content.data.conversationId` 枚举兜底。
- Android 13+ 需要 `POST_NOTIFICATIONS` 运行时权限（Expo 已处理）；用户拒绝则没有通知。 — <https://developer.android.com/develop/ui/views/notifications/build-notification#declare-the-runtime-permission>
- Android 角标不是标准 API：`setBadgeCountAsync` 依赖 launcher 支持（Expo 文档明确「not all Android launchers support application badges」）。本票只要求 iOS 角标，Android 角标按 best-effort 处理，不作为验收门槛。

### 3.3 Android 实现要点

- **channel**：当前 App 只建 `fills-silent`，插件默认 channel 也是它。DM 推送必须显式 `channelId: "dm"`，并在 App 启动时 `setNotificationChannelAsync("dm", { importance: HIGH/DEFAULT, sound: "default" })`；否则 Android 会把 DM 落到静音 channel 或直接不显示（channel 不存在时 Expo 文档说不会显示）。
- **tag = conversationId**：新消息替换同会话已显示通知；`collapseId` 只在离线时合并。
- **静默推送**：`{ to, contentAvailable: true, data: { action:"remove", conversationId, unreadTotal } }`，无 title/body。Expo 后台 task 里 `dismissNotificationAsync(conversationId)`（快路径）+ 枚举兜底 + `setBadgeCountAsync(unreadTotal)`。
- **force-stop**：用户在设置里强制停止 App 后，必须手动重新打开才能再收 FCM；这是 Android 平台限制，产品上接受。
- **Doze / OEM**：data-only 消息可能延迟；高优先级能唤醒但可能被 FCM 降级。跨设备撤销按尽力而为设计。
- **角标**：可调用 `setBadgeCountAsync`，但不要把它写进验收；不同 launcher 行为不一致。

## 4. 推荐给 SIGLA-2143 的方案

### 4.1 服务端（收件箱 DO 出决策，Queue 出口）

新增三类 intent（都从 `SocialInbox` 出，走现有 `PUSH_QUEUE`；具体 schema 放 `@sigla/social/server`）：

| intent | 触发 | 延迟 | 内容 | 出口 |
|---|---|---|---|---|
| `dm` | 新私信进 primary、未静音、收件人未读 | ~10 秒（Queue `delaySeconds` 或 DO alarm） | `conversationId`、`senderName`、`preview`（按 `dm_push_preview` 决定是否带）、`unreadTotal` | 可见推送：`collapseId`/`tag = conversationId`、`badge = 设备未读总数`、`channelId = "dm"`、`data.conversationId` |
| `dm_request` | 新消息请求、用户显式开启 `dm_request` | ~10 秒 | 同上，但 `badge` 不设、`interruptionLevel` 可设 `passive` | 可见推送，不计角标 |
| `dm_read` | 会话已读（`readSeq` 前进到 `lastSeq`） | 立即 | `conversationId`、`unreadTotal`、`excludeInstallationId?` | 每台其他设备：1 条 badge-only（iOS）+ 1 条静默 data-only（iOS/Android） |

延迟/取消的两种实现，二选一：

1. **Queue `delaySeconds: 10` + 消费时回查收件箱**：消费时调用 `SOCIAL_INBOX.get(userId)` 读当前 `unreadCount`/`readSeq`；已读或静音就 ack 丢弃。实现简单，复用现有 Queue 重试；代价是每次多一次 DO RPC。
2. **SocialInbox 加 alarm + `pending_dm_push` 表**：入队时就地写 pending 行，读事件删除/标记取消；alarm 到点再投 Queue。少一次 RPC，决策完全在 DO 内；代价是给 SocialInbox 加 alarm 调度与多会话合并逻辑。

推荐 1（改动小、可观测），把「每会话 10 秒内只发一条、取最新预览」放在 pending 行/DO 内做去重。

**设备级角标**：`aps.badge` 是整 App 的角标，不是按账户。一台设备可能同时登录多个账户（`push_subscriptions` 已支持）。正确口径是「本设备上所有已登录账户的 primary 未读数之和（requests/spam 不计；静音是否计由产品拍板）」。实现上在 `deliverPushIntent` 里按 `device_id` 聚合，对每个 user 读一次 `SocialInbox` 的 unread total（≤10 个账户/设备，可加 30 秒缓存）。**不要**只发当前 intent 所属账户的未读数，否则多账户设备角标会互相覆盖。

**可见推送 payload（Expo）**：

```json
{
  "to": "ExpoPushToken[...]",
  "title": "Alice",
  "body": "hello",
  "badge": 3,
  "sound": "default",
  "collapseId": "dm_xxx",
  "tag": "dm_xxx",
  "threadId": "dm_xxx",
  "channelId": "dm",
  "ttl": 300,
  "data": { "v": 1, "kind": "dm", "u": "user_uuid", "conversationId": "dm_xxx", "intentId": "..." }
}
```

**已读同步 payload**：

```json
// iOS badge-only（无 title/body/sound）
{ "to": "ExpoPushToken[...]", "badge": 2, "collapseId": "badge:device_xxx" }

// iOS/Android 静默（无 title/body）
{
  "to": "ExpoPushToken[...]",
  "contentAvailable": true,
  "priority": "normal",
  "ttl": 60,
  "data": { "v": 1, "kind": "dm_read", "u": "user_uuid", "conversationId": "dm_xxx", "unreadTotal": 2 }
}
```

注意：`sendExpoPush` 现在硬编码 `sound: null`，DM 要放行 `sound`；`collapseId`/`tag` 现在用 `intentId`，DM 要改成 `conversationId`；badge-only / 静默推送不要走 `push_deliveries` 的可见通知回执表（或者单独一张轻量表），否则会污染回执与「已送达」统计。

`conversationId = "dm_" + base32(sha256(...))` 约 55 字节，低于 APNs `apns-collapse-id` 的 64 字节上限，可以直接用作 `collapseId` / `tag`。`badge:<device_id>` 也在 64 字节内。

**Expo badge-only 的真机未知项**：官方 message format 只要求 `to`，`badge` 是独立字段；社区用法（只传 `badge`、不传 title/body）能更新角标，但 Expo 文档没有明确承诺「badge-only 一定不产生通知 / 一定走 `aps.badge`」。模拟器拿不到 Expo push token，无法实测。SIGLA-2143 真机 QA 必须确认这一点；若 Expo 把它降级成 data-only，则退化为「静默推送里带 `unreadTotal`，App 醒来后 `setBadgeCountAsync`」，或只对 badge-only 走直连 APNs。

### 4.2 mobile

1. `app.json` 的 `expo-notifications` 插件加 `enableBackgroundRemoteNotifications: true`；`package.json` 加 `expo-task-manager`（Expo SDK 58 对应版本）。
2. `apps/mobile/index.js` 在 `./src/bootstrap` 之后尽早 import 后台 task 模块；模块里 `TaskManager.defineTask` + `Notifications.registerTaskAsync`。
3. 后台 task：
   - 解析 `data`（`dm_read`）；`getPresentedNotificationsAsync()` → 过滤 `content.data.conversationId`（或 `threadIdentifier`）→ `dismissNotificationAsync(identifier)`；Android 可先 `dismissNotificationAsync(conversationId)` 快路径。
   - `setBadgeCountAsync(unreadTotal)`。
   - 返回 `BackgroundNotificationResult.NewData` / `NoData`。
4. 前台：
   - `NotificationRuntime` 加 `readDmNotice`；点击通知 → 打开对应会话（`/chats/...`，具体路由由 2143 定）。
   - `setNotificationHandler`：DM 且当前会话可见 → SILENT；否则正常横幅。
   - 收件箱 WS 每次帧后按 `unreadTotal` 对账 `setBadgeCountAsync`；打开 App / 回到前台时也跑一次。
5. 权限：`getNotificationToken` 请求 `allowBadge: true`；`dm` channel 在启动时创建；`nativePushEnabled` 增加 DM 开关或改名成通用推送开关。
6. 订阅：`dm` 默认开 → App 首次成功拿到推送权限后自动 `openPushSubscription(session, "dm", ...)`；`dm_request` 默认关，只在用户打开开关时开通。设置页加两个开关 + 预览开关（两壳）。
7. 预览：服务端按 `dm_push_preview` 决定 body；关闭时只发「You have a new message」，不要用 NSE 在端上改。`data` 只放不透明 ID、`unreadTotal` 这类路由/角标字段，**不放消息正文**；正文只出现在 `title`/`body`（可被用户设置隐藏）。

### 4.3 desktop

- `Notification` 构造加 `id: conversationId`、`groupId: conversationId`。
- 已读事件（收件箱 WS 里该会话 `unreadCount = 0`）→ `Notification.remove(conversationId)`（macOS）/ 遍历 `alive` map 调 `close()`（Windows/Linux）。
- 角标：`app.setBadgeCount(totalUnread)`（macOS/Linux）；Windows 需要 overlay icon，另算。
- 桌面通知是本地生成，不依赖服务端静默推送，所以桌面端是**确定性**撤销，不受 APNs/FCM 限制。

## 5. 代价与风险

| 项 | 代价 | 风险 |
|---|---|---|
| server：三类 intent + 延迟/取消 + 设备级角标聚合 + 静默推送通道 + 18 locale 模板 + 切入点 1 测试 | ~4–6 人日 | 设备级角标需要跨 DO 读；多账户口径要产品拍板 |
| mobile：`expo-task-manager` + 后台配置 + 原生重编 + `dm` channel + 权限 + 订阅自动开通 + 设置 UI + 前台/后台对账 + 测试 | ~4–6 人日 + 一次 EAS 构建 | 后台 task 在真机上才可验证；Expo 升级可能改 `tag`/identifier 行为 |
| desktop：DM 通知 + 撤销 + 角标 + 设置 | ~1–2 人日 | Windows 角标 API 不同；macOS 通知需要签名（现有发行版已满足） |
| 真机 QA（iOS + Android） | 1–2 天 | 静默推送限流/强杀/Doze/OEM；Expo badge-only 行为需真机确认 |
| 合计 | **~2–3 周**（一人） | 跨设备撤销只能做到「尽力而为 + 最终一致」 |

**必须真机验证的项**（模拟器做不到）：
- iOS 静默推送是否真的唤醒 App 并执行 `removeDeliveredNotifications`（需要 `aps-environment` + 正规签名）。
- Expo badge-only 推送在真实 APNs 上是否保持「无通知、只改角标」（模拟器只能验证原生 `aps.badge`，拿不到 Expo push token）。
- Android data-only FCM 在 Doze / 厂商后台限制下的到达率与延迟。
- Android 13+ 通知权限、`dm` channel 的显示与声音。
- 多账户设备的角标聚合。
- 用户强杀 App 后，跨设备撤销的降级行为（预期：不撤销，打开 App 后对账）。

## 6. 否决的方案

| 方案 | 为什么不做 |
|---|---|
| Notification Service Extension 撤销 | NSE 只对可见 alert 运行、只能改内容、不能阻止本条显示；为撤销加 NSE 等于「用一条可见通知换撤销」，还要多一个原生 target / EAS 凭据 |
| 服务端删除已送达通知 | APNs / FCM / Expo 都没有这个 API；删除只能在客户端 |
| 只靠 `collapseId` / `tag` | 只能替换，不能删除；用户已读后旧通知仍会留着，除非再发一条（会显示新内容） |
| 只靠 `thread-id` 分组 | 只分组，不替换、不删除（已实测） |
| 只靠 App 打开时对账 | 不满足「其他设备通知自动撤掉」；手机不在前台时角标/通知会一直留着 |
| 直接 APNs / FCM 绕过 Expo | 现有 Expo 已暴露 `contentAvailable` / `collapseId` / `badge` / `tag`；绕过要自己管 APNs Key、HTTP/2、FCM v1、token 生命周期，收益不足以抵消成本。除非真机证明 Expo badge-only 不可用，才考虑只对 badge-only 走直连 |
| 用 `content-available + aps.badge` 一条搞定 | Apple 文档要求 background push 不含 badge；实测角标变了但 App 没被唤醒，行为不可依赖。拆成 badge-only + silent 两条 |

## 7. 待大佬拍板

1. **角标口径**：只算私信 primary 未读，还是把 Bot 未读也算进 App 角标？静音会话是否计入角标（推荐不计，和「静音 = 不打扰」一致）？多账户是否求和（推荐求和）？
2. **请求推送**：`dm_request` 打开后是否用 `interruptionLevel: passive` / 低优先级 channel，避免陌生人请求打断？默认关已定，开启后的打扰程度要定。
3. **预览关闭时的标题**：只显示「Sigla」+「你有一条新私信」，还是保留发送者名字？ADR-0252 只说正文可隐藏。
4. **静默推送合并窗口**：每设备每 10–30 秒最多一条？这直接影响跨设备撤销的实时性与 Apple 2–3 条/小时的限制。
5. **`dm` 默认开的开通时机**：首次拿到通知权限就自动开通，还是等用户进 Chats tab / 设置页？前者更符合「默认开」，但会在用户没意识到时创建订阅。

## 8. 实测复现

```sh
# 构建并安装探针（仅 spike，不进产品）
cd docs/spikes/dm-push-revocation/ios-probe && ./build.sh
xcrun simctl install <udid> build/DmPushProbe.app
xcrun simctl launch <udid> pro.sigla.spike.dmpush

# 发 alert + badge + thread-id
xcrun simctl push <udid> pro.sigla.spike.dmpush payload.json

# 读已送达通知
xcrun simctl launch <udid> pro.sigla.spike.dmpush --action dump
# 按会话撤销 + 设角标
xcrun simctl launch <udid> pro.sigla.spike.dmpush --action remove dm_A 1
# 只设角标
xcrun simctl launch <udid> pro.sigla.spike.dmpush --action badge 0
```

探针源码：`ios-probe/main.swift`、`ios-probe/Info.plist`、`ios-probe/build.sh`。证据截图：`evidence/*.jpg`。

## 9. 出处

- Apple：Generating a remote notification — <https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification>
- Apple：Pushing background updates to your app — <https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app>
- Apple：Sending notification requests to APNs（`apns-collapse-id` / `apns-push-type` / priority）— <https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns>
- Apple：Modifying content in newly delivered notifications（NSE）— <https://developer.apple.com/documentation/usernotifications/modifying-content-in-newly-delivered-notifications>
- Apple：`removeDeliveredNotifications(withIdentifiers:)` — <https://developer.apple.com/documentation/usernotifications/unusernotificationcenter/removedeliverednotifications(withidentifiers:)>
- Apple：`setBadgeCount(_:withCompletionHandler:)` — <https://developer.apple.com/documentation/usernotifications/unusernotificationcenter/setbadgecount(_:withcompletionhandler:)>
- Expo：Send notifications with the Expo Push Service（`badge` / `collapseId` / `tag` / `threadId` / `contentAvailable`）— <https://docs.expo.dev/push-notifications/sending-notifications/>
- Expo：What you need to know about notifications（headless background / delivery）— <https://docs.expo.dev/push-notifications/what-you-need-to-know/>
- Expo：Notifications SDK（`getPresentedNotificationsAsync` / `dismissNotificationAsync` / `setBadgeCountAsync` / `registerTaskAsync`）— <https://docs.expo.dev/versions/latest/sdk/notifications/>
- Expo：TaskManager — <https://docs.expo.dev/versions/latest/sdk/task-manager/>
- Android：Create a notification / Remove a notification — <https://developer.android.com/develop/ui/views/notifications/build-notification>
- Android：NotificationManager — <https://developer.android.com/reference/android/app/NotificationManager>
- FCM：Message types — <https://firebase.google.com/docs/cloud-messaging/customize-messages/set-message-type>
- FCM：Collapsible message types — <https://firebase.google.com/docs/cloud-messaging/customize-messages/collapsible-message-types>
- FCM：Message priority — <https://firebase.google.com/docs/cloud-messaging/android-message-priority>
- Electron：Notification（`id` / `groupId` / `remove` / `close`）— <https://www.electronjs.org/docs/latest/api/notification>
- Electron：`app.setBadgeCount` — <https://www.electronjs.org/docs/latest/api/app#appsetbadgecountcount-linuxmacos>
