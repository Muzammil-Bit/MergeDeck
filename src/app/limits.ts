export type Limits = [min: number, max: number];
export const clamp = (value: number, [min, max]: Limits) => Math.min(max, Math.max(min, value));
