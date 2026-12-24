/** `Object.keys` for an object that has no other keys than the ones in its type. */
export const keysOf = <K extends string>(object: Record<K, unknown>) => Object.keys(object) as K[];
