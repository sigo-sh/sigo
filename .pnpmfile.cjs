// 过渡：typescript-eslint 需要 TypeScript JS API，TS 7 不提供。
// 让这些包私有依赖 TS 6 兼容包，仓库其余部分只用 TS 7。HERD-57 换成 oxlint 后删除本文件。
const TS6 = "npm:@typescript/typescript6@6.0.2";

function readPackage(pkg) {
  if (
    pkg.name === "typescript-eslint" ||
    pkg.name === "ts-api-utils" ||
    pkg.name.startsWith("@typescript-eslint/")
  ) {
    if (pkg.peerDependencies?.typescript) {
      delete pkg.peerDependencies.typescript;
      pkg.dependencies = { ...pkg.dependencies, typescript: TS6 };
    }
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
