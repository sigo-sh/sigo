/**
 * gameScoreboard —— 赛事卡上「比分」与「赛程进度」两串的**白名单解析**（PRD D8）。
 *
 * `score` / `period` 是上游**无契约的展示串、按 sport 异构**（gamma 文档不描述其格式），ACL 原样透传。
 * 实测形态：
 *
 * | sport   | `score`            | `period`   |
 * |---------|--------------------|------------|
 * | esports | `000-000\|2-1\|Bo3` | `3/3`      |
 * | mlb     | `0-0`              | `Top 1st`  |
 * | 网球    | `6-2, 5-7, 0-4`    | `S3`       |
 *
 * 🔴 **只解析已实测的形态，未命中一律返回 null**（卡上少一列，不猜）。否决「取串里最后一组 `\d+-\d+`」
 * 的通用解析：印错比分与印错价格同级——白名单的降级是「少一列」，通用解析的降级是「印了个错数字且
 * 没有红灯」。
 *
 * 纯函数、React-free（domain 铁律）；没有独立的对外出口，行为由 `predictionCard` 的投影测试观察
 * （PRD Testing Decisions「缝越少越好」）。
 */

/**
 * esports 三段式 `"000-000|1-0|Bo3"`。🔴 取的是**中段**——首段是回合分（`000-000`）、末段是赛制
 * （`Bo3`），中段才是官网卡上印的那个局分（实测 `cs2-tl1-9ine` 卡面印 `1` / `0`）。
 */
const SEGMENTED_SCORE = /^[^|]*\|(\d+)-(\d+)\|[^|]*$/;

/** 单段式 `"0-0"`（mlb）/ `"1-3"`（网球当前盘）。整串锚定 ⇒ 逗号分列的多盘串（`"6-2, 5-7"`）不命中。 */
const PLAIN_SCORE = /^(\d+)-(\d+)$/;

/** 赛程进度 `"2/3"`（第 2 局 / 共 3 局）。`"Top 1st"` / `"S3"` / `"FT"` 一律不命中。 */
const GAME_PROGRESS = /^(\d+)\/\d+$/;

/**
 * `score` → 两队各自的比分串（**原样数字子串，不做数值化**：`"01"` 该印什么就印什么，不被格式化
 * 抹掉）。两位按 **`teams` 原序**对位，调用方负责把 team 与盘口两侧对齐。
 *
 * 未命中白名单 / 缺串 → null（比分列整列不渲）。
 */
export function parseTeamScores(score: string | null): readonly [string, string] | null {
  if (score === null) return null;
  const matched = SEGMENTED_SCORE.exec(score) ?? PLAIN_SCORE.exec(score);
  if (!matched) return null;
  const [, first, second] = matched;
  // 两个捕获组都命中才有对位关系；正则已保证，`?? null` 仅为满足 noUncheckedIndexedAccess。
  if (first === undefined || second === undefined) return null;
  return [first, second];
}

/**
 * `period` → 当前第几局（footer 的 `GAME {n}`）。只认 `n/m` 形态——**这是官网的判据不只是我们的**：
 * 实测网球 live 卡（`period="S1"`）官网 footer 既不印 `GAME n` 也不印比分，只有 `n/m` 的电竞卡才印。
 *
 * 未命中 / 缺串 → null（footer 回落到通用 live 标记）。
 */
export function parseGameNumber(period: string | null): number | null {
  if (period === null) return null;
  const number = GAME_PROGRESS.exec(period)?.[1];
  // `=== undefined` 而非 falsy 判断：`"0/3"` 的 `"0"` 是命中不是缺失。
  if (number === undefined) return null;
  return Number(number);
}

/**
 * 全零战绩 `"0-0"` / `"0-0-0"`（任意段数）——上游对**没有战绩概念的项目**（电竞 / 网球）填的占位值。
 */
const EMPTY_RECORD = /^0(-0)+$/;

/**
 * 队伍战绩串 → 卡上该印的串；**全零占位视同没有**（行式卡 D5）。
 *
 * 判据落这里而不是壳：「`0-0` 是不是战绩」是数据语义不是排版——两个壳各判一次就会有一份先漂。
 * 只归一化全零这一种形态：其余串（`"8-9-0"` / `"61-53"` / 未见过的形态）原样印，**不做通用解析**
 * （同 `parseTeamScores` 的理由：印错战绩没有红灯）。
 */
export function normalizeTeamRecord(record: string | null): string | null {
  if (record === null) return null;
  const trimmed = record.trim();
  if (trimmed === "" || EMPTY_RECORD.test(trimmed)) return null;
  return trimmed;
}
