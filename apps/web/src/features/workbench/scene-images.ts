/** 同一工作台、同一 core 上各终端最后确认的可见图片编号。视图回收后只保留编号。 */
export class SceneImages {
  readonly #known = new Map<string, ReadonlySet<number>>();

  retain(addresses: ReadonlySet<string>) {
    for (const address of this.#known.keys()) {
      if (!addresses.has(address)) this.#known.delete(address);
    }
  }

  subscribe(address: string) {
    let current = new Set<number>();
    let continuous = false;
    const complete = () => {
      const known = this.#known.get(address);
      return !known || [...known].every((id) => current.has(id));
    };
    return {
      snapshot() {
        // core 重画能清空仍在运行的 Host VT 中的图片。空快照没有证明程序已删图。
        continuous = false;
      },
      placements: (ids: readonly number[]) => {
        const previouslyComplete = continuous && complete();
        current = new Set(ids);
        if (previouslyComplete || complete()) {
          if (current.size) this.#known.set(address, current);
          else this.#known.delete(address);
          continuous = true;
        } else {
          continuous = false;
        }
      },
      complete,
    };
  }
}
