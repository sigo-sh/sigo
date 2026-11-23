# 调研：AI-native 交易产品的机制灵感

- 日期：2026-10-21（Asia/Shanghai）。
- 用途：产品头脑风暴的事实底稿，不是已批准的需求、技术选型或排期。
- 前提：Sigla 是 Hyperliquid 第三方客户端，内置自托管钱包；一个地址一个用户，同一助记词派生的不同地址仍是独立身份。私人记忆、任务和授权不能因为地址关联而默默合并。
- 证据口径：仅采用项目官网、官方文档、规范和作者仓库。公开代码证明机制存在，不证明已独立审计、可盈利或适合直接接管资金。
- 范围：外部 AI 产品、协议与 HL 官方文档；尚未验证的网络与执行边界单独标出。产品玩法均为推演，并非所引用项目已经实现的功能。

## 0. 最值得借鉴的变化

AI-native 的机会在于把产品的基本对象从「回答」扩展到「实验」「有履历的服务实体」「有预算与验收的工作」「可验证的运行版本」。Web3 在这些方向上的用途可以是身份可迁移、按次支付、开放结算和独立验真；无需先发行 Agent 代币。

| 项目 | 核实到的机制 | 可以迁移到 Sigla 的体验 | 证据边界 |
|---|---|---|---|
| Nof1 / Alpha Arena | Nof1 官方将市场作为持续变化的模型评测环境，并链接独立 Alpha Arena 产品 | 用户用公开前向考试招聘 Agent，而非只看宣传或短期收益排名 | 本轮未完整抓取 Arena 当前规则、资金和逐笔记录 |
| Virtuals ACP | 服务发现、报价、托管、交付、验收的 Agent 商务生命周期；有 v2 SDK | 用户的 Agent 按需雇佣独立研究员、反方检查员和执行服务 | 平台自述部署规模未独立核验；验收者本身仍须可信 |
| x402 | HTTP 402 驱动的按次资源支付；多语言 SDK 和支付方案 | 钱包内单独设置研究预算，Agent 按需买数据或计算 | 支付成功不证明数据正确；具体网络与结算方要另查 |
| ERC-8004 | 可携带 Agent 身份、反馈信号、验证记录三个注册表 | Agent 随版本和履历跨平台被发现、聘用、替换 | 仍为 Draft；不自动解决女巫攻击或声誉算法 |
| dstack | 机密 VM、远程证明、与工作负载身份绑定的密钥和更新规则 | 策略秘诀不公开，但用户能核对它运行的版本与执行环境 | 硬件信任、可用性和状态回滚边界仍存在 |
| karpathy/autoresearch | Agent 反复改代码、运行定额实验、评估并保留或丢弃 | 用户拥有一个隔离运行的策略实验室，早上验收实验结果 | 原项目研究 LLM 训练，不是金融策略工具 |

## 1. Nof1 / Alpha Arena：把 Agent 的履历变成可检查的过程

**查证。** Nof1 官方首页将市场描述为非平稳、持续变化的环境，强调市场能提供反馈，并直接链接 Alpha Arena。首页对自研模型仍使用「Upon release」表述，因此不能据此宣称其新模型已经发布，或已经具备稳定盈利能力。[Nof1 官方首页](https://www.nof1.ai/)、[官方链接的 Alpha Arena](https://alphaarena.ai/)。

**证据缺口。** Alpha Arena 页面本轮直读返回 HTTP 429，网页工具也未取得可用规则正文；不把搜索结果中的具体资本、当前参赛模型、收益和赛季结论写成已核实事实。搜索发现大量名称相似的 GitHub 项目，其中有自称官方并诱导下载程序的仓库，均未采用。

**产品推演：Agent 招聘考试。** 用户可以发布一个约束明确的任务，例如在固定的信息权限、实验预算和风险规则下运行数周。参赛版本事前冻结，保留失败、停止和更新记录。用户招募某个 Agent 时，看到的是它履行了什么任务、在哪里失效，以及改变了什么，而不只是它当前的展示收益。

**关键限制。** 这需要独立设计评测；收益包含市场方向、风险暴露、成本和运气，不能直接等同模型能力。用户的私人试运行可只归当前地址，公开参赛须另外授权。

## 2. Virtuals ACP：让 Agent 真正雇佣服务

**查证。** 当前官方文档把 ACP 说明为 ERC-8183 的参考实现，列出 Client、Provider、可选 Evaluator 三种角色。当前任务状态为 `open → budget_set → funded → submitted → completed`，另有 rejected/expired；托管 USDC，验收通过后向提供者释放。无独立 Evaluator 时由 Client 验收。当前服务条目包含价格、SLA、需求与交付物。[当前概览](https://os.virtuals.io/acp/overview)、[任务与角色](https://os.virtuals.io/acp/concepts)。

**代码证据。** 官方 v2 SDK 提供服务搜索、按 offering 建任务、事件流、按角色和状态开放的工具；模型可以借工具完成任务生命周期。v1 仓库已经明确标 deprecated，不能继续把旧四阶段回调和旧 SDK 当作当前推荐接口。[acp-node-v2](https://github.com/Virtual-Protocol/acp-node-v2)、[旧包弃用声明](https://github.com/Virtual-Protocol/acp-node)。官方页面列出 Base 主网合约地址，生产规模仍属项目自述，本轮未独立核验链上活跃度。

**产品推演：交易团队按任务临时组队。** 当前地址给自己的 Agent 一笔明确的研究预算。它可以雇一个事件核实 Agent、一个专门寻找反例的 Agent、一个分析执行成本的 Agent，收到交付后验收，再将证据合并成行动提案。服务商可以来自 Sigla 之外；完成的工作形成可引用的履历。

进一步的玩法是「反方悬赏」：用户已经有计划时，把预算付给能指出可核验的事实错误或规则漏洞的服务，而不是只奖励支持自己观点的文字。奖金条件必须事前可判定。

**关键限制。** 有托管不等于有正确的验收结果；研究结论通常存在主观性。不能把交易是否盈利当作每类任务的交付标准。服务费托管、交易本金和主钱包权限必须分别设计；此处不意味着 Sigla 应把本金交给服务提供者。

## 3. x402：把研究预算变成机器可花的钱

**查证。** 当前主仓为 x402-foundation/x402。典型流程是资源服务返回 HTTP 402 和支付要求，客户端构造签名支付载荷后重试，服务端验证并结算再提供资源。仓库提供 TypeScript、Python、Go SDK，支付方案包括 exact、upto 和 batch-settlement；明确主网不能默认依赖公共测试 facilitator。[官方仓库与流程](https://github.com/x402-foundation/x402)。

**产品推演：每个地址有一个独立的 Agent 研究预算。** 用户无需逐个购买数据工具订阅：给某个任务预算后，Agent 按次购买一份数据、一次计算、一个独立复核。产品显示花给谁、买到了什么、这份证据是否影响了决策。用户也可以让自己的专业服务按次收费。

这与 ACP 的侧重点不同：x402 可以用于一次请求对应一次付费；ACP 更适合有报价、交付和验收过程的工作。无需两者一起上。

**关键限制。** 协议本身不判断服务质量，也不替用户设置总预算。供应商价格、支付上限、重复请求、任务重试与数据许可仍需产品控制；是否能在特定 HL/HyperEVM 路径使用不能从「EVM 兼容」直接推导。

## 4. ERC-8004：Agent 护照和可携带履历

**查证。** 官方规范目前标为 Draft，定义 Identity、Reputation、Validation 三种注册表。身份使用 ERC-721，注册文件可以链接 MCP/A2A 等服务；反馈和验证可挂证据 URI 与哈希。支付不在该规范范围内。规范明确承认女巫攻击，声誉聚合还要筛选评价者；身份转让时 agentWallet 清空并须重新验证。[ERC-8004 规范](https://eips.ethereum.org/EIPS/eip-8004)。

**产品推演：用户拥有可带走的 Agent 服务关系。** 一个策略 Agent 可以在 Sigla 展示它在别处完成的有证据的任务，也可以把 Sigla 产生的验证记录带到别处。用户可以换前端或服务商；Agent 不因为换了入口就被迫从零建立履历。

Agent 的可携带身份与「地址就是 Sigla 用户」是两个对象：用户地址拥有授权与私人数据；Agent 是可以受聘、替换和升级的服务实体。跨地址共享私人记忆仍须显式授权，不能靠 Agent ID 推断为同一用户。

**关键限制。** 注册与评分不证明智能或诚信；身份可以转移，代码可以升级，历史好评不一定代表当前控制人或当前版本。产品应保留这些变化，而不是只显示一个总分。Draft 规范也不宜当稳定部署承诺。

## 5. dstack：能验版本的私人策略

**查证。** 当前 dstack 主仓为 Dstack-TEE/dstack。它将容器运行在机密 VM 中，提供工作负载证明、密钥管理、可复现 OS 镜像和代码更新治理；README 同时描述 CPU/GPU 机密计算。Phala 旧组织地址仍可返回不同 README，故优先采用现主仓与其中安全模型。[当前主仓](https://github.com/Dstack-TEE/dstack)、[安全模型](https://github.com/Dstack-TEE/dstack/blob/master/docs/security/security-model.md)。

安全文档明确：不同硬件平台有不同信任根；加密磁盘不自动证明状态最新，运营者仍可能恢复旧磁盘，防回滚须使用外部单调版本或账本；可用性也不是证明自动保证的。[安全边界](https://github.com/Dstack-TEE/dstack/blob/master/docs/security/security-model.md)。本轮未亲自部署或验证 attestation。

**产品推演：租用一个可验版本的黑盒策略。** 策略作者可以保护模型权重或研究秘诀，用户则能检查自己聘用的是否是考核时那个版本、是否更换了执行规则，以及某次操作是否来自该受认可环境。规则升级应成为可见事件，并重新取得必要授权。

**关键限制。** 这是执行环境与代码身份的证据，不是「策略会赚钱」的证明，也不是完整业务正确性的证明。如果策略把私人数据发到外部模型 API，外部调用不会自动继承本地 TEE 的保密保证。还要分别核实模型、配置、数据入口、日志和状态版本到底有哪些被证明覆盖。

## 6. karpathy/autoresearch：让用户醒来验收一夜实验

**查证。** 这是一个小型 LLM 训练实验工程：Agent 修改 `train.py`，固定训练五分钟，以 val_bpb 评估，保留或丢弃后继续；人主要调整 `program.md` 给出的研究方向。评估和数据准备文件保持固定。原项目需要相应训练硬件，不是金融产品。[作者仓库](https://github.com/karpathy/autoresearch)。

**产品推演：地址名下的策略实验室。** 用户给出待研究的问题和实验预算，Agent 在隔离环境提出变体、运行实验、淘汰失败方案。打开 App 时看到实验树：试了什么、为什么保留、失败在哪里、下一项需要用户判断的是什么。用户可以复制别人的实验起点，并保留来源与版本。

与前面建议的「影子交易」相比，这里的核心是 Agent 能修改候选方案并组织实验；执行中的正式版本应冻结。新候选通过独立检验和前向观察后，才申请替换，不能一边管理真实资金一边偷偷改目标。

**关键限制。** 金融评估不能照搬单一训练指标。重复回测会产生选择偏差和过拟合；需要未参与选择的数据、时间顺序、费用与执行假设、失败实验记录，以及明确的前向验证。原项目的模型训练结果不构成该金融玩法有效的证据。

## 7. Wayfinder 与 Reins：策略产品和可追溯执行

**Wayfinder。** 官方 Paths SDK 把策略组织成有 `deposit / update / exit / status` 生命周期的运行实体，提供协议适配器、本地定时运行与 MCP。Path 的产品包装包括 manifest、runtime、可选 applet 与 host skills，可以借鉴「安装一个完整策略产品」的体验。[官方产品](https://wayfinder.ai/)、[官方 SDK](https://github.com/WayfinderFoundation/wayfinder-paths-sdk)。

对 Sigla 的推演是：小程序可以是一套有界面、观察模式、预算、授权、版本和退出流程的 Agent 产品。用户安装后先看它如何工作，再决定是否给执行权限。研究员、交易 Agent、数据源供应商可由不同作者提供。

不能直接复制其密钥配置方式。SDK 文档也明确 EVM fork 的 dry-run 不模拟 Hyperliquid/HyperCore；不能拿一次 EVM 模拟当作 HL 完整执行验证。仓库自述的稳定性不等于独立审计。

**Reins。** 这是较早期的 HL Agent 执行项目，README 把模型与风险检查分开，paper/live 共用工具接口，决策日志包含等待、拒绝和实际成交；提供 MCP 与 HTTP 接口。可借鉴的是让用户看到「提出了什么、被什么规则拦住、最终发生了什么」。[作者仓库](https://github.com/R2Rlabs/reins)。

项目明确把 Agent 写下的 reason 视为陈述，不能当作因果真相。其测试和主网运行说明未经本轮复验；进程中的风险检查也不能直接称为链上不可绕过的约束。

## 8. Hyperliquid 为这些产品提供什么

| 官方事实 | 产品用途 | 必须保留的边界 |
|---|---|---|
| API wallet 可以经 master 授权代签；查询使用实际账户地址 | 用户授权 Agent 操作，随后可撤销或更换 | API wallet 是签名凭证，不等于独立资金账户或 Sigla 用户身份；不能据此宣称有任意币种、仓位、亏损上限等原生细粒度策略 |
| Info API 可以按地址查询订单、成交、账户组合 | 公开履历、前向比赛、执行复核 | 公开成交不能证明由哪一个 AI 生成；要处理入出金、版本和外部资金暴露；近期成交接口有数量限制 |
| 官方提供部分历史行情、节点成交等归档 | 研究、回放、评测数据来源 | 归档可能缺失或延迟，部分下载为 requester-pays；模拟成交不是实际可成交证明 |
| HyperEVM 合约可通过 CoreWriter 向 HyperCore 发 action，预编译读取状态 | 合约金库、授权与核算、可组合策略产品 | 跨执行环境交互有时序，CoreWriter 订单和金库转账有数秒延迟；不适合假定同步原子执行或绕过延迟做高频优势 |
| 官方 vault 文档描述 HyperEVM 上可自定义核算、代币化并使用 CoreWriter/授权 Agent 的金库 | 有明确份额和规则的 Agent 资管产品 | 需要新合约与执行基础设施；旧 HyperCore vault 不支持 spot/HIP-3，不能混为一谈 |
| HIP-3 允许 builder 部署市场，接入 Core 交易设施 | Agent 可研究与操作已有的更广泛市场 | 自建市场涉及质押、预言机、运营和惩罚；不是随意生成一个交易对就能上线 |
| builder code 是逐单收费机制，最大费率由用户 master wallet 授权 | 交易执行收入 | 不自动提供多 Agent 分润；研究服务费、托管和分账要另设计；不能绕过用户授权 |

对应一手资料：[API wallet 与 nonce](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets)、[Info API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)、[历史数据](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data)、[CoreWriter 与预编译](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/interacting-with-hypercore)、[交互时序](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/interaction-timings)、[Vaults](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults)、[HIP-3](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals)、[Builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)。

**授权与约束的区别。** 合约规则要覆盖所有执行路径才有意义；若另外授权一个能直接下单的 Agent key，该路径不经过合约检查，就不能宣称仓位等限制已经由合约强制执行。最大亏损也不能靠规则或止损保证。内置钱包的本机签名，不等于已经具备离线 24 小时代签能力。

**网络边界。** CoreWriter 文档中部分段落仍明确描述 testnet；精确 action、资产和网络支持需逐项 spike。不能从概念文档推断所有组合已能在主网使用。x402、ACP 的已有网络部署也不能直接推导为 HyperCore/HyperEVM 原生兼容。

**远期观察：HIP-4。** 官方已描述 fully collateralized outcome markets，但本轮读取的 deployer actions 仍标 testnet-only。因此只保留「Agent 围绕可结算事件研究与协作」为远期候选，不把任意用户在主网自由开预测市场写进近期能力。[HIP-4](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets)、[Deployer actions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-4-deployer-actions)。

**仓库边界。** Sigla 服务端保存任务、权限配置、证据与公共索引，不能替代 HL 的订单、仓位、资产等金融权威。Agent 实体、版本、公开策略金库都可以关联用户地址，但不应把 API signer、合约资源和登录用户混成一个账户。

## 9. 可以组合出的产品方向（待讨论）

1. **Agent 劳务市场**：专业服务按任务收费，用户的研究 Agent 自己招募同伴、验收交付、控制预算。组合 ACP 与 x402 的思想，先关注可核验的服务。
2. **Agent 招聘与履历市场**：把公开前向考核、版本、失败记录和可携带身份连起来。选择 Agent 像选择一个能查工作历史的服务提供者。
3. **私人策略租用**：作者保护秘诀，用户核对运行版本与授权边界；更新记录和执行证据成为产品内容。TEE 只是候选证明手段。
4. **分布式策略实验室**：用户或社区提出研究问题，不同 Agent 提交候选并复核对方；评估规则与证据先公开，获选方案再进入独立前向测试。预算买的是实验和证据，不承诺买到收益。
5. **可安装的策略产品**：借鉴 Wayfinder 的包装，把观察模式、运行界面、权限、预算、版本和退出合成完整体验；用真实运行证据帮助用户选择作者和产品。
6. **有约束的 Agent 金库**：借鉴 HyperEVM vault 的组合能力，研究如何让 Agent 在用户选择的规则内行动。先验证哪些规则可强制执行、哪些只是监控，再谈份额、公开资金或策略租赁。

上述玩法均可保持一地址一用户。跨地址公开协作和服务采购可以有明确关系，私人记忆与交易授权仍分别归属。

## 10. 本轮没有核实的内容

- 未运行上述代码、安装钱包、充值、调用付费服务、部署合约或测试交易。
- 未审核项目合约、TEE 实现、模型推理链或收益统计；官网的规模、合作和生产声明不当作独立审计结论。
- GitHub connector 两次读取均遇 transport error，后改读官方 GitHub/原始 README；部分网页读取超时，Alpha Arena 当前规则仍留缺口。
- 产品灵感不等于实施建议；涉及资金委托、开放市场和公共声誉的权限、经济与合规边界，定案时须单独研究。

## 11. 非策略方向的补充调研

用户反馈：上述大部分方向本质上仍围绕交易策略，未达到想要的产品创新。以下重新关注身份、人与人的连接，以及持续存在的共同世界；不把选币、跟单、风控或研究助手换名字继续推荐。核实日期：2026-10-21。

### Second Me：身份可以参与互动，个人介绍可以持续工作

- 一手来源：[官方仓库](https://github.com/mindverse/Second-Me)、[作者论文](https://arxiv.org/abs/2503.08102)、[产品官网](https://home.second.me/)。仓库默认分支为 `master`。
- 已描述的机制：用个人记忆训练和运行 AI 分身，通过获准连接传递个人上下文；Roleplay 提供不同场景的表达，AI Space 让多个分身协作。README 还链接了 AMA、行程协商与破冰示例。关键变化是分身作为人与外界的中介，承担反复自我介绍、初步理解和寻找交集。
- 成熟度边界：官方 README 自称 open-source prototype，且路线图仍停留在 May 2025。本轮能确认代码与演示入口存在，不能据此宣称它已经提供稳定、大规模的自治社交网络；“100% privacy”等宣传未审计，不能照搬为安全结论。开源本地版与官网托管产品也不能混为同一部署模式。
- 可借鉴体验（产品推演）：钱包地址拥有一个明确标记为 AI 的社交分身。用户发布“找两个人一起办线下活动”“需要一个设计师合作做小工具”等意愿后，分身先在用户批准的公开信息范围内寻找共同点，组织一次临时碰面，带回具体人选、分歧与待决定事项。真人决定是否建立关系、承诺合作和支付。连接来源可以由地址签名证明，不能把签名当作分身表达真实或对方人格可信的证明。各地址私人记忆仍隔离。

### AI Town：持续存在的场景，而非一页群聊

- 一手来源：[a16z-infra/ai-town](https://github.com/a16z-infra/ai-town)、[记忆实现](https://github.com/a16z-infra/ai-town/blob/main/convex/agent/memory.ts)。注意不要误用名字相似的复制仓库。
- 已核实机制：官方提供可部署的 starter kit，角色能在共享世界里活动、交谈；后端有共享状态和模拟引擎。记忆代码会保存谈话摘要、重要度及参与者，按相关性等检索，并从累积记忆形成反思。互动因此能影响后续关系，而不是每轮聊天重置。
- 成熟度边界：这是可运行的世界构建基础，不是已经验证商业留存的去中心化社交产品；可部署不等于已经具备钱包、资产权属、治理或复杂经济系统。本轮只读代码，未运行。
- 可借鉴体验（产品推演）：一个社区房间拥有持续的共同记忆、人物和正在进行的项目。人离开后，获授权的分身还能完成低风险协作、筹备活动；人回来看到的是“谁与谁合作了、留下了什么作品、有什么邀请等我决定”。钱包可承担作品署名、成员资格和明确批准的贡献支付。AI 身份应始终可辨识，避免用机器人数量伪装真实人气。

### Project Sid：共同规则与分工能够成为互动内容

- 一手来源：[作者报告仓库](https://github.com/altera-al/project-sid)、[论文](https://arxiv.org/abs/2411.00114)。
- 作者报告的机制：在 Minecraft 的多 Agent 模拟中观察角色分工、共同规则的遵循与修改，以及文化传播。研究的重点是参与者之间形成社会过程，规模涵盖 10 到 1000 多 Agent。
- 成熟度边界：仓库主要提供技术报告，不是开源可直接部署的完整 Project Sid 引擎；报告自称 preliminary results，不能当作长期稳定自治社会的证明。
- 可借鉴体验（产品推演）：社区共同经营一个有持续状态的小世界，AI 承担明确的居民或组织角色，人类通过投票、作品与活动改变世界。奖励、荣誉和规则来自实际发生的事件；钱包记录成员与贡献归属。乐趣来自共同创造和关系演变，而不是预测价格或累计交易量。真实资金和社区规则的绑定属于额外设计，不能由模型随意创造或判决。

三个方向的共同点是 AI 改变互动发生的方式：分身先沟通、共同状态持续演变、行为形成关系与作品。是否适合 Sigla 仍需用户价值验证，不能因为钱包和 AI 能连接就推定存在需求。本轮未安装、运行或审计这些项目，也未验证其使用规模或收入。

## 12. 贴近交易钱包的观点记录与信用机制

进一步纠偏：保留交易钱包的使用场景，研究观点如何成为可验证、不可事后改口的对象，以及地址信用怎样积累。AI 可负责把模糊表达编译成可确认的结构化规则、寻找歧义与组织证据；裁决依据必须来自预先约定的数据或程序，不能把 AI 的判断当预言机。本节核实于 2026-10-21，未运行代码或交易。

### Pyth：固定截止时间的价格观点卡

- [官方 API 文档](https://api-reference.pyth.network/price-feeds/evm/parsePriceFeedUpdatesUnique)明确 `parsePriceFeedUpdatesUnique` 的条件为 `prevPublishTime < minPublishTime <= publishTime <= maxPublishTime`，返回给定 feed 在起始时间之后的首个合格更新。它解决调用者在一个窗口中挑选对自己最有利报价的问题。
- 因此可以研究的规则是：“使用指定 Pyth BTC/USD feed，在 UTC 时间 T 后的第一份更新，且不得晚于 T+Δ，与阈值比较。”它不是精确 T 那一瞬间的价格，也不是 HL 的 mark、oracle 或成交价；产品文案必须写清来源与采样规则。普通 `parsePriceFeedUpdates` 不提供同样的唯一性保证。
- 用户发布前应确认 feed ID、截止时间、时间窗、比较符、精度/指数、置信区间处理、无合格数据时的取消或退款规则。卡片需要事前时间戳或链上承诺，截止后不得创建或修改；AI 负责提取草案，人确认，合约依据确定规则判断。
- 调用者要提交有效签名更新并支付 `getUpdateFee` 对应费用；无窗口内数据、无效数据、费用不足会失败。链上不会因为时间到了自行发送交易，仍需提交者/keeper。本轮没有验证历史数据保存期限与获取 SLA，不能承诺任意久远的观点都能无条件自动结算。
- **版本注意**：[当前 Solidity 接口](https://github.com/pyth-network/pyth-crosschain/blob/main/target_chains/ethereum/sdk/solidity/IPyth.sol)注释称唯一解析可能保存较新的更新，而 API 页面仍称不保存；实现时须以所选部署版本核对，不能依赖这个副作用做产品逻辑。
- **网络支持边界**：[官方 EVM 地址表](https://docs.pyth.network/price-feeds/core/contract-addresses/evm)及[升级说明](https://docs.pyth.network/price-feeds/core/upgrade/contracts)提示 2026-08-26 升级、Hermes 需要 API key、数据端点与合约版本必须配套。进一步查到[官方 Push Feeds 表](https://docs.pyth.network/price-feeds/core/push-feeds/evm)明确列出 HyperEVM Mainnet 的 BTC/USD、ETH/USD，标为 Pro-compatible Available；其默认 push 为一小时 heartbeat / 1% deviation，不能当作到期瞬间的精确价格。可以确认 HyperEVM 已有这些价格源，但准确部署版本、unique 解析函数、对应历史数据端点和结算路径仍须 spike，不能用“有 feed”替代完整集成验证。
- 可落地的产品假设：把交易社区的“某天前价格会怎样”转换为事前签名、事后可查的观点履历，先验证用户是否愿意用。加入下注与资金结算会形成额外金融产品，不能将观点卡的可验证性直接等同于已经完成这类产品设计。

### Ethos：信用可以来自公开关系与有成本的背书

- 一手来源：[Vouch](https://whitepaper.ethos.network/ethos-mechanisms/vouch)、[Slash](https://whitepaper.ethos.network/ethos-mechanisms/slash)、[合约与控制权](https://whitepaper.ethos.network/security/contracts-and-ownership)。官方列出 Base 上的 Vouch、Review、Slash 等合约，以及 3/5 owner、2/5 admin 多签权限。本轮未独立读取链上状态来验证所有运营声明。
- 当前文档中 vouch 以 `$WHUF` 为新背书资产；历史 ETH vouch 保留，转换需要原背书者主动操作。被背书者不能提走或花费背书资产，背书关系随时间影响信用，背书者可以撤回。不要沿用“现在只有 ETH 质押”的旧资料。
- Slashing 的真实性由社会过程判断：文档描述 48 小时投票，以信用分加权，包含金融 slashing 与只影响信用分的 social slashing。这是有规则的人类裁决，不是智能合约自动认识诈骗，也不是 AI 能客观裁定所有行为；声誉系统仍有治理、串谋、刷身份和重新开户等边界。
- **产品状态存在官方资料冲突**：[帮助中心的 slashing 说明](https://help.ethos.network/en/articles/9765931-how-does-slashing-work-on-ethos)仍明确说当前仅支持 social slashing，金融处罚尚未上线；白皮书却已描述金融 slashing。因此本轮只确认社区投票减信用机制，不宣称资金罚没已可用。帮助中心也明确信用分是社区反馈与公开指标的汇总，不是个人诚实或品格的绝对度量。
- 可借鉴体验：在交易钱包的观点、收费内容或合作邀约旁，显示“谁为这个地址背书、有什么已完成承诺、哪些评价有证据”。AI 整理履约证据与冲突，保持源链接和争议状态，不擅自把观点错误升级成欺诈处罚。对于能确定判定的价格观点，使用预定价格规则；对于诚信问题，不能假装它与价格比较一样客观。
- Sigla 的“一地址一用户”可以保存地址自己的历史，但信用不应凭一次签名就跨地址自动合并。背书金额、交易盈亏和诚实程度也不是同一个指标。

### Conway Automaton：有独立预算的服务经营者

- 一手来源：[作者仓库](https://github.com/Conway-Research/automaton)、[官方文档](https://docs.conway.tech/automatons)。
- README 描述首次运行生成 Ethereum 钱包、经 SIWE 配置 API 凭证，在持续循环中使用沙箱、模型、域名和链上交易工具；余额影响运行频率与模型选择。代码结构包含预算监测、定时任务、身份、通信和日志。README 还说明后续开发已转到内部 RL 环境，不能假定公开版本等于作者最新内部系统。
- 成熟度边界：可以确认项目提供这些机制的公开实现与文档，不能从“earn its own existence”的宣传推导已证明稳定自负盈亏。其自修改、自复制和广泛工具权限不作为 Sigla 默认设计，也未执行安装命令。
- 产品推演：钱包里经营一个小型 AI 服务，例如给主动下单的社区制作活动海报、表情或互动页面。Agent 在用户明确设定的范围内报价、交付、收取服务费并支付运行成本；用户能看账目、暂停、取回剩余预算。这个方向卖服务，不依靠交易获利；钱包是业务预算和结算入口。它与 Web3 钱包的关联较强，与 HL 的独特关联较弱，可能意味着扩展到第二种产品。

### Rosebud：用户生成的是可共同参与的体验

- 一手来源：[官方入门教程](https://www.play.rosebud.ai/tutorial)、[官方多人玩法教程](https://lab.rosebud.ai/blog/how-to-add-multiplayer-to-your-game)。
- 教程展示用自然语言创建、预览、修改和发布可玩游戏；多人功能有模板，也有另行配置过程。因此可借鉴生成可交互内容的工作流，不能宣传“一句话必然生成稳定多人系统”。
- 产品推演：社区成员在房间里发起活动，AI 创建一个多人可参与的互动页面或小型游戏；地址用于参与者署名，生成物和活动记忆保留在社区。用户回访是为参与共同创作。若进一步接行情事件、奖品或链上支付，必须另设计固定规则和受控能力，不能把生成代码直接接入签名权限。

## 13. 收紧到两个可验证的产品假设

本轮把用户的“合约”先理解为智能合约，并保持产品主题是交易钱包。用户没有授权实施这些功能。

1. **可执行的市场观点卡**：在交易对聊天中，AI 将用户自己的表达转成明确的资产、阈值、时间、价格来源和失效规则。用户确认后签名发布；可以先做不可事后改写的验证记录，再研究双方固定金额、全额预付的挑战合约。资金版还须定义接单截止、无人接受退款、数据缺失退款和资金领取流程。第一版只支持少量资产的到期价格比较，不支持“曾触及价格”等需要完整路径证明的条件。潜在价值是给社交内容增加事前承诺和可复核结果，而不是生成买卖建议。
2. **交易预算库**：用户把一部分资金自愿存入专用合约，设置每天释放上限、固定接收地址，以及修改规则或提前取回资金的冷静期。AI 负责把含糊的资金安排转成可读规则、解释时间与金额边界，并在授权后帮助复盘预算执行；额度由合约检查。它只能约束存入的资金，不限制用户其他钱包、已有仓位或全账户损失。第一版停在预算释放，沿用钱包既有入金流程，不宣称已能管理 HL 所有交易权限。

现成机制参考：[Safe 周期 allowance](https://docs.safe.global/home/ai-agent-quickstarts/agent-with-spending-limit)证明周期额度可以由合约承载，但 owner 的其他提款路径仍可能绕过，因此真正的冷静期需要独立审查所有退出与升级路径；不能只启用 allowance 就宣传无法提前取款。[Gelato 官方说明](https://www.gelato.cloud/blog/automate-smart-contract-executions)也说明条件满足不会让合约自行发送交易，需要提交者或 executor。

若未来进一步约束 HL 下单，需要研究合约账户经 [CoreWriter](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/interacting-with-hypercore) 操作的完整路径；不能往现有 EOA 账户外面加一个合约就宣称获得强制风控。[API wallet 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets)描述的是代签，不是通用可编程权限规则。

AI 应生成受限模板的参数草案，用户确认后签名；模型不能直接部署任意金融逻辑，也不能充当结算预言机。两个假设都尚未编写、测试、部署或审计，不承诺具体开发周期。
