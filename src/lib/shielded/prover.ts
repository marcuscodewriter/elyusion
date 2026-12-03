import { encodeAbiParameters, keccak256, type Address, type Hex } from 'viem';
import * as snarkjs from 'snarkjs';
import { CIRCUIT_WASM_URL, CIRCUIT_ZKEY_URL, FIELD_SIZE, LEVELS } from './constants';
import type { MerkleTree } from './tree';
import { Utxo } from './notes';

let circuitFiles = { wasm: CIRCUIT_WASM_URL, zkey: CIRCUIT_ZKEY_URL };

/** Where the circuit files are loaded from: URLs in the browser, file paths when proving on a server. */
export function setCircuitFiles(files: { wasm: string; zkey: string }) {
  circuitFiles = files;
}

export interface ExtData {
  recipient: Address;
  extAmount: bigint;
  relayer: Address;
  fee: bigint;
  data: Hex;
  encryptedOutput1: Hex;
  encryptedOutput2: Hex;
}

export interface ProofArgs {
  a: readonly [bigint, bigint];
  b: readonly [readonly [bigint, bigint], readonly [bigint, bigint]];
  c: readonly [bigint, bigint];
  root: bigint;
  publicAmount: bigint;
  extDataHash: bigint;
  inputNullifiers: readonly [bigint, bigint];
  outputCommitments: readonly [bigint, bigint];
}

export const EXT_DATA_COMPONENTS = [
  { name: 'recipient', type: 'address' },
  { name: 'extAmount', type: 'int256' },
  { name: 'relayer', type: 'address' },
  { name: 'fee', type: 'uint256' },
  { name: 'data', type: 'bytes' },
  { name: 'encryptedOutput1', type: 'bytes' },
  { name: 'encryptedOutput2', type: 'bytes' },
] as const;

export const PROOF_COMPONENTS = [
  { name: 'a', type: 'uint256[2]' },
  { name: 'b', type: 'uint256[2][2]' },
  { name: 'c', type: 'uint256[2]' },
  { name: 'root', type: 'uint256' },
  { name: 'publicAmount', type: 'uint256' },
  { name: 'extDataHash', type: 'uint256' },
  { name: 'inputNullifiers', type: 'uint256[2]' },
  { name: 'outputCommitments', type: 'uint256[2]' },
] as const;

export function extDataHash(ext: ExtData): bigint {
  const enc = encodeAbiParameters([{ type: 'tuple', components: EXT_DATA_COMPONENTS }], [ext]);
  return BigInt(keccak256(enc)) % FIELD_SIZE;
}

export function publicAmountOf(extAmount: bigint, fee: bigint): bigint {
  const v = extAmount - fee;
  return v >= 0n ? v : FIELD_SIZE + v;
}

export interface ProveParams {
  tree: MerkleTree;
  inputs: Utxo[];
  outputs: Utxo[];
  ext: ExtData;
  /** Root override for deposit-only proofs (no real inputs) - e.g. the pool's current on-chain root. */
  rootOverride?: bigint;
  /** privateKey used for dummy filler notes (any value works). */
}

const str = (v: unknown): unknown => (Array.isArray(v) ? v.map(str) : (v as bigint | number).toString());

/** Generates a Groth16 proof for a 2-in / 2-out transaction entirely in the browser. */
export async function proveTransaction(p: ProveParams): Promise<{ args: ProofArgs; inputs: Utxo[]; outputs: Utxo[] }> {
  const ins = p.inputs.slice();
  while (ins.length < 2) ins.push(Utxo.dummy());
  const outs = p.outputs.slice();
  while (outs.length < 2) outs.push(Utxo.dummy());
  if (ins.length > 2 || outs.length > 2) throw new Error('Your balance is split into too many pieces for this amount. Tap "Combine your balance" in the vault first, then try again.');

  const pubAmount = publicAmountOf(p.ext.extAmount, p.ext.fee);
  const extHash = extDataHash(p.ext);
  const hasRealInput = ins.some((u) => u.amount > 0n);
  const root = hasRealInput ? p.tree.root : (p.rootOverride ?? p.tree.root);

  const paths = ins.map((u) =>
    u.amount > 0n ? p.tree.path(u.index) : { pathElements: new Array<bigint>(LEVELS).fill(0n), pathIndices: 0 },
  );

  const input = {
    root,
    publicAmount: pubAmount,
    extDataHash: extHash,
    inputNullifier: ins.map((u) => u.nullifier),
    outputCommitment: outs.map((u) => u.commitment),
    inAmount: ins.map((u) => u.amount),
    inPrivateKey: ins.map((u) => u.privateKey),
    inBlinding: ins.map((u) => u.blinding),
    inPathIndices: paths.map((x) => x.pathIndices),
    inPathElements: paths.map((x) => x.pathElements),
    outAmount: outs.map((u) => u.amount),
    outPubkey: outs.map((u) => u.publicKey),
    outBlinding: outs.map((u) => u.blinding),
  };
  const stringInput = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, str(v)]));

  const { proof } = await snarkjs.groth16.fullProve(stringInput, circuitFiles.wasm, circuitFiles.zkey);

  const args: ProofArgs = {
    a: [BigInt(proof.pi_a[0]!), BigInt(proof.pi_a[1]!)],
    // snarkjs returns G2 coordinates in (c0, c1) order; the Solidity verifier expects them swapped.
    b: [
      [BigInt(proof.pi_b[0]![1]!), BigInt(proof.pi_b[0]![0]!)],
      [BigInt(proof.pi_b[1]![1]!), BigInt(proof.pi_b[1]![0]!)],
    ],
    c: [BigInt(proof.pi_c[0]!), BigInt(proof.pi_c[1]!)],
    root,
    publicAmount: pubAmount,
    extDataHash: extHash,
    inputNullifiers: [ins[0]!.nullifier, ins[1]!.nullifier],
    outputCommitments: [outs[0]!.commitment, outs[1]!.commitment],
  };
  return { args, inputs: ins, outputs: outs };
}
