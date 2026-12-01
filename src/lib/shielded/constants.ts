import { keccak256, stringToBytes } from 'viem';

/** BN254 scalar field. */
export const FIELD_SIZE = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
export const LEVELS = 20;
/** Empty-leaf value. Must match `ZERO_VALUE` in ElyusionShieldedPool.sol. */
export const ZERO_VALUE = BigInt(keccak256(stringToBytes('elyusion'))) % FIELD_SIZE;

export const CIRCUIT_WASM_URL = '/circuits/transaction.wasm';
export const CIRCUIT_ZKEY_URL = '/circuits/transaction_final.zkey';

/** Message signed by the wallet to derive the shielded account. Changing it changes every user's keys. */
export const ACCOUNT_SIGN_MESSAGE =
  'Elyusion shielded account (v1)\n\n' +
  'Sign to unlock your private balance. This is free, does not send a transaction,\n' +
  'and the signature never leaves your browser.\n\n' +
  'Only sign this message on the official Elyusion site.';
