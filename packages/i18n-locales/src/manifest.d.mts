// `manifest.mjs` 的类型声明。**故意只给宽 `string[]`**：字面量类型是 `.` 门（`src/index.ts`）的
// 事，本门只服务被 node 直接执行的消费方（它们要的是运行时的值）。TS 侧要类型就走 `.` 门。
export declare const DEFAULT_LOCALE: string;
export declare const LANDING_READY_LOCALES: string[];
export declare const SUPPORTED_LOCALES: string[];
