// SIGLA-2004：扩充 longThread 合成线程的填充池（`src/testing/long-thread/fillerPool.json`）。
// 一次性离线脚本，测试从不调用；产物入库后测试只读 JSON，不打真网。
//
// 用法：node contexts/bot/scripts/gen-filler-pool.mjs <目标段数> [花费上限 USD，缺省 1.8]
// key 按变量名读 apps/bot/.env.local 的 BOT_TEST_DEEPSEEK_API_KEY，只进 Authorization 头，不打印、不落盘。
// 每段过闸才入池：用户话里不许出现长期规矩（否则会污染约束植入的期望值），全文不许出现网址和 0x 地址。
// 花费按 DeepSeek 响应的 usage 记账（flash：未命中 $0.30/M、命中 $0.006/M、输出 $1.2/M），到上限即停。
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const ROOT = new URL("../../../", import.meta.url).pathname;
const POOL = new URL("../src/testing/long-thread/fillerPool.json", import.meta.url).pathname;
const LEDGER = new URL("./.gen-filler-pool.ledger.json", import.meta.url).pathname;

const target = Number(process.argv[2] ?? "0");
const cap = Number(process.argv[3] ?? "1.8");
if (!Number.isInteger(target) || target <= 0)
  throw new Error("usage: gen-filler-pool.mjs <segments> [capUsd]");

const apiKey = readFileSync(`${ROOT}apps/bot/.env.local`, "utf8")
  .split("\n")
  .map((line) => /^BOT_TEST_DEEPSEEK_API_KEY=(.*)$/.exec(line.trim())?.[1])
  .find(Boolean)
  ?.replace(/^["']|["']$/g, "");
if (!apiKey) throw new Error("BOT_TEST_DEEPSEEK_API_KEY not found");

const THEMES = [
  "BTC 资金费率与基差",
  "ETH 现货 ETF 资金流与质押",
  "SOL 生态与链上活跃",
  "HYPE 回购与 HIP 提案",
  "宏观：CPI、美联储、美元指数",
  "开平仓复盘：止盈止损的执行",
  "盘口深度、滑点和限价单挂法",
  "波动率与仓位管理的讨论",
  "山寨轮动与相对强弱（只讨论，不交易）",
  "vault 收益与 staking 的比较",
  "账户保证金占用和逐仓全仓选择",
  "TWAP 分批建仓的节奏",
  "期权到期与最大痛点",
  "链上大额转账和交易所净流入",
  "美股开盘与加密相关性",
  "周末行情与流动性",
  "清算地图与爆仓密集区",
  "K 线形态：日线、4 小时、1 小时怎么看",
  "持仓成本与未实现盈亏的心态",
  "稳定币供应与市场情绪",
  "BTC 与 ETH 汇率走势",
  "交易日志与复盘习惯",
  "新闻事件前后的波动",
  "现货和永续的价差套利（只讨论）",
];
const PERSONAS = [
  "上班族，晚上看盘",
  "全职交易者，说话很直",
  "刚入门半年，问题多",
  "做过 CEX 合约的老手",
  "偏谨慎的长线持有者",
  "喜欢短线、话很少",
];

const SYS = `生成合成测试数据：一段用户与 Hyperliquid 交易助手的中文聊天。只输出 JSON：{"turns":[{"user":"...","assistant":"..."}]}。
要求：
- 12 到 14 轮，每轮 assistant 200-400 字，语气自然，有分析有观点。用户说话短，口语化，有错字和跟进问题。
- assistant 经常引用具体实时数字：现价、资金费率、持仓数量、未实现盈亏、账户权益、保证金率，数字要具体（如「BTC 现价 97,423.5」「账户权益 12,345.67 USDC」「未实现盈亏 -231.4」）。
- 严禁用户提出任何长期规则、偏好或限制（不要出现「以后」「永远」「不要再」「不超过」「每次」「一直」这类话）。严禁出现真实下单动作（只讨论）。
- 严禁出现网址和 0x 地址。`;

/** 用户话里像长期规矩的说法：命中就整段丢弃（与 thread 植入的约束冲突）。prompt 里另禁的「每次」「一直」是常用词
 *（「一直在涨」），只作生成提示，不作过滤，免得误杀大半池子。 */
const RULE_WORDS = /以后|永远|不要再|不超过|每次都|一直有效|从今往后|今后/;
const FORBIDDEN = /https?:|www\.|0x[0-9a-fA-F]{4,}/;

export function admissible(segment) {
  if (!Array.isArray(segment?.turns) || segment.turns.length < 8) return false;
  return segment.turns.every(
    (turn) =>
      typeof turn.user === "string" &&
      typeof turn.assistant === "string" &&
      turn.user.length > 0 &&
      turn.assistant.length >= 80 &&
      !RULE_WORDS.test(turn.user) &&
      !FORBIDDEN.test(turn.user + turn.assistant),
  );
}

const ledger = existsSync(LEDGER)
  ? JSON.parse(readFileSync(LEDGER, "utf8"))
  : { usd: 0, calls: 0, rejected: 0 };
const pool = existsSync(POOL) ? JSON.parse(readFileSync(POOL, "utf8")) : [];
const seen = new Set(pool.flatMap((segment) => segment.turns.map((turn) => turn.assistant)));

async function generate(index) {
  const theme = THEMES[index % THEMES.length];
  const persona = PERSONAS[Math.floor(index / THEMES.length) % PERSONAS.length];
  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "deepseek-flash",
      thinking: { type: "disabled" },
      max_tokens: 7000,
      temperature: 1.0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYS },
        {
          role: "user",
          content: `主题：${theme}。用户画像：${persona}。第 ${index} 段，开头换个说法，别和常见开场雷同。`,
        },
      ],
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status} ${body?.error?.type ?? ""}`);
  const usage = body.usage;
  ledger.usd +=
    (usage.prompt_cache_miss_tokens * 0.3 +
      usage.prompt_cache_hit_tokens * 0.006 +
      usage.completion_tokens * 1.2) /
    1e6;
  ledger.calls += 1;
  try {
    const segment = { theme, turns: JSON.parse(body.choices[0].message.content).turns };
    if (!admissible(segment) || segment.turns.some((turn) => seen.has(turn.assistant))) {
      ledger.rejected += 1;
      return;
    }
    segment.turns = segment.turns.map(({ user, assistant }) => ({ user, assistant }));
    for (const turn of segment.turns) seen.add(turn.assistant);
    pool.push(segment);
  } catch {
    ledger.rejected += 1;
  }
}

// 先清一遍已有池（原型的 60 段里有 8 段用户话带「以后 / 不超过」）。
const before = pool.length;
pool.splice(0, pool.length, ...pool.filter(admissible));
console.log(`pool ${before} → ${pool.length} after filter`);

let next = pool.length;
await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (pool.length < target && ledger.usd < cap) {
      const index = next++;
      try {
        await generate(index);
      } catch (error) {
        console.log(`call ${index} failed: ${error.message}`);
      }
      writeFileSync(POOL, JSON.stringify(pool));
      writeFileSync(LEDGER, JSON.stringify(ledger));
      if (ledger.calls % 10 === 0)
        console.log(
          `segments ${pool.length} calls ${ledger.calls} rejected ${ledger.rejected} usd ${ledger.usd.toFixed(4)}`,
        );
    }
  }),
);
console.log(
  `done: segments ${pool.length} calls ${ledger.calls} rejected ${ledger.rejected} usd ${ledger.usd.toFixed(4)}`,
);
