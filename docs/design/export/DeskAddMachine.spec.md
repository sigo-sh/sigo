<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 添加机器（DeskAddMachine）

- 源码：[DeskAddMachine.dc.html](../DeskAddMachine.dc.html)
- 源码哈希：`sha256:c94d0f2bf8e559e4`
- 页面标题：Sigo 添加机器
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `step` | 枚举 | pick / manual / install / connecting / failed / done | "pick" |
| `failure` | 枚举 | auth / timeout / version | "auth" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| step=pick / manual / install / connecting / done | desktop | not-started | 0 |
| step=failed，failure=auth / timeout / version | desktop | not-started | 0 |

状态截图（运行 `pnpm design:render DeskAddMachine` 生成到 `docs/design/export/DeskAddMachine/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| step=pick | dark | `DeskAddMachine/step-pick.dark.png` |
| step=pick | light | `DeskAddMachine/step-pick.light.png` |
| step=manual | dark | `DeskAddMachine/step-manual.dark.png` |
| step=manual | light | `DeskAddMachine/step-manual.light.png` |
| step=install | dark | `DeskAddMachine/step-install.dark.png` |
| step=install | light | `DeskAddMachine/step-install.light.png` |
| step=connecting | dark | `DeskAddMachine/step-connecting.dark.png` |
| step=connecting | light | `DeskAddMachine/step-connecting.light.png` |
| step=done | dark | `DeskAddMachine/step-done.dark.png` |
| step=done | light | `DeskAddMachine/step-done.light.png` |
| step=failed，failure=auth | dark | `DeskAddMachine/step-failed__failure-auth.dark.png` |
| step=failed，failure=auth | light | `DeskAddMachine/step-failed__failure-auth.light.png` |
| step=failed，failure=timeout | dark | `DeskAddMachine/step-failed__failure-timeout.dark.png` |
| step=failed，failure=timeout | light | `DeskAddMachine/step-failed__failure-timeout.light.png` |
| step=failed，failure=version | dark | `DeskAddMachine/step-failed__failure-version.dark.png` |
| step=failed，failure=version | light | `DeskAddMachine/step-failed__failure-version.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}）

## Token

`--accent`、`--danger`、`--elevation-lift`、`--elevation-modal`、`--elevation-rest`、`--fg`、`--fg-disabled`、`--fg-muted`、`--fg-on-accent`、`--fg-on-danger`、`--fg-subtle`、`--fg-terminal`、`--fill-faint`、`--fill-regular`、`--fill-scrim`、`--fill-selected`、`--font-mono`、`--font-sans`、`--line-focus`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--radius-inner`、`--radius-panel`、`--status-active`、`--status-done`、`--status-idle`、`--surface-card`、`--surface-float`、`--surface-ground`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- 若 `{{showDialog}}`
  - section role=“dialog” aria-modal=“true”
    - header
      - h2 “添加机器”
      - button aria-label=“关闭” type=“button”
        - svg
    - 若 `{{isForm}}`
      - div role=“tablist” aria-label=“添加方式”
        - button role=“tab” aria-selected=“{{tabPick.selected}}” type=“button” “从 SSH 配置选择”
        - button role=“tab” aria-selected=“{{tabManual.selected}}” type=“button” “手动输入”
      - 若 `{{isPick}}`
        - div role=“tabpanel”
          - svg
          - label “搜索 Host”
          - input type=“search” placeholder=“搜索 Host 或地址”
          - div role=“listbox” aria-label=“~/.ssh/config 里的 Host”
            - 逐项 `{{hosts}}` 为 `h`
              - div role=“option” aria-selected=“{{h.selected}}”
                - svg
                - “{{h.name}}”
                - “{{h.detail}}”
                - 若 `{{h.isSelected}}`
                  - svg
          - “读自”
          - code “~/.ssh/config”
          - “，通配的 Host 不列出”
      - 若 `{{isManual}}`
        - div role=“tabpanel”
          - label “SSH 地址”
          - input type=“text” placeholder=“user@host[:port]”
          - “格式”
          - code “user@host[:port]”
          - “，端口默认 22”
      - label
        - “名称”
        - “可选，默认取主机名”
      - input type=“text” placeholder=“{{namePlaceholder}}”
      - footer
        - “用你的 SSH 密钥和配置连接”
        - button type=“button” “取消”
        - button type=“button” “添加”
    - 若 `{{isProgressLike}}`
      - svg
      - “vps-tokyo”
      - “deploy@203.0.113.24 · 来自 ~/.ssh/config”
      - 若 `{{isInstall}}`
        - svg
        - p “vps-tokyo 上没有 herdr-core，添加时会安装 0.1.x 到 ~/.local/bin”
        - p
          - “只装一个”
          - code “hc”
          - “可执行文件，不需要 sudo，也不改 shell 配置。”
      - 若 `{{hasSteps}}`
        - ol aria-label=“添加进度”
          - 逐项 `{{steps}}` 为 `s`
            - li aria-current=“{{s.current}}”
              - 若 `{{s.isDone}}`
                - svg
              - 若 `{{s.isRunning}}`
                - svg
              - 若 `{{s.isFailed}}`
                - svg
              - 若 `{{s.isPending}}`
                - svg
              - “{{s.label}}”
              - “，{{s.srState}}”
              - “{{s.detail}}”
      - 若 `{{isFailed}}`
        - div role=“alert”
          - svg
          - “{{failTitle}}”
          - “{{failDetail}}”
          - “在终端里运行同样的操作，能看到完整输出”
          - code “{{failCommand}}”
      - footer
        - 若 `{{isInstall}}`
          - button type=“button” “取消”
          - button type=“button” “安装并添加”
        - 若 `{{isConnecting}}`
          - button type=“button” “取消”
          - button type=“button” “添加中…”
        - 若 `{{isFailed}}`
          - button type=“button”
            - svg
            - “复制命令”
          - button type=“button” “重试”
- 若 `{{isDone}}`
  - div role=“status”
    - svg
    - “已添加 vps-tokyo”
    - “在侧栏 Spaces 里，已在线”
    - button aria-label=“关闭提示” type=“button”
      - svg

## 文案

### 模板

- “添加机器”
- “关闭”
- “添加方式”
- “从 SSH 配置选择”
- “手动输入”
- “搜索 Host”
- “搜索 Host 或地址”
- “~/.ssh/config 里的 Host”
- “读自”
- “~/.ssh/config”
- “，通配的 Host 不列出”
- “SSH 地址”
- “user@host[:port]”
- “格式”
- “，端口默认 22”
- “名称”
- “可选，默认取主机名”
- “用你的 SSH 密钥和配置连接”
- “取消”
- “添加”
- “vps-tokyo”
- “deploy@203.0.113.24 · 来自 ~/.ssh/config”
- “vps-tokyo 上没有 herdr-core，添加时会安装 0.1.x 到 ~/.local/bin”
- “只装一个”
- “hc”
- “可执行文件，不需要 sudo，也不改 shell 配置。”
- “添加进度”
- “，{{s.srState}}”
- “在终端里运行同样的操作，能看到完整输出”
- “安装并添加”
- “添加中…”
- “复制命令”
- “重试”
- “已添加 vps-tokyo”
- “在侧栏 Spaces 里，已在线”
- “关闭提示”

### 脚本（默认数据与按状态切换的文案）

- “ci.example.com:2222 · runner”
- “连接 SSH”
- “检查 hc”
- “安装”
- “链接 core”
- “没有 hc”
- “herdr-core 0.1.x → ~/.local/bin”
- “认证失败”
- “15 秒无响应”
- “对方 0.2.0，本机 0.1.4”
- “已完成”
- “进行中”
- “失败”
- “未开始”
- “SSH 认证失败”
- “deploy@203.0.113.24 拒绝了登录。检查密钥或在终端里先 ssh 一次。”
- “hc machine add vps-tokyo”
- “连接超时”
- “15 秒内没连上 203.0.113.24:22。检查地址、端口和网络，或确认这台机器已开机。”
- “版本不兼容”
- “vps-tokyo 上的 herdr-core 是 0.2.0，比本机的 0.1.4 新，两边协议对不上。先把本机升级到 0.2.x 再重试。”
