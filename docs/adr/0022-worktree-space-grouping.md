---
status: accepted
---

# 侧栏只列真实 Space：关联工作树 Space 缩进在首个主检出 Space 下，顺序写回共享布局

SIGO-195 要求 Sigo 的 Spaces 侧栏与 Herdr App、rodeo 共用同一份 `herdr-app` 布局。原来侧栏按 Space 里各窗格终端的 cwd 投票选仓库，再列出磁盘上的工作树：那些子行可能没有 Space，也点不开；同一个 Space 里主检出和关联工作树的终端混在一起时，仓库归属还会跳动。

## 决定

- **侧栏只渲染共享布局里的真实 Space**：每行都来自 `spaces[]`，点击即导航到它自己的标签和终端。磁盘上没有 Space 的工作树不再画成子行；打开已有工作树或创建新工作树由工作树入口完成（SIGO-199）。
- **按 Space 实际所在的检出归组**：环境用首个读得到当前目录的终端作为落点，没有时用 Space 的 `folder`，算出仓库（Git 公共目录 `commonDir`）和检出（`checkout`）。身份是「目标 core + `commonDir`」：不同机器、不同 core 的同路径检出、同名的独立仓库各有身份，不会互相归组。同一个落点也随布局读取返回（`places`），空名称 Space 的展示名和分支因此来自同一份投影（SIGO-195）。
- **关联工作树 Space 缩进在首个主检出 Space 下**：同一仓库里只要有一个 Space 落在主检出，所有落在该仓库关联工作树的 Space 都移到这个仓库**第一个**主检出 Space 的后面并缩进；其余主检出 Space 保持顶层，没有主检出 Space 时关联 Space 也留在顶层。顶层的相对顺序不变。规则逐条对应 Herdr App `defaults/mods/spaces/main.js` 的 `ordered()`（上游 `4eec498`）。
- **分支和落后数属于该检出**：Space 行显示 `checkout.branch`（分离 HEAD 时是短提交号）和 `checkout.behind`，不是主工作树的。终端换目录后环境重算投影，侧栏重新归组；Git 信息不可用时该行仍可打开。落后数只按本地跟踪引用算，不 fetch。
- **顺序写回共享布局，和 Herdr App 收敛**：侧栏把归组后的完整顺序经 `reorder-spaces` intent 一次写回文档（仍带版本 CAS）。只在文档顺序与归组结果不一致时写，且同一版本只试一次；另一端刚增删 Space 时服务器按过期处理，不写也不重试。Herdr App 用 `space.move` 逐个移动，两个实现算出的目标顺序相同，因此写一次后互不再改写。不增删、不改 Space 的其它字段，未知字段原样保留；rodeo 仍按同一批 Space ID 打开。
- **不聚合 agent 状态到侧栏**：磁盘工作树的旧状态点随子行一起移除；需要处理的终端仍在 Inbox 汇总，工作树的名字和分支继续出现在窗格副标题。

## 考虑过的方案

- **只在前端排序、不写回文档**：侧栏看起来正确，但 Herdr App 一打开就会把文档改成它的顺序，两个客户端对顺序的认知长期不一致。不采用。
- **继续列出磁盘工作树并标出哪些有 Space**：仍然要用户在无法打开的子行里辨认；父票明确要求侧栏只列可打开的 Space。不采用。
- **给 Space 绑定仓库或 worktree**：绑定关系会和终端真实位置不一致，终端 `cd` 之后无法自愈。不采用。
- **每个 Space 单独发 `move-space`（按 Herdr 的 1-based 下标）**：N 次 CAS 请求、冲突窗口更大，而且下标语义和 Sigo 的 `move-tab` 不一致。改为一次写完整顺序并校验 ID 集合。

## 后果

- 布局文档的 `spaces[]` 顺序会因打开 Sigo 而向归组结果收敛；每台在线客户端各写一次后会稳定。顺序本身是共享状态，用户无法在 Sigo 里手动拖拽 Space 改变它（Herdr App 的拖拽会被归组规则再次纠正）。
- `reorder-spaces` 是新增的线上 intent；旧环境不认时回 `unsupported_intent`，只影响排序写回，侧栏仍按归组顺序显示。
- 仓库投影新增 `commonDir` 和 `checkout`；`branch`/`head`/`behind` 保留为主工作树的值，旧消费者不受影响，Space 行改用 `checkout`。
- 关联工作树的落后数按检出分别计算并缓存；工作树很多时每个被显示的检出多一次只读 `git rev-list`。
- 落点完全不可用（终端已退出、Space 也没有 `folder`）时这一轮标为待定，客户端暂不写回顺序，等下一次读到再收敛。`folder` 指向已删除目录时按「已知不在 Git」处理，可能触发一次顺序改写；不逐个 `stat` folder，避免一个长期失效的 Space 永远拦住排序。
- 已被删除的工作树目录算不出仓库，Space 行只显示名称；Herdr App/rodeo 可能仍显示删除前缓存的分支，Sigo 不复制这份陈旧缓存。归组仍按首终端落点/folder 里的 `repo/.worktrees/<name>` 或 `repo.worktrees/<name>` 路径约定，缩进到已有的主检出 Space 下；只做展示归组，不据此伪造分支。首终端已离开 worktree（例如回到 home）时不按旧 folder 缩进。
