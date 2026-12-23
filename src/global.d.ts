import "react";

declare global {
  type Falsy = false | null | undefined | "" | 0;
  interface Array<T> {
    // `filter(Boolean)` drops everything falsy, which TypeScript does not know by itself.
    filter(predicate: BooleanConstructor): Exclude<T, Falsy>[];
  }
  interface ImportMetaEnv {
    readonly VITE_RELAY_BENCH?: string;
  }
}

declare module "react" {
  interface CSSProperties {
    [variable: `--${string}`]: string | number | undefined;
  }
}
