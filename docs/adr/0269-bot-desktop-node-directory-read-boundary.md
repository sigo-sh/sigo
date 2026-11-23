---
status: superseded
date: 2026-11-10
supersedes: []
amends: []
superseded_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
amended_by: []
codified_in: []
---

# 0269. B 档边界：只许授权 home 与外接卷下的目录，密钥文件硬拦不可确认，越界走本机确认，硬链接拒读

Date: 2026-11-10

## Status

Superseded by [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md)（2026-11-10，桌面节点改向通用执行器）：文件改为全盘可读写、逐动作确认；只保留碰不到 Sigla 自己（H2），不再有可授权根与密钥文件硬拦。

Accepted（2026-11-10，SIGLA-2230 设计会话；根四问——越界路径、硬链接、可授权的根、授权目录变动——与次轮四问——硬拦清单、错误码、读取上限、列目录——均由大佬拍板，全取推荐项；收口细节经大佬确认）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0261 §3**：留给 B 档边界票的「超出授权的路径是报错还是确认」定为：硬拦与受保护位置直接拒，其余走本机确认（§4）。
- **ADR-0261 §7**：`desktop` 包错误码清单加 `path_blocked` / `grant_unavailable` / `file_too_large`（§7）。Routine 来源的越界沿用 ADR-0267 的 `confirmation_unavailable`，不另加码。
- **ADR-0263 §3**：B 档「总是允许」的粒度「这个目录」细化为「被请求路径所在的目录，且该目录本身必须可授权」；不可授权时确认窗只给「拒绝 / 允许一次」（§4）。
- **ADR-0265 §5**：留给本票的「其余密钥文件清单」与「哪些根不许授权」在本 ADR §1、§2 定稿。

承 ADR-0256（输出恒污染）、ADR-0257 §5（`read_file` 形状与 16,000 字符上限）、ADR-0257 §8（上传 25 MB）、ADR-0262 §3（授权以本机为准，放宽只在本机）、ADR-0264 §2（B 不降级成只做路径检查）、ADR-0265 §5（Seatbelt 子进程 + `O_NOFOLLOW_ANY | O_UNIQUE` + `F_GETPATH` 回验 + 金丝雀自检）、ADR-0267（Routine 只用 A / B，越界不弹窗）。术语见 `contexts/bot/CONTEXT.md`「桌面节点」「执行器」「本机确认」。

依据：

- SIGLA-2217 调研（分支 `research/desktop-node-dir-sandbox`，`docs/research/desktop-node-dir-sandbox.md`）：路径检查有 TOCTOU 与硬链接漏洞；Seatbelt 实测拦得住软链接、`..`、大小写变体，拦不住指向根外 inode 的硬链接；`O_UNIQUE` 对 nlink>1 返回 `ENOTCAPABLE`；APFS 默认大小写不敏感；§3 建议硬拦清单；Claude Code 的 `denyRead`、Codex 的 `deny` 都把密钥文件当另一层。
- [Claude Code permissions](https://code.claude.com/docs/en/permissions)：读工作区外的路径要询问；[Codex permissions](https://developers.openai.com/codex/permissions)：`"**/*.env" = "deny"` 优先于 `read`（查阅于 2026-11-09，见调研 Sources）。

## 修订（2026-11-10，定稿收口）

[ADR-0273](./0273-bot-desktop-node-consolidation.md)：§7 末句改：B 档因自检失败或运营按档关（`disabledTiers`）而不可用时回 `tier_unavailable { tier: "files" }`，不再回 `capability_not_granted`。Rejected「硬拦清单进 KV」的理由更正为「封闭集合用不上远程追加」——并集只会更严，不构成远程放宽；统一原则见 0273 §2。§1 / §2 同时是 C 档受保护路径与 `cwd` 判定的出处（0273 §3）。

## Context

- B 档 = 只读授权目录（ADR-0264 §1），工具是 `desktop__list_files` / `desktop__read_file` / `desktop__copy_to_computer`（ADR-0261 §2）。读由每次现起的 Seatbelt 子进程里的 Swift helper 做，执行器不碰模型给的路径（ADR-0265 §1、§5）。
- 本 ADR 定四件 ADR-0265 留下的事：哪些目录可以被授权为根、根里哪些文件永远读不到、根外的路径怎么办、一次读多少。
- 用户勾目录时容易勾大（直接勾 home、勾含 `.env` 的项目根）。读取结果虽恒为污染（ADR-0256），但污染标记防不住泄密本身：密钥一进模型上下文，就可能被注入的指令带去外部写工具。
- 目标用户的典型文件：券商 / 交易所导出的 CSV、PDF 对账单、自己的笔记与策略脚本产物（ADR-0267 的「本机定时跑脚本 + B 档读结果」）。`node_modules` 之类开发目录不是主场景。

## Decision

### 1. 可授权的根：白名单区域

授权由 main 在本机设置里用 `dialog.showOpenDialog({ properties: ['openDirectory'] })` 发起（ADR-0262 §3：放宽只在本机）。拿到路径后先 `realpath`，再按下面判定，不过就拒绝并提示「请选它下面的某个子目录」：

- **只许两片区域**：
  - home（`~`）下的子目录，**不含 `~` 本身**；
  - 外接卷 `/Volumes/<卷名>` 及其下，**不含 `/Volumes` 本身**，也不含启动卷在 `/Volumes` 下的别名。
- **home 下再排除**：
  - `~/Library` 本身及其下全部，**只放行** iCloud Drive（`~/Library/Mobile Documents/` 下）与第三方云盘（`~/Library/CloudStorage/` 下）；
  - §2 硬拦目录本身、它们的内部、以及它们的祖先（例：`~/.config` 是 `~/.config/gcloud` 的祖先，不可授权）；
  - Sigla 自己的 userData（两个网络）与 Sigla.app 包（ADR-0265 §5）。
- 白名单之外一律不可授权：`/`、`/Users`、`/Applications`、`/System`、`/Library`、`/private`、`/usr`、`/opt` 等。
- 判定是一个纯函数（输入 realpath + home 路径 + 卷列表），main 授权时与执行器每次下发前各跑一次，进单测；比较前做 §2 的大小写折叠与 Unicode 规范化。

### 2. 密钥文件硬拦：随包常量，不可确认，不可覆盖

**目录**（命中目录本身及其下全部）：

- `~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.config/gcloud`、`~/.kube`、`~/.docker`、`~/.config/gh`、`~/.config/op`、`~/.password-store`
- 钱包：`~/.ethereum/keystore`、`~/.foundry/keystores`、`~/.config/solana`
- `~/Library` 下的条目（`~/Library/Keychains`、浏览器 profile、`~/Library/Cookies`、`~/Library/Safari`、`~/Library/Ethereum`、Sigla userData 等）已由 §1「`~/Library` 不可授权」整体挡住；其中 `~/Library/Keychains`、Sigla userData、Sigla.app、`/usr/bin/security` 另按 ADR-0265 §5 对所有沙箱子进程恒拦。

**文件名**（任意深度，匹配最后一个分量）：

- `.env`、`.env.*`、`.dev.vars`
- `*.pem`、`*.key`、`*.p12`、`*.ppk`、`*.keystore`、`*.kdbx`
- `id_rsa*`、`id_ed25519*`、`id_ecdsa*`
- `UTC--*`（geth keystore）
- `.npmrc`、`.pypirc`、`.netrc`、`.pgpass`、`.git-credentials`、`credentials.json`

**匹配**：

- 两边都做大小写折叠 + Unicode NFC 规范化再比，挡 `.ENV`、`.Env`、NFD 形式的文件名（APFS 大小写不敏感、规范化不敏感）。
- **权威判定在 helper**：拿到 fd 后 `F_GETPATH` 回读真实路径，按清单判；命中即关 fd、返回 `path_blocked`。Seatbelt profile 里用 `require-not` 写同一份清单，作为尽力的一道（`regex` 是否大小写敏感、是否规范化待 S8 实测，不依赖它）。
- 清单是随包常量（`apps/desktop` 里一份数据，main 的授权判定、profile 生成、helper 请求共用），**不进 KV、服务端不能下发或改动**；只随发版收紧。理由同 ADR-0262 §3：服务端被攻破时不能借此远程改本机可读范围。
- 硬拦**不可本机确认**，「允许一次」「总是允许」都不出现，也不能在设置里关掉。

### 3. 授权目录被移动、删除或换成软链接：失效，用户重选

- 授权时记下根的 `realpath` 与 `(st_dev, st_ino)`，存在 main 的本机授权里，镜像只上报名字与状态。
- 每次调用，helper 用 `O_DIRECTORY | O_NOFOLLOW_ANY` 打开根并 `fstat`，与记下的 `(dev, ino)` 比对。不存在、成了软链接、inode 对不上，都回 `grant_unavailable { dir }`；main 把这条授权标为「目录不可用」并上报镜像，三端显示，用户在本机设置里重新选目录。
- 不用 bookmark 自动跟随移动：可读范围会随文件系统操作静默改变（例：授权目录被删后在原路径建一个指向 `~/.ssh` 的软链接），还多一项 spike。

### 4. 根外的路径：本机确认；硬拦、受保护位置、硬链接直接拒

判定顺序（`list_files` / `read_file` / `copy_to_computer` 一致）：

1. 路径或其 realpath 命中 §2 硬拦 → `path_blocked { reason: "secret" }`。
2. 在某个授权根内 → 直接读。
3. 在所有授权根外 → 看所在目录（`list_files` 看目标目录本身）：
   - 落在 §1 白名单区域之外（例：`~/Library/Preferences/x.plist`、`/etc/hosts`）→ `path_blocked { reason: "protected_location" }`。
   - 否则请求**本机确认**（ADR-0263）：
     - **允许一次**：这次调用的 profile 额外放行这一个文件的 `literal`；`list_files` 越界时放行该目录一层（不递归）。
     - **总是允许**：把「所在目录」作为新根写进本机授权，前提是它按 §1 可授权；不可授权（例：文件直接在 `~` 下）时确认窗只给「拒绝 / 允许一次」。
     - 锁屏回 `user_away`，超时回 `confirmation_timeout`，拒绝回 `confirmation_denied`（ADR-0263 §6）。
     - Routine 来源不弹窗，回 `confirmation_unavailable`（ADR-0267）。
4. 打开时 `O_UNIQUE` 报 `ENOTCAPABLE`（nlink > 1）→ `path_blocked { reason: "hardlink" }`，**不可确认**：另一条链接指向哪里无从得知（可能是 `~/.ssh` 里的 inode），确认窗给不了用户判断依据。代价是 pnpm 等工具产生的硬链接文件读不到，对目标场景影响小。

`path_blocked` 的 `message` 要告诉模型：这是策略拦截，用户也放不开，不要换个路径重试，向用户说明即可。

### 5. 读取上限

- **`desktop__read_file`**：与 `computer__read_file` 同形（ADR-0257 §5）：`offset` / `limit` 按行，缺省前 2,000 行，单次 16,000 字符，超出给 `truncated` 与下一个 `offset`。
- **文件大小**：`read_file` 只读 ≤ 10 MB 的文件，超出回 `file_too_large { sizeBytes, limitBytes }`，`message` 建议改用 `desktop__copy_to_computer` 在云电脑上算。按行分页要从头扫，不设上限耗时不可控。
- **二进制**：前 8 KB 含 NUL 或不是合法 UTF-8 即判为二进制，不读内容，回 `{ binary: true, sizeBytes, mime }`（同 ADR-0257 §5）。PDF、xlsx 走 `copy_to_computer`。
- **`desktop__copy_to_computer`**：单文件 25 MB，同一期上传（ADR-0257 §8）；超出回 `file_too_large`。

### 6. `desktop__list_files`

- 不带 `glob` 只列一层；带 `glob` 递归，最多 8 层。
- 单次最多返回 500 条，超出给 `truncated`；遍历预算 20,000 个条目或 2 秒，先到先停，同样标 `truncated`。
- 每条给 `{ path（相对授权根）, type: "file" | "dir" | "symlink", sizeBytes?, mtime? }`。
- 软链接不跟随，只标 `type: "symlink"`。
- 不进入 §2 硬拦目录；命中硬拦的条目照列，标 `blocked: true`，不给大小与时间——让模型知道别去读，只暴露名字。
- nlink > 1 的文件标 `hardlink: true`。

### 7. 错误码（补进 ADR-0261 §7）

| 码 | 何时 |
|---|---|
| `path_blocked` | 命中密钥硬拦（`reason: "secret"`）、根外且不在可授权区域（`"protected_location"`）、硬链接（`"hardlink"`）；不可确认，Always allow 不能覆盖 |
| `grant_unavailable` | 授权根被移动、删除或换成软链接，附 `{ dir }`；用户须在本机重选 |
| `file_too_large` | `read_file` 超过 10 MB，或 `copy_to_computer` 超过 25 MB，附 `{ sizeBytes, limitBytes }` |

B 档因金丝雀自检失败或 `sandbox-exec` 缺失而被关（ADR-0265 §5）时，模型侧回 `tier_unavailable { tier: "files" }`（ADR-0273 §1，原为 `capability_not_granted`）。

### 8. 待实测（不卡本决策）

| # | 测什么 | 影响 |
|---|---|---|
| S8 | Seatbelt `regex` 的大小写与 Unicode 规范化行为 | 只决定 profile 里那一道是否可靠；权威判定在 helper |
| S9 | firmlink 路径（`/System/Volumes/Data/Users/...`）能否绕过根判定 | helper 比较时固定用 `F_GETPATH`（不用 `_NOFIRMLINK`），测证即可 |
| S10 | `O_UNIQUE` 在真实用户目录里的误杀率（iCloud Drive、Time Machine、Photos 导出） | 误杀高再议，不改「不可确认」 |
| S11 | 授权根位于 iCloud Drive / CloudStorage 时，未下载的占位文件读法与 `(dev, ino)` 是否稳定 | 云盘目录的体验 |

## Consequences

- `apps/desktop`：main 新增可授权判定（纯函数 + 单测）、授权记录加 `(dev, ino)` 与「目录不可用」状态；硬拦清单作为一份随包数据，被 main、profile 生成、Swift helper 共用；helper 实现 §4–§6 的判定、上限与列目录预算。
- `contexts/bot`：`desktop` 包错误码加三条，`list_files` / `read_file` 结果形状加 `blocked` / `hardlink` / `binary` 字段与描述文案。
- C 档复用本 ADR 的硬拦清单与「不许授权的根」（ADR-0270 已引用）。
- 用户会遇到「文件在 `~/Library` 里读不到」「`node_modules` 里的文件读不到」；产品文案在设置与错误提示里讲清，改选子目录或用 iCloud Drive。

## Rejected Alternatives

- **根外路径直接拒**：聊天中途要用户去设置加目录，体验断；ADR-0263 已提供只在本机、有「允许一次」的确认通道。
- **硬链接走本机确认或降级给元数据**：确认窗说不清另一端在哪；降级没有实际用处，还多一条分支。
- **只按黑名单拒绝根（`/`、`~`、`~/Library` 与硬拦祖先）**：`/opt`、`/Applications`、`/private` 等都能被授权，范围由我们没想到的路径决定。
- **用 bookmark 跟随目录移动**：可读范围随文件系统操作静默变化，且需另行 spike。
- **硬拦清单进 KV、可远程追加**：多一个服务端控制本机可读范围的入口，违背 ADR-0262 §3 的方向；清单随发版收紧已足够。
- **每种拦截各一个错误码**：模型对三种情况的正确反应相同（别重试、告诉用户），一个码带 `reason` 足够。
- **硬拦条目在 `list_files` 里隐藏**：模型看不到会去猜着读，只暴露文件名的代价小。
