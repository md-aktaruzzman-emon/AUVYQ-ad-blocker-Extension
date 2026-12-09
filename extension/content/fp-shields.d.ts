export type FpShieldFlags = Partial<Record<'canvas' | 'webgl' | 'navigator' | 'screen' | 'timing', boolean>>;

export function applyFpShieldsMainWorld(rawFlags: FpShieldFlags): void;
