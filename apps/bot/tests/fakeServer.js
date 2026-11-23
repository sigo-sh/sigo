// cloudflare:test 用的 apps/server 替身：实现 `SessionRpc.verifySession` 契约（ADR-0188），并顶替推送 Queue 的消费者
//（SIGLA-1663）——收到的意图留在内存里，测试经 `pushedIntents()` 读出。
// 真入口由 apps/server 的 sessionRpc.integration.test.ts / pushDelivery.integration.test.ts 覆盖；这里固定 token → 身份。
import { WorkerEntrypoint } from "cloudflare:workers";

const SESSIONS = {
  // 交易审批投影（SIG-88，executionProjection.integration.test.ts）专用所有者：钱包 = anvil #8（私钥写在该用例里），独立 DO + 独立 master。
  ["Xe".repeat(21) + "X"]: {
    userId: "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e8e",
    walletAddress: "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f",
    sessionId: "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e81",
    client: "mobile",
  },
  // 集成测共享预热（tests/testing/integrationWarmup.ts，SIGLA-2321）专用所有者：每个测试文件开跑前打一次 `/me`，不与任何用例共用。
  ["i".repeat(43)]: {
    userId: "0f0f0f0f-0f0f-40f0-80f0-0f0f0f0f0f0f",
    walletAddress: "0x" + "0f".repeat(20),
    sessionId: "0f0f0f0f-0f0f-40f0-80f0-0f0f0f0f0f01",
    client: "web",
  },
  // 外部服务 connector（SIGLA-2391，connector.integration.test.ts）专用所有者：web 会话发起 Google 授权。
  ["G".repeat(43)]: {
    userId: "a9a9a9a9-a9a9-4a9a-8a9a-a9a9a9a9a9a9",
    walletAddress: "0x" + "a9".repeat(20),
    sessionId: "a9a9a9a9-a9a9-4a9a-8a9a-a9a9a9a9a9a1",
    client: "web",
  },
  // 对外写管线（SIGLA-2394，externalWrite.integration.test.ts）专用所有者：web 会话开写 / 答卡，同一所有者的 mobile 会话也能答卡。
  // Notion 远端 MCP（SIGLA-2399，notion.integration.test.ts）专用所有者：web 会话；`I` 是另一个所有者（CIMD 路径，注册结果按所有者分开）。
  ["H".repeat(43)]: {
    userId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1",
    walletAddress: "0x" + "a1".repeat(20),
    sessionId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a2",
    client: "web",
  },
  ["I".repeat(43)]: {
    userId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2",
    walletAddress: "0x" + "b2".repeat(20),
    sessionId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b3",
    client: "web",
  },
  // Google Drive（SIGLA-2401，drive.integration.test.ts）专用所有者：web 会话连 Drive / 开 Picker；`B` 是同一所有者的桌面会话。
  ["C".repeat(43)]: {
    userId: "c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4",
    walletAddress: "0x" + "c4".repeat(20),
    sessionId: "c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c1",
    client: "web",
  },
  // 收到邮件条件（SIGLA-2404，emailCondition.integration.test.ts）专用所有者：快进检查节拍，不与别的文件共用 DO。
  ["Ke".repeat(21) + "K"]: {
    userId: "3e3e3e3e-3e3e-4e3e-8e3e-3e3e3e3e3e3e",
    walletAddress: "0x" + "3e".repeat(20),
    sessionId: "3e3e3e3e-3e3e-4e3e-8e3e-3e3e3e3e3e31",
    client: "web",
  },
  // 日程临近条件（SIGLA-2403，calendarCondition.integration.test.ts）专用所有者：快进检查节拍，不与别的文件共用 DO。
  ["Kc".repeat(21) + "K"]: {
    userId: "3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c",
    walletAddress: "0x" + "3c".repeat(20),
    sessionId: "3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c31",
    client: "web",
  },
  // Gmail + 发布闸（SIGLA-2402，gmail.integration.test.ts）专用所有者。
  ["o".repeat(43)]: {
    userId: "6d6d6d6d-6d6d-4d6d-8d6d-6d6d6d6d6d6d",
    walletAddress: "0x" + "6d".repeat(20),
    sessionId: "6d6d6d6d-6d6d-4d6d-8d6d-6d6d6d6d6d61",
    client: "web",
  },
  ["B".repeat(43)]: {
    userId: "c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4",
    walletAddress: "0x" + "c4".repeat(20),
    sessionId: "c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c2",
    client: "desktop",
  },
  ["E".repeat(43)]: {
    userId: "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7",
    walletAddress: "0x" + "e7".repeat(20),
    sessionId: "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e1",
    client: "web",
  },
  // 所有者自加 MCP（SIGLA-2405）专用所有者：档位上限按权益快照判，不与别的文件共用 DO。
  ["Mc".repeat(21) + "M"]: {
    userId: "4d4d4d4d-4d4d-4d4d-8d4d-4d4d4d4d4d4d",
    walletAddress: "0x" + "4d".repeat(20),
    sessionId: "4d4d4d4d-4d4d-4d4d-8d4d-4d4d4d4d4d41",
    client: "web",
  },
  // 不可训练内容（SIGLA-2397）专用所有者：托管 / BYOK 来回切，不与别的文件共用 DO。
  ["Z".repeat(43)]: {
    userId: "2a2a2a2a-2a2a-4a2a-8a2a-2a2a2a2a2a2a",
    walletAddress: "0x" + "2a".repeat(20),
    sessionId: "2a2a2a2a-2a2a-4a2a-8a2a-2a2a2a2a2a21",
    client: "web",
  },
  // connector 内容留存与审计（SIGLA-2398，connectorRetention.integration.test.ts）专用所有者：过期 / 断开改写线程，不与别的文件共用 DO。
  ["D".repeat(43)]: {
    userId: "d8d8d8d8-d8d8-4d8d-8d8d-d8d8d8d8d8d8",
    walletAddress: "0x" + "d8".repeat(20),
    sessionId: "d8d8d8d8-d8d8-4d8d-8d8d-d8d8d8d8d8d1",
    client: "web",
  },
  ["J".repeat(43)]: {
    userId: "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7",
    walletAddress: "0x" + "e7".repeat(20),
    sessionId: "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e2",
    client: "mobile",
  },
  ["a".repeat(43)]: {
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    walletAddress: "0x" + "a".repeat(40),
    sessionId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa1",
    client: "mobile",
  },
  ["b".repeat(43)]: {
    userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    walletAddress: "0x" + "b".repeat(40),
    sessionId: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbb1",
    client: "mobile",
  },
  // BOB 的第二个会话（SIGLA-1906）：撤 BOB 主会话时它的连接不该受牵连。
  ["Bb".repeat(21) + "B"]: {
    userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    walletAddress: "0x" + "b".repeat(40),
    sessionId: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbb2",
    client: "mobile",
  },
  // 钱包 = `@sigla/bot/testing` 的 FAKE_MASTER_ADDRESS（私钥已知）：委托授权用例要真签 approveAgent（SIGLA-1827）。
  ["f".repeat(43)]: {
    userId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "ffffffff-ffff-4fff-ffff-fffffffffff1",
    client: "mobile",
  },
  // 同一所有者的 web / 桌面会话：资金写审批只认手机批准（SIG-186），这两端批准回 403 `PHONE_REQUIRED`。
  ["Ff".repeat(21) + "F"]: {
    userId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "ffffffff-ffff-4fff-ffff-fffffffffff2",
    client: "web",
  },
  ["Fd".repeat(21) + "F"]: {
    userId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "ffffffff-ffff-4fff-ffff-fffffffffff3",
    client: "desktop",
  },
  // Routine 自动写专用所有者（routineAutoTrade.integration.test.ts）：独立 DO + 独立 master 钱包（anvil #2，私钥写在该用例里）。
  // 与上面那把共用钱包时，别的测试文件重批同名 `sigla-bot` agent 会在 HL 替身名册里把它顶掉，全量并跑偶发「key 不认」。
  ["7".repeat(43)]: {
    userId: "77777777-7777-4777-8777-777777777777",
    walletAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    sessionId: "77777777-7777-4777-7777-777777777771",
    client: "mobile",
  },
  // Routine 视图（SIGLA-2014，ADR-0242 §11）专用所有者：闸内自动写 + 聊天污染，独立 DO + 独立 master 钱包（anvil #3，私钥写在该用例里），
  // 理由同上。
  ["r".repeat(43)]: {
    userId: "71717171-7171-4717-8717-717171717171",
    walletAddress: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    sessionId: "71717171-7171-4717-8717-717171717172",
    client: "mobile",
  },
  // strategy 实盘写入口专用所有者（strategyWriteRpc.integration.test.ts，SIGLA-2041）：独立 DO + 独立 master 钱包（anvil #5，
  // 私钥写在该用例里），理由同上。
  ["s".repeat(43)]: {
    userId: "52525252-5252-4525-8525-525252525252",
    walletAddress: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
    sessionId: "52525252-5252-4525-8525-525252525253",
    client: "mobile",
  },
  // 同一所有者（钱包私钥已知）的配对电脑会话：Web 发起委托授权、手机签完交回（SIGLA-1830）。
  // 独立所有者，免得与上面那位的委托状态互相串（DO 存储跨用例保留）。
  ["9".repeat(43)]: {
    userId: "99999999-9999-4999-8999-999999999999",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "99999999-9999-4999-9999-999999999991",
    client: "web",
  },
  ["8".repeat(43)]: {
    userId: "99999999-9999-4999-8999-999999999999",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "99999999-9999-4999-9999-999999999992",
    client: "mobile",
  },
  // 策略脚本 tool 专用所有者（strategyTools.integration.test.ts，SIGLA-1876）：独立 DO，不与别的文件的 bot / Routine 互相串。
  ["5".repeat(43)]: {
    userId: "55555555-5555-4555-8555-555555555555",
    walletAddress: "0x" + "5".repeat(40),
    sessionId: "55555555-5555-4555-5555-555555555551",
    client: "mobile",
  },
  // 同一所有者的 web 会话：开实盘的确认卡只能在手机上批准（SIGLA-2056）
  ["Q".repeat(43)]: {
    userId: "55555555-5555-4555-8555-555555555555",
    walletAddress: "0x" + "5".repeat(40),
    sessionId: "55555555-5555-4555-5555-555555555552",
    client: "web",
  },
  // web / desktop 会话（ADR-0202 / 0207）：浏览器直连 CORS 用例（SIGLA-1813）。
  ["c".repeat(43)]: {
    userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    walletAddress: "0x" + "c".repeat(40),
    sessionId: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
    client: "web",
  },
  // 模型接入 / 托管额度（SIGLA-1945）专用：独立所有者，不与别的测试文件共用额度桶。
  ["6".repeat(43)]: {
    userId: "66666666-6666-4666-8666-666666666666",
    walletAddress: "0x" + "6".repeat(40),
    sessionId: "66666666-6666-4666-8666-666666666661",
    client: "web",
  },
  // 起步额度（SIGLA-1947）专用：每个场景一位全新所有者（发放账本替身跨用例保留，同真库终身一次）。
  ["1".repeat(43)]: {
    userId: "11111111-1111-4111-8111-111111111111",
    walletAddress: "0x" + "1".repeat(40),
    sessionId: "11111111-1111-4111-8111-111111111112",
    client: "web",
  },
  ["2".repeat(43)]: {
    userId: "22222222-2222-4222-8222-222222222222",
    walletAddress: "0x" + "2".repeat(40),
    sessionId: "22222222-2222-4222-8222-222222222221",
    client: "web",
  },
  ["4".repeat(43)]: {
    userId: "44444444-4444-4444-8444-444444444444",
    walletAddress: "0x" + "4".repeat(40),
    sessionId: "44444444-4444-4444-8444-444444444441",
    client: "web",
  },
  ["3".repeat(43)]: {
    userId: "33333333-3333-4333-8333-333333333333",
    walletAddress: "0x" + "3".repeat(40),
    sessionId: "33333333-3333-4333-8333-333333333331",
    client: "web",
  },
  // 托管模式下的 Routine（SIGLA-1949）专用：独立所有者，额度桶与 Routine 当日账不与别的文件共用。
  ["0".repeat(43)]: {
    userId: "00000000-0000-4000-8000-000000000001",
    walletAddress: "0x" + "0".repeat(39) + "1",
    sessionId: "00000000-0000-4000-8000-000000000002",
    client: "web",
  },
  // 托管路由与档位（SIGLA-1950）专用：故障切换 / KV 路由 / wire 隐藏模型 / 按权益走高档候选，不与别的文件共用额度桶与权益快照。
  ["h".repeat(43)]: {
    userId: "12121212-1212-4121-8121-121212121212",
    walletAddress: "0x" + "12".repeat(20),
    sessionId: "12121212-1212-4121-8121-121212121213",
    client: "web",
  },
  // 托管熔断（SIGLA-1951）专用：熔断态下的聊天 / Routine / 模板，不与别的文件共用额度桶。
  ["k".repeat(43)]: {
    userId: "34343434-3434-4343-8343-343434343434",
    walletAddress: "0x" + "34".repeat(20),
    sessionId: "34343434-3434-4343-8343-343434343435",
    client: "web",
  },
  // 所有者存储硬上限（SIG-138，ADR-0328 §4）专用：打桩 databaseSize 只碰本所有者的 DO。
  ["x".repeat(43)]: {
    userId: "38383838-3838-4383-8383-383838383838",
    walletAddress: "0x" + "38".repeat(20),
    sessionId: "38383838-3838-4383-8383-383838383839",
    client: "mobile",
  },
  // 长对话（SIGLA-2004 起，ADR-0242）专用：longThread 套件跑上百个 Run，不与别的文件共用线程、额度桶与用量。
  ["l".repeat(43)]: {
    userId: "56565656-5656-4565-8565-565656565656",
    walletAddress: "0x" + "56".repeat(20),
    sessionId: "56565656-5656-4565-8565-565656565657",
    client: "mobile",
  },
  // 压缩的模型路由与记账（SIGLA-2008）专用：托管额度桶 / BYOK 凭证状态 / 用量不与别的文件共用。
  ["m".repeat(43)]: {
    userId: "78787878-7878-4787-8787-787878787878",
    walletAddress: "0x" + "78".repeat(20),
    sessionId: "78787878-7878-4787-8787-787878787879",
    client: "web",
  },
  // 压缩编排（SIGLA-2010）托管档专用：托管阈值 / 额度 ≤ 0 / 待办续跑，不与 longThread（BYOK）共用接入方式与线程。
  ["n".repeat(43)]: {
    userId: "90909090-9090-4909-8909-909090909090",
    walletAddress: "0x" + "90".repeat(20),
    sessionId: "90909090-9090-4909-8909-909090909091",
    client: "mobile",
  },
  // 云电脑连接代理与 restricted_content（SIGLA-2407，computerConnectorProxy.integration.test.ts）专用：web 会话连 Notion / Calendar，
  // 云电脑替身机器按所有者隔离。
  ["A".repeat(43)]: {
    userId: "a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a7",
    walletAddress: "0x" + "a7".repeat(20),
    sessionId: "a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a8",
    client: "web",
  },
  // 云电脑（SIGLA-2196，computer.integration.test.ts）专用：权益 `bot.computer` 按用例开关，不与别的文件共用权益快照。
  ["g".repeat(43)]: {
    userId: "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0",
    walletAddress: "0x" + "c0".repeat(20),
    sessionId: "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c1",
    client: "mobile",
  },
  // 云电脑待机与恢复（SIGLA-2199，computerStandby.integration.test.ts）专用：与上面分开，两个文件并行跑时替身机器不串。
  ["j".repeat(43)]: {
    userId: "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0",
    walletAddress: "0x" + "d0".repeat(20),
    sessionId: "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d1",
    client: "mobile",
  },
  // 云电脑文件工具（SIGLA-2200，computerFiles.integration.test.ts）专用：与上面两台分开，替身机器按所有者隔离。
  ["p".repeat(43)]: {
    userId: "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0",
    walletAddress: "0x" + "f0".repeat(20),
    sessionId: "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f1",
    client: "mobile",
  },
  // 云电脑计量（SIGLA-2201，computerMetering.integration.test.ts）专用：额度桶 / 结算账 / 替身机器不与别的文件共用。
  ["u".repeat(43)]: {
    userId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1",
    walletAddress: "0x" + "a1".repeat(20),
    sessionId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a2",
    client: "mobile",
  },
  // 云电脑熔断（SIGLA-2202，computerCircuit.integration.test.ts）专用：熔断标记 / 替身机器不与别的文件共用。
  ["v".repeat(43)]: {
    userId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2",
    walletAddress: "0x" + "b2".repeat(20),
    sessionId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b1",
    client: "mobile",
  },
  // 云电脑产物（SIGLA-2203，computerArtifact.integration.test.ts）专用：R2 对象 / 替身机器 / 每 Run 计数不与别的文件共用。
  ["w".repeat(43)]: {
    userId: "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3",
    walletAddress: "0x" + "c3".repeat(20),
    sessionId: "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c1",
    client: "mobile",
  },
  // 云电脑上传（SIGLA-2204，computerUpload.integration.test.ts）专用：R2 暂存 / 替身机器不与别的文件共用。
  ["q".repeat(43)]: {
    userId: "e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3",
    walletAddress: "0x" + "e3".repeat(20),
    sessionId: "e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e1",
    client: "mobile",
  },
  // 云电脑并发上限与 Stop（SIGLA-2205，computerConcurrency.integration.test.ts）专用：替身机器不与别的文件共用。
  ["y".repeat(43)]: {
    userId: "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4",
    walletAddress: "0x" + "d4".repeat(20),
    sessionId: "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d1",
    client: "mobile",
  },
  ["e".repeat(43)]: {
    userId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    walletAddress: "0x" + "e".repeat(40),
    sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
    client: "desktop",
  },
  // 桌面节点（SIGLA-2245，desktopNode.integration.test.ts）专用所有者：两条电脑会话（各接入一台，父会话分别撤销）+ 一条 web 会话
  //（enroll 只认 client = desktop）。
  // Telegram connector（SIGLA-2400，telegram.integration.test.ts）专用所有者：绑定 / webhook / 发消息不与别的文件共用 DO。
  ["F".repeat(43)]: {
    userId: "f6f6f6f6-f6f6-4f6f-8f6f-f6f6f6f6f6f6",
    walletAddress: "0x" + "f6".repeat(20),
    sessionId: "f6f6f6f6-f6f6-4f6f-8f6f-f6f6f6f6f6f1",
    client: "web",
  },
  ["T".repeat(43)]: {
    userId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5",
    walletAddress: "0x" + "d5".repeat(20),
    sessionId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d1",
    client: "desktop",
  },
  ["W".repeat(43)]: {
    userId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5",
    walletAddress: "0x" + "d5".repeat(20),
    sessionId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d2",
    client: "desktop",
  },
  ["X".repeat(43)]: {
    userId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5",
    walletAddress: "0x" + "d5".repeat(20),
    sessionId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d3",
    client: "web",
  },
  // 后台命令（SIGLA-2256）：独立所有者，免得与前台命令用例共享 DO 状态。
  ["K".repeat(43)]: {
    userId: "d6d6d6d6-d6d6-4d6d-8d6d-d6d6d6d6d6d6",
    walletAddress: "0x" + "d6".repeat(20),
    sessionId: "d6d6d6d6-d6d6-4d6d-8d6d-d6d6d6d6d6d1",
    client: "desktop",
  },
  ["L".repeat(43)]: {
    userId: "d6d6d6d6-d6d6-4d6d-8d6d-d6d6d6d6d6d6",
    walletAddress: "0x" + "d6".repeat(20),
    sessionId: "d6d6d6d6-d6d6-4d6d-8d6d-d6d6d6d6d6d3",
    client: "web",
  },
  // 复制到云电脑（SIGLA-2257，desktopCopy.integration.test.ts）：独立所有者，云电脑 / 节点状态不与别的文件共用。
  ["M".repeat(43)]: {
    userId: "d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7",
    walletAddress: "0x" + "d7".repeat(20),
    sessionId: "d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d1",
    client: "desktop",
  },
  ["N".repeat(43)]: {
    userId: "d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7",
    walletAddress: "0x" + "d7".repeat(20),
    sessionId: "d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d2",
    client: "web",
  },
  // 同一所有者的两部手机（SIGLA-2252 审批手机）：扫码钉住只认 client = mobile；各自的会话撤销联动删公钥。
  ["P".repeat(43)]: {
    userId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5",
    walletAddress: "0x" + "d5".repeat(20),
    sessionId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d4",
    client: "mobile",
  },
  ["Y".repeat(43)]: {
    userId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5",
    walletAddress: "0x" + "d5".repeat(20),
    sessionId: "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d6",
    client: "mobile",
  },
  // 留痕 / 审计 / 安全信号（SIGLA-2260，desktopAudit.integration.test.ts）专用所有者：一台电脑的 desktop 会话 + 一条 web 会话
  // （三端收紧要记 client）+ 一部手机（父会话结束联动）。审计事件不与其他文件混。
  ["S".repeat(43)]: {
    userId: "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f5",
    walletAddress: "0x" + "f5".repeat(20),
    sessionId: "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f1",
    client: "desktop",
  },
  ["R".repeat(43)]: {
    userId: "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f5",
    walletAddress: "0x" + "f5".repeat(20),
    sessionId: "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f2",
    client: "web",
  },
  ["U".repeat(43)]: {
    userId: "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f5",
    walletAddress: "0x" + "f5".repeat(20),
    sessionId: "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f4",
    client: "mobile",
  },
  // 云电脑重置与硬删（SIGLA-2206，computerReset.integration.test.ts）专用：client=web，审计里能断言「from web」。
  ["z".repeat(43)]: {
    userId: "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5",
    walletAddress: "0x" + "e5".repeat(20),
    sessionId: "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e1",
    client: "web",
  },
  // Routine 绑定电脑（SIGLA-2259，desktopRoutine.integration.test.ts）：Routine 自动写专用所有者（anvil #2）再挂一台电脑会话
  // 与一条 web 会话——委托授权用手机 7，电脑只用来 enroll / 连 WS。
  ["O".repeat(43)]: {
    userId: "77777777-7777-4777-8777-777777777777",
    walletAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    sessionId: "77777777-7777-4777-7777-777777777778",
    client: "desktop",
  },
  ["V".repeat(43)]: {
    userId: "77777777-7777-4777-8777-777777777777",
    walletAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    sessionId: "77777777-7777-4777-7777-777777777779",
    client: "web",
  },
  // Routine 入站 webhook（SIGLA-2439，routineWebhook.integration.test.ts）：独立所有者，web 会话。
  // 同一所有者的手机会话（SIG-91：Routine 交易授权的开与调高只认手机，routineWebhook.integration.test.ts）
  ["Tn".repeat(21) + "T"]: {
    userId: "9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b",
    walletAddress: "0x" + "9b".repeat(20),
    sessionId: "9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b92",
    client: "mobile",
  },
  ["t".repeat(43)]: {
    userId: "9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b",
    walletAddress: "0x" + "9b".repeat(20),
    sessionId: "9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b91",
    client: "web",
  },
  // webhook 限额与串行队列（SIGLA-2444，routineWebhookLimits.integration.test.ts）：独立所有者，突发层按所有者计数不互相挤。
  ["Wl".repeat(21) + "W"]: {
    userId: "4c4c4c4c-4c4c-4c4c-8c4c-4c4c4c4c4c4c",
    walletAddress: "0x" + "4c".repeat(20),
    sessionId: "4c4c4c4c-4c4c-4c4c-8c4c-4c4c4c4c4c41",
    client: "web",
  },
  // webhook 交易闸（SIGLA-2445，routineWebhookTradeGate.integration.test.ts）专用所有者：`Tg…` web 会话（建 Routine / 投来件 / 关调低自动下单），
  // `Tm…` 同一所有者的 mobile 会话（委托授权、调松交易策略、打开 webhook Routine 的自动下单）。
  ["Tg".repeat(21) + "T"]: {
    userId: "45454545-4545-4454-8454-454545454545",
    walletAddress: "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
    sessionId: "45454545-4545-4454-8454-454545454541",
    client: "web",
  },
  ["Tm".repeat(21) + "T"]: {
    userId: "45454545-4545-4454-8454-454545454545",
    walletAddress: "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
    sessionId: "45454545-4545-4454-8454-454545454542",
    client: "mobile",
  },
  // Channel v1 曳光弹（SIGLA-2467，channel.integration.test.ts）专用所有者：web 会话绑定 Telegram、开 topic 对话。
  ["Ch".repeat(21) + "C"]: {
    userId: "c8c8c8c8-c8c8-4c8c-8c8c-c8c8c8c8c8c8",
    walletAddress: "0x" + "c8".repeat(20),
    sessionId: "c8c8c8c8-c8c8-4c8c-8c8c-c8c8c8c8c8c1",
    client: "web",
  },
  // Channel 1:1（SIGLA-2473，channel.integration.test.ts）：第二个所有者，拿同一个 Telegram 账号来绑应被拒。
  ["Cd".repeat(21) + "D"]: {
    userId: "d9d9d9d9-d9d9-4d9d-8d9d-d9d9d9d9d9d9",
    walletAddress: "0x" + "d9".repeat(20),
    sessionId: "d9d9d9d9-d9d9-4d9d-8d9d-d9d9d9d9d9d1",
    client: "web",
  },
  // Telegram 审批（SIGLA-2471，channelApproval.integration.test.ts）：web 会话绑 Telegram，按钮批对外写；第二个所有者验「他人的审批」。
  ["Ta".repeat(21) + "E"]: {
    userId: "a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a4",
    walletAddress: "0x" + "a4".repeat(20),
    sessionId: "a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a1",
    client: "web",
  },
  ["Tf".repeat(21) + "F"]: {
    userId: "b3b3b3b3-b3b3-4b3b-8b3b-b3b3b3b3b3b3",
    walletAddress: "0x" + "b3".repeat(20),
    sessionId: "b3b3b3b3-b3b3-4b3b-8b3b-b3b3b3b3b3b1",
    client: "web",
  },
  // Telegram 入口过策略闸（SIG-80，telegram.integration.test.ts）专用所有者：独立 DO + 独立 master 钱包（anvil #7，私钥写在该用例里）。
  // `Ew…` web 会话（绑 Telegram、批准回 PHONE_REQUIRED），`Em…` 同一所有者的 mobile 会话（委托授权、调闸内自动档、批准执行）。
  ["Ew".repeat(21) + "E"]: {
    userId: "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e8e",
    walletAddress: "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955",
    sessionId: "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e81",
    client: "web",
  },
  ["Em".repeat(21) + "E"]: {
    userId: "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e8e",
    walletAddress: "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955",
    sessionId: "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e82",
    client: "mobile",
  },
};

/** 推送 Queue 收到的意图（同一 isolate 内跨测试累积，测试按 intentId / userId 过滤）。 */
const pushed = [];
const pushedTraces = [];
const traces = [];
/** 各账户的活跃 bot 推送订阅数（SIGLA-1664 休眠判定）；未设 = 1，`-1` = 推送栈没开（抛错）。 */
const botSubscriptions = new Map();
const revokedSessions = new Set();
/** 起步额度发放账本替身（BILLING_DB `allowance_grants`，SIGLA-1947）：key = `${userId}:${kind}`，跨用例保留（同真库永久保留）。 */
const grants = new Map();
/** 领取 RPC 不可达的账户（模拟 server / BILLING_DB 故障）。 */
const grantsUnavailable = new Set();
/** HL 账本里有过入金的账户（替身不打 HL，真判据由 apps/server 的集成测试覆盖）。 */
const deposited = new Set();
/** 下一次领取「落行后回执丢失」的账户。 */
const dropReceipts = new Set();
const STARTER_DAYS_MS = 7 * 86_400_000;
const unavailableSessions = new Set();
/** 各会话的 `verifySessionReference` 调用次数（SIGLA-1906：建连与每条消息的兜底复验）。 */
const referenceChecks = new Map();
/** 各账户随会话下发的权益（BILLING_DB `entitlements` 投影，ADR-0236 决策 13）；未设 = 不带（同真入口读 BILLING_DB 失败）。 */
const entitlements = new Map();
/** Leaderboard RPC 的替身结果（SIGLA-2109）：测试按需设；未设 = 空榜。 */
let traderLeaderboard = [];

/**
 * 契约外的字段（ADR-0319 §4 宽进）：替身的每个出参都多带它，模拟「server 先发、多了一个字段」——bot 经 `createRpcClient` 按
 * `sessionRpcContract` 宽松解析，剥掉不拒，全部用例照常通过即证明。
 */
const NEWER_SERVER_FIELD = { addedByNewerServer: "ignored-by-tolerant-reader" };

// 线上契约 = `@sigla/users/contract` 的 `sessionRpcContract`（SIG-73）：每个方法收一个对象入参。
export class SessionRpc extends WorkerEntrypoint {
  // 契约方法的末位都是调用方的 TraceCarrier（ADR-0317 §4，SIG-56）：记下来供测试断言 trace 贯穿（`lastTraceOf`）。
  async verifySession({ bearer }, trace) {
    traces.push({ method: "verifySession", trace });
    if (bearer === "d".repeat(43)) throw new Error("USER_DB_UNAVAILABLE");
    const session = SESSIONS[bearer];
    if (!session || revokedSessions.has(session.sessionId)) return null;
    const entitlement = entitlements.get(session.userId);
    return { ...session, ...NEWER_SERVER_FIELD, ...(entitlement ? { entitlement } : {}) };
  }

  /** 设 / 清某账户随会话下发的权益（null = 不带）。 */
  async setEntitlement(userId, entitlement) {
    if (entitlement) entitlements.set(userId, entitlement);
    else entitlements.delete(userId);
  }

  async verifySessionReference({ userId, sessionId }, _trace) {
    referenceChecks.set(sessionId, (referenceChecks.get(sessionId) ?? 0) + 1);
    if (unavailableSessions.has(sessionId)) throw new Error("USER_DB_UNAVAILABLE");
    return (
      Object.values(SESSIONS).some(
        (session) => session.userId === userId && session.sessionId === sessionId,
      ) && !revokedSessions.has(sessionId)
    );
  }

  /** 某会话累计被复验的次数：空闲连接不该增长（SIGLA-1906，ADR-0310）。 */
  async referenceChecksOf(sessionId) {
    return referenceChecks.get(sessionId) ?? 0;
  }

  async setSessionActive(sessionId, active) {
    if (active) revokedSessions.delete(sessionId);
    else revokedSessions.add(sessionId);
  }

  async setSessionVerificationAvailable(sessionId, available) {
    if (available) unavailableSessions.delete(sessionId);
    else unavailableSessions.add(sessionId);
  }

  async activeBotPushSubscriptions({ userId }, _trace) {
    const count = botSubscriptions.get(userId) ?? 1;
    if (count < 0) throw new Error("NOTIFICATIONS_UNAVAILABLE");
    return count;
  }

  /** Bot 读 Leaderboard（SIGLA-2109）：返回测试设定的榜单行（已按窗口 / 指标排好）。 */
  async readTraderLeaderboard(query, _trace) {
    if (traderLeaderboard === null) throw new Error("USER_DB_UNAVAILABLE");
    return traderLeaderboard
      .slice(0, query.limit)
      .map((entry) => ({ ...entry, ...NEWER_SERVER_FIELD }));
  }

  /** 测试专用：设定榜单 RPC 结果（null = 上游失败）。 */
  async setTraderLeaderboard(entries) {
    traderLeaderboard = entries;
  }

  // 幂等键 = 发放 id（同真实现）：同一 requestId 重试回 created = true；别的 requestId → 原记录、created = false。
  async claimStarterAllowance({ userId, requestId, amountOverrideUsd }, _trace) {
    if (grantsUnavailable.has(userId)) throw new Error("BILLING_DB_UNAVAILABLE");
    const existing = grants.get(`${userId}:starter`);
    if (existing)
      return { ...existing, ...NEWER_SERVER_FIELD, created: existing.grantId === requestId };
    const now = new Date();
    const grant = {
      grantId: requestId,
      kind: "starter",
      amountUsd: amountOverrideUsd ?? "0.5",
      startsAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + STARTER_DAYS_MS).toISOString(),
    };
    grants.set(`${userId}:starter`, grant);
    if (dropReceipts.delete(userId)) throw new Error("RECEIPT_LOST");
    return { ...grant, ...NEWER_SERVER_FIELD, created: true };
  }

  async claimStarterDepositBonus({ userId, requestId }, _trace) {
    if (grantsUnavailable.has(userId)) throw new Error("BILLING_DB_UNAVAILABLE");
    const existing = grants.get(`${userId}:starter_deposit_bonus`);
    if (existing) return { ...existing, created: existing.grantId === requestId };
    const starter = grants.get(`${userId}:starter`);
    const now = new Date();
    if (!starter || now.getTime() >= Date.parse(starter.expiresAt) || !deposited.has(userId)) {
      return null;
    }
    const grant = {
      grantId: requestId,
      kind: "starter_deposit_bonus",
      amountUsd: starter.amountUsd,
      startsAt: now.toISOString(),
      expiresAt: starter.expiresAt,
    };
    grants.set(`${userId}:starter_deposit_bonus`, grant);
    return { ...grant, created: true };
  }

  /** 测试专用：下一次基础起步额度领取落了行、但回执在路上丢了（抛错）。 */
  async dropNextStarterReceipt(userId) {
    dropReceipts.add(userId);
  }

  /** 测试专用：领取 RPC 可不可达。 */
  async setStarterGrantsAvailable(userId, available) {
    if (available) grantsUnavailable.delete(userId);
    else grantsUnavailable.add(userId);
  }

  /** 测试专用：该账户的 master 在 HL 有没有过入金。 */
  async setDeposited(userId, value) {
    if (value) deposited.add(userId);
    else deposited.delete(userId);
  }

  /** 测试专用：该账户在账本里的发放行。 */
  async starterGrantsOf(userId) {
    return ["starter", "starter_deposit_bonus"]
      .map((kind) => grants.get(`${userId}:${kind}`))
      .filter(Boolean);
  }

  /** 测试专用：设定某账户的活跃 bot 推送订阅数。 */
  async setBotSubscriptions(userId, count) {
    botSubscriptions.set(userId, count);
  }

  /** 测试专用：推送 Queue 收到的全部意图。 */
  async pushedIntents() {
    return pushed;
  }

  /** 测试专用：推送 Queue 收到的信封里的 `trace`（与 `pushedIntents` 同序）。 */
  async pushedTraces() {
    return pushedTraces;
  }

  /** 测试专用：某契约方法最近一次收到的 TraceCarrier。 */
  async lastTraceOf(method) {
    return traces.findLast((entry) => entry.method === method)?.trace ?? null;
  }
}

export default {
  fetch: () => new Response(null, { status: 404 }),
  async queue(batch) {
    // 生产方经 DO outbox 投信封 `{ id, topic, payload, trace }`（SIG-131）：留下意图本身。
    for (const message of batch.messages) {
      pushed.push(message.body.payload);
      pushedTraces.push(message.body.trace);
      message.ack();
    }
  },
};
