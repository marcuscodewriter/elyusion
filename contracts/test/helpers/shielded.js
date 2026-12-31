// Reference JS implementation of the Elyusion shielded-pool client logic (used by tests and the deploy smoke test).
const path = require('path');
const crypto = require('crypto');
const { ethers } = require('ethers');
const { buildPoseidon, poseidonContract } = require('circomlibjs');
const snarkjs = require('snarkjs');

const FIELD_SIZE = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const LEVELS = 20;
const ZERO_VALUE = BigInt(ethers.id('elyusion')) % FIELD_SIZE;

// The committed browser artifacts, so tests prove against exactly what the site ships.
const CIRCUITS = path.join(__dirname, '../../../public/circuits');
const WASM = path.join(CIRCUITS, 'transaction.wasm');
const ZKEY = path.join(CIRCUITS, 'transaction_final.zkey');

let poseidon;
let F;

async function init() {
  if (!poseidon) {
    poseidon = await buildPoseidon();
    F = poseidon.F;
  }
}

function hash(inputs) {
  return F.toObject(poseidon(inputs.map((x) => BigInt(x))));
}

function randomField() {
  return BigInt('0x' + crypto.randomBytes(31).toString('hex'));
}

class Utxo {
  constructor({ amount = 0n, privateKey = randomField(), blinding = randomField(), index = 0 } = {}) {
    this.amount = BigInt(amount);
    this.privateKey = privateKey;
    this.blinding = blinding;
    this.index = index;
  }
  get publicKey() {
    return hash([this.privateKey]);
  }
  get commitment() {
    return hash([this.amount, this.publicKey, this.blinding]);
  }
  get nullifier() {
    const c = this.commitment;
    return hash([c, this.index, hash([this.privateKey, c, this.index])]);
  }
}

/** Off-chain mirror of the on-chain incremental Merkle tree. */
class MerkleTree {
  constructor(levels = LEVELS) {
    this.levels = levels;
    this.leaves = [];
    this.zeros = [ZERO_VALUE];
    for (let i = 1; i <= levels; i++) this.zeros.push(hash([this.zeros[i - 1], this.zeros[i - 1]]));
  }
  insert(...leaves) {
    leaves.forEach((l) => this.leaves.push(BigInt(l)));
  }
  _layers() {
    const layers = [this.leaves.slice()];
    for (let lvl = 0; lvl < this.levels; lvl++) {
      const cur = layers[lvl];
      const next = [];
      for (let i = 0; i < cur.length; i += 2) {
        next.push(hash([cur[i], i + 1 < cur.length ? cur[i + 1] : this.zeros[lvl]]));
      }
      layers.push(next);
    }
    return layers;
  }
  get root() {
    const layers = this._layers();
    return layers[this.levels][0] ?? this.zeros[this.levels];
  }
  path(index) {
    const layers = this._layers();
    const pathElements = [];
    let idx = index;
    for (let lvl = 0; lvl < this.levels; lvl++) {
      const sib = idx ^ 1;
      pathElements.push(layers[lvl][sib] ?? this.zeros[lvl]);
      idx >>= 1;
    }
    return { pathElements, pathIndices: index };
  }
}

const EXT_DATA_TYPE = 'tuple(address recipient,int256 extAmount,address relayer,uint256 fee,bytes data,bytes encryptedOutput1,bytes encryptedOutput2)';

function normalizeExt(e) {
  return {
    recipient: e.recipient,
    extAmount: BigInt(e.extAmount),
    relayer: e.relayer ?? ethers.ZeroAddress,
    fee: BigInt(e.fee ?? 0),
    data: e.data ?? '0x',
    encryptedOutput1: e.encryptedOutput1 ?? '0x',
    encryptedOutput2: e.encryptedOutput2 ?? '0x',
  };
}

function extDataHash(extData) {
  const enc = ethers.AbiCoder.defaultAbiCoder().encode([EXT_DATA_TYPE], [extData]);
  return BigInt(ethers.keccak256(enc)) % FIELD_SIZE;
}

function publicAmount(extAmount, fee) {
  const v = BigInt(extAmount) - BigInt(fee);
  return v >= 0n ? v : FIELD_SIZE + v;
}

/**
 * Build a proof for a 2-in / 2-out transaction.
 * @param tree    MerkleTree mirror (must contain every input's commitment)
 * @param inputs  up to 2 Utxo (real ones need `index`); missing ones are replaced with zero-value dummies
 * @param outputs up to 2 Utxo; missing ones are replaced with zero-value dummies
 * @param ext     { recipient, extAmount, relayer, fee, data, encryptedOutput1, encryptedOutput2 }
 */
async function prove({ tree, inputs = [], outputs = [], ext }) {
  await init();
  const ins = inputs.slice();
  while (ins.length < 2) ins.push(new Utxo());
  const outs = outputs.slice();
  while (outs.length < 2) outs.push(new Utxo());

  const extData = normalizeExt(ext);
  const extHash = extDataHash(extData);
  const pubAmount = publicAmount(extData.extAmount, extData.fee);
  const root = tree.root;

  const inPaths = ins.map((u) => (u.amount > 0n ? tree.path(u.index) : { pathElements: new Array(LEVELS).fill(0n), pathIndices: 0 }));

  const circuitInput = {
    root,
    publicAmount: pubAmount,
    extDataHash: extHash,
    inputNullifier: ins.map((u) => u.nullifier),
    outputCommitment: outs.map((u) => u.commitment),
    inAmount: ins.map((u) => u.amount),
    inPrivateKey: ins.map((u) => u.privateKey),
    inBlinding: ins.map((u) => u.blinding),
    inPathIndices: inPaths.map((p) => p.pathIndices),
    inPathElements: inPaths.map((p) => p.pathElements),
    outAmount: outs.map((u) => u.amount),
    outPubkey: outs.map((u) => u.publicKey),
    outBlinding: outs.map((u) => u.blinding),
  };
  // BigInt -> decimal strings for snarkjs
  const toStr = (v) => (Array.isArray(v) ? v.map(toStr) : v.toString());
  const stringInput = Object.fromEntries(Object.entries(circuitInput).map(([k, v]) => [k, toStr(v)]));

  const { proof } = await snarkjs.groth16.fullProve(stringInput, WASM, ZKEY);
  const args = {
    a: [proof.pi_a[0], proof.pi_a[1]],
    b: [
      [proof.pi_b[0][1], proof.pi_b[0][0]],
      [proof.pi_b[1][1], proof.pi_b[1][0]],
    ],
    c: [proof.pi_c[0], proof.pi_c[1]],
    root,
    publicAmount: pubAmount,
    extDataHash: extHash,
    inputNullifiers: ins.map((u) => u.nullifier),
    outputCommitments: outs.map((u) => u.commitment),
  };
  return { args, extData, inputs: ins, outputs: outs };
}

/** Deploys the generated circom Poseidon(2) hasher. */
async function deployPoseidon(signer) {
  const factory = new ethers.ContractFactory(poseidonContract.generateABI(2), poseidonContract.createCode(2), signer);
  const c = await factory.deploy();
  await c.waitForDeployment();
  return c;
}

module.exports = { FIELD_SIZE, LEVELS, ZERO_VALUE, init, hash, randomField, Utxo, MerkleTree, extDataHash, publicAmount, prove, deployPoseidon, EXT_DATA_TYPE };
