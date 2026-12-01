import { buildPoseidon } from 'circomlibjs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let poseidon: any;
let initPromise: Promise<void> | undefined;

/** Must be awaited once before calling `hash`. Safe to call repeatedly. */
export function initPoseidon(): Promise<void> {
  if (!initPromise) {
    initPromise = buildPoseidon().then((p) => {
      poseidon = p;
    });
  }
  return initPromise;
}

export function hash(inputs: bigint[]): bigint {
  if (!poseidon) throw new Error('Poseidon not initialised - await initPoseidon() first');
  return BigInt(poseidon.F.toObject(poseidon(inputs)));
}
