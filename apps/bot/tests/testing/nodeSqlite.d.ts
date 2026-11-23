// `node:sqlite` 的最小类型（SIGLA-2021，只声明 nodeOwnerStorage.ts 用到的部分）：apps/bot 的 @types/node 是 20，没有这个模块的声明；
// 抬 @types/node 会让根锁文件的 peer 解析整体漂移，不值得为一个测试适配器做。运行时是 .nvmrc 的 Node 26，模块真实存在。
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string, options?: { readonly enableForeignKeyConstraints?: boolean });
    exec(sql: string): void;
    prepare(sql: string): { all(...params: unknown[]): unknown[] };
  }
}
