<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 账号与设备（DeskDevices）

- 源码：[DeskDevices.dc.html](../DeskDevices.dc.html)
- 源码哈希：`sha256:c8d3e40d099bbc71`
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `platform` | 枚举 | desktop / web | "desktop" |
| `requireApproval` | 开关 | true / false | false |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| platform=desktop，requireApproval=true | desktop | implemented | 0 |
| platform=desktop，requireApproval=false | desktop | implemented | 0 |
| platform=web，requireApproval=true | web | implemented | 0 |
| platform=web，requireApproval=false | web | implemented | 0 |

状态截图（`docs/design/export/DeskDevices/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| platform=desktop，requireApproval=true | dark | [platform-desktop__requireApproval-true.dark.png](./DeskDevices/platform-desktop__requireApproval-true.dark.png) |
| platform=desktop，requireApproval=true | light | [platform-desktop__requireApproval-true.light.png](./DeskDevices/platform-desktop__requireApproval-true.light.png) |
| platform=desktop，requireApproval=false | dark | [platform-desktop__requireApproval-false.dark.png](./DeskDevices/platform-desktop__requireApproval-false.dark.png) |
| platform=desktop，requireApproval=false | light | [platform-desktop__requireApproval-false.light.png](./DeskDevices/platform-desktop__requireApproval-false.light.png) |
| platform=web，requireApproval=true | dark | [platform-web__requireApproval-true.dark.png](./DeskDevices/platform-web__requireApproval-true.dark.png) |
| platform=web，requireApproval=true | light | [platform-web__requireApproval-true.light.png](./DeskDevices/platform-web__requireApproval-true.light.png) |
| platform=web，requireApproval=false | dark | [platform-web__requireApproval-false.dark.png](./DeskDevices/platform-web__requireApproval-false.dark.png) |
| platform=web，requireApproval=false | light | [platform-web__requireApproval-false.light.png](./DeskDevices/platform-web__requireApproval-false.light.png) |

## 共享组件

- **DeskSettingsNav**（theme={{theme}}，section=devices，platform={{platform}}）

## Token

`--accent`、`--accent-foreground`、`--border`、`--card`、`--elevation-rest`、`--foreground`、`--ground`、`--hair`、`--muted-foreground`、`--seg-bg`、`--status-attention`、`--status-attention-dim`、`--status-done`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskSettingsNav**
- main
  - section aria-label=“账号”
    - “A”
    - “alex-chen”
    - “GitHub 登录 · 官方服务器 · 端到端加密”
    - button type=“button” “退出登录”
  - section
    - h2 “我的电脑”
    - “3 / 3 台 · 手机和浏览器不占名额”
    - 逐项 `{{machines}}` 为 `m`
      - “{{m.name}}”
      - 若 `{{m.isSelf}}` “这台电脑”
      - “{{m.meta}}”
      - “{{m.status}}”
    - p
      - “在别的电脑装 Sigo 并登录同一账号，它会自动出现在这里。没有图形界面的服务器运行”
      - code “sigo login”
      - “。”
  - section
    - h2 “能访问这台电脑的设备”
    - a → DeskAddPhone
      - svg
      - “添加手机”
    - 若 `{{showNewBanner}}`
      - div role=“status”
        - svg
        - “Pixel 8 刚通过你的账号连上这台电脑。”
        - button type=“button” “是我”
        - button type=“button” “不是我，撤销”
    - 若 `{{showRequest}}`
      - div role=“status”
        - svg
        - “Pixel 8 请求访问”
        - “核对手机上显示的码”
        - “K7QM-2XFD”
        - “· 9 分钟后失效”
        - button type=“button” “拒绝”
        - button type=“button” “批准”
    - 逐项 `{{devices}}` 为 `d`
      - 若 `{{d.isPhone}}`
        - svg
      - 若 `{{d.isBrowser}}`
        - svg
      - “{{d.name}}”
      - “{{d.meta}}”
      - “{{d.activity}}”
      - button type=“button” “撤销”
    - “新设备需批准”
    - “关闭时，登录你账号的设备可以直接连接。开启后，即使账号被盗，新设备也要在这里核对短码才能进来。”
    - button role=“switch” aria-label=“新设备需批准” aria-checked=“{{approvalOn}}” type=“button”

## 文案

### 模板

- “账号”
- “A”
- “alex-chen”
- “GitHub 登录 · 官方服务器 · 端到端加密”
- “退出登录”
- “我的电脑”
- “3 / 3 台 · 手机和浏览器不占名额”
- “这台电脑”
- “在别的电脑装 Sigo 并登录同一账号，它会自动出现在这里。没有图形界面的服务器运行”
- “sigo login”
- “。”
- “能访问这台电脑的设备”
- “添加手机”
- “Pixel 8 刚通过你的账号连上这台电脑。”
- “是我”
- “不是我，撤销”
- “Pixel 8 请求访问”
- “核对手机上显示的码”
- “K7QM-2XFD”
- “· 9 分钟后失效”
- “拒绝”
- “批准”
- “撤销”
- “新设备需批准”
- “关闭时，登录你账号的设备可以直接连接。开启后，即使账号被盗，新设备也要在这里核对短码才能进来。”

### 脚本（默认数据与按状态切换的文案）

- “MacBook Pro”
- “2 个 core · 14 个终端”
- “在线”
- “命令行登录 · 1 个 core · 3 个终端”
- “上次在线 11 月 21 日”
- “离线 3 天”
- “iPhone 17 Pro”
- “扫码添加 · 11 月 2 日”
- “正在查看 dev:web”
- “Pixel 8”
- “账号登录 · 刚刚”
- “Chrome · 公司电脑”
- “账号登录 · 10 月 28 日”
- “3 天前”
