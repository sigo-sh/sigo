import type { CustomObservationContent } from "../structured/customObservation";
import type { Provenance } from "./strategy";

// 观察点库（SIG-202，spec §14.9）：所有者级，只放自定义观察点，名下各条策略都能引用，不对外分享。每次修改追加一个修订
// （修订号从 1 递增），旧修订不改不删；策略版本保存时把引用到的修订抄一份进定义（`customObservations`），库里之后再改不影响它。

/** 库里的一条：某个修订的内容 + 谁、什么时候存的。 */
export interface CustomObservation extends CustomObservationContent {
  readonly id: string;
  readonly revision: number;
  /** 第 1 个修订保存的时刻（这一条建立的时刻）。 */
  readonly createdAt: number;
  /** 这个修订保存的时刻。 */
  readonly updatedAt: number;
  /** 谁存的这个修订（Bot 的某个对话，或所有者自己）；不知道为 null。 */
  readonly provenance: Provenance | null;
}
