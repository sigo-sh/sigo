/**
 * unitWireJson — 第三方 wire JSON 的**保数字精度**解析（SIGLA-294 AC7）。
 *
 * Unit `/v2/estimate-fees` 把费用发成 JSON **数字**字面量。裸 `JSON.parse` 会先把它变成
 * IEEE-754 double，等我们再 `String(...)` 时精度已经丢在解析里了——这正是「number 中转」。
 * 本函数在解析前把所有 JSON 数字字面量**逐字**改写成字符串，于是下游拿到的永远是
 * vendor 原样发出的十进制文本，再交给 BigNumber。
 */
const NUMBER_CHARS = /[-+0-9.eE]/;

export function parseJsonWithDecimalStrings(text: string): unknown {
  let output = "";
  let index = 0;
  let inString = false;

  while (index < text.length) {
    const char = text[index] ?? "";
    if (inString) {
      output += char;
      if (char === "\\") {
        // 转义对整体照抄，避免把 \" 误判成字符串结束。
        output += text[index + 1] ?? "";
        index += 2;
        continue;
      }
      if (char === '"') inString = false;
      index++;
      continue;
    }

    if (char === '"') {
      inString = true;
      output += char;
      index++;
      continue;
    }

    // key 一定在字符串里，所以字符串外的数字 token 只可能是值或数组元素。
    if (char === "-" || (char >= "0" && char <= "9")) {
      let end = index;
      while (end < text.length && NUMBER_CHARS.test(text[end] ?? "")) end++;
      output += `"${text.slice(index, end)}"`;
      index = end;
      continue;
    }

    output += char;
    index++;
  }

  return JSON.parse(output);
}

export function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readWireString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}
