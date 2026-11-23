import type { SourceLocation } from "../signal/scriptError";
import { TA_SCOPE_HOOK } from "../signal/ta";
import type { PinnedCustomObservation } from "./definition";

// 自定义观察点在编译出的脚本里的样子（SIG-202）：每处引用一个函数（各有自己的 `observe`、memory 与指标命名空间），函数前一行
// 是标记注释，写明它是哪个观察点、代码几行。运行时出错的行列号据此换回观察点自己的代码（`locateInCustomObservation`）。

const MARKER = "// sigla:custom-observation ";

/** 与 JS 的行终止符一致（V8 按它们数行号），换算行列时两边口径相同。 */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

/** 运行时出错落在某个自定义观察点的代码里：哪一处引用、库里的哪一条哪个修订，以及相对代码本身的行列（从 1 起）。 */
export interface CustomObservationErrorLocation extends SourceLocation {
  /** 策略定义里这处引用的观察点 ID。 */
  readonly observationId: string;
  readonly libraryId: string;
  readonly revision: number;
  readonly name: string;
}

interface Marker {
  readonly observationId: string;
  readonly libraryId: string;
  readonly revision: number;
  readonly name: string;
  readonly lines: number;
}

function lineCount(text: string): number {
  return text.split(LINE_BREAK).length;
}

/** 标记写成一行 JSON；JSON 不转义 U+2028 / U+2029，而它们在 JS 里是换行，手动转义免得注释被截断。 */
function markerLine(marker: Marker): string {
  return `${MARKER}${JSON.stringify(marker)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")}`;
}

/** 一处引用的函数定义（标记 + 函数头 + 原样的代码 + 收尾）。 */
export function customObservationFunction(
  name: string,
  observationId: string,
  copy: PinnedCustomObservation,
): string[] {
  const marker: Marker = {
    observationId,
    libraryId: copy.libraryId,
    revision: copy.revision,
    name: copy.name,
    lines: lineCount(copy.code),
  };
  // 命名函数表达式：代码里引用 `observe` 与保存时的校验外壳同义（只在函数自身里可见）。
  return [
    markerLine(marker),
    `const ${name} = function observe(inputs, memory) {`,
    copy.code,
    "};",
  ];
}

/** 在独立的指标命名空间里调用一处引用（`ta.*` 的调用顺序碰不到脚本自身与别的观察点，SIG-202）。 */
export function customObservationCall(
  scope: string,
  name: string,
  bindings: readonly string[],
  memory: string,
): string {
  return `ta.${TA_SCOPE_HOOK}(${JSON.stringify(scope)}, () => ${name}({ ${bindings.join(", ")} }, ${memory}))`;
}

function parseMarker(line: string): Marker | null {
  if (!line.startsWith(MARKER)) return null;
  try {
    const value = JSON.parse(line.slice(MARKER.length)) as Partial<Marker>;
    return typeof value.observationId === "string" &&
      typeof value.libraryId === "string" &&
      typeof value.revision === "number" &&
      typeof value.name === "string" &&
      typeof value.lines === "number"
      ? (value as Marker)
      : null;
  } catch {
    return null;
  }
}

/**
 * 编译出的脚本里的出错位置（行列从 1 起）→ 落在哪个自定义观察点的代码里、在它自己代码的第几行第几列；不在任何观察点的代码里
 * （脚本自身的部分、纯代码策略）→ null。只认编译器写的标记：标记行后一行是函数头，再往后 `lines` 行是代码。
 */
export function locateInCustomObservation(
  source: string,
  location: SourceLocation,
): CustomObservationErrorLocation | null {
  const lines = source.split(LINE_BREAK);
  let index = 0;
  while (index < lines.length) {
    const marker = parseMarker(lines[index]!);
    if (marker === null) {
      index += 1;
      continue;
    }
    const codeStart = index + 3; // 标记、函数头之后，1 起的行号
    const codeEnd = codeStart + marker.lines - 1;
    if (location.line >= codeStart && location.line <= codeEnd) {
      const { lines: _lines, ...which } = marker;
      return { ...which, line: location.line - codeStart + 1, column: location.column };
    }
    index = codeEnd + 1; // 跳过代码与收尾行，代码里像标记的文字不当标记
  }
  return null;
}
