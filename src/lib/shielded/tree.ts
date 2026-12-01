import { LEVELS, ZERO_VALUE } from './constants';
import { hash } from './poseidon';

/**
 * Off-chain mirror of the pool's incremental Poseidon Merkle tree.
 * Leaves are appended in order; missing nodes are the pre-computed "zero" subtrees.
 */
export class MerkleTree {
  readonly levels: number;
  readonly zeros: bigint[];
  private layers: bigint[][];

  constructor(levels = LEVELS) {
    this.levels = levels;
    this.zeros = [ZERO_VALUE];
    for (let i = 1; i <= levels; i++) this.zeros.push(hash([this.zeros[i - 1]!, this.zeros[i - 1]!]));
    this.layers = Array.from({ length: levels + 1 }, () => []);
  }

  get size(): number {
    return this.layers[0]!.length;
  }

  get root(): bigint {
    return this.layers[this.levels]![0] ?? this.zeros[this.levels]!;
  }

  /** Appends leaves and updates only the affected nodes. */
  append(leaves: bigint[]): void {
    if (leaves.length === 0) return;
    const from = this.layers[0]!.length;
    this.layers[0]!.push(...leaves);
    let start = from;
    for (let lvl = 0; lvl < this.levels; lvl++) {
      const cur = this.layers[lvl]!;
      const next = this.layers[lvl + 1]!;
      const s = start >> 1;
      for (let i = s; i * 2 < cur.length; i++) {
        const left = cur[2 * i]!;
        const right = 2 * i + 1 < cur.length ? cur[2 * i + 1]! : this.zeros[lvl]!;
        next[i] = hash([left, right]);
      }
      start = s;
    }
  }

  path(index: number): { pathElements: bigint[]; pathIndices: number } {
    if (index < 0 || index >= this.size) throw new Error(`leaf ${index} not in tree (size ${this.size})`);
    const pathElements: bigint[] = [];
    let idx = index;
    for (let lvl = 0; lvl < this.levels; lvl++) {
      pathElements.push(this.layers[lvl]![idx ^ 1] ?? this.zeros[lvl]!);
      idx >>= 1;
    }
    return { pathElements, pathIndices: index };
  }
}
