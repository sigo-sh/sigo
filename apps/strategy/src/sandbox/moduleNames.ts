// Dynamic Worker 里的模块名。版本模块的名字也是栈帧里的文件名：出错位置靠它从栈里找出脚本那一帧
// （`locateCompiledError`），外壳装配和沙箱里的引擎入口必须用同一个。

export const ENTRY_MODULE = "entry.js";
export const ENGINE_MODULE = "engine.js";
export const PRELUDE_MODULE = "prelude.js";

/** 版本 id 是服务端生成的 UUID，直接进模块名安全。 */
export function versionModuleName(versionId: string): string {
  return `versions/${versionId}.js`;
}
