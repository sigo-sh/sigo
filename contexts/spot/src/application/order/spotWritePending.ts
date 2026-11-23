/** 同一协议动作的多个入口共用同步所有权；完成时只能释放自己的操作。 */
const operations = new Map<string, object>();

export function spotWritePending(key: string) {
  let owner: object | undefined;
  return {
    get isPending() {
      return operations.has(key);
    },
    acquire: () => {
      if (operations.has(key)) return false;
      owner = {};
      operations.set(key, owner);
      return true;
    },
    release: () => {
      if (owner && operations.get(key) === owner) operations.delete(key);
    },
  };
}
