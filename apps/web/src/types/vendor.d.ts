declare module "bn.js" {
  export default class BN {
    constructor(value: string | number | bigint | Uint8Array | number[], base?: number | string);
    iushrn(bits: number): BN;
    toString(base?: number | string, padding?: number): string;
  }
}

declare module "@babel/runtime/helpers/esm/classCallCheck";
declare module "@babel/runtime/helpers/esm/createClass";
declare module "@babel/runtime/helpers/esm/toConsumableArray";
declare module "@babel/runtime/helpers/esm/typeof";
