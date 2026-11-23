import { createContext } from "react";

/** 当前子树展示的是否是当前账户自己的数据（缺省是）；`ForeignAccountScope` 置否。 */
export const OwnAccountContext = createContext(true);
