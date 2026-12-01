/* eslint-disable no-console */
// Compiles the transaction circuit, runs the Groth16 setup, and exports:
//   - ../public/circuits/transaction.wasm + transaction_final.zkey + verification_key.json (browser proving)
//   - contracts/verifiers/TransactionVerifier.sol (on-chain verifier)
//
// IMPORTANT (production): the zkey produced here comes from a *single-party* phase-2 contribution.
// Before holding real value you MUST run a multi-party phase-2 ceremony (see DEPLOYMENT_GUIDE.md, "Trusted setup").
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const snarkjs = require('snarkjs');

const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const PUBLIC_CIRCUITS = path.resolve(ROOT, '..', 'public', 'circuits');
const PTAU_POWER = Number(process.env.PTAU_POWER || 15);
const PTAU_FILE = path.join(BUILD, `ptau_${PTAU_POWER}.ptau`);
// Public multi-party "powers of tau" (phase 1) files. Phase 1 is a universal setup that is safe to reuse.
const PTAU_URLS = [
  `https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_${PTAU_POWER}.ptau`,
  `https://storage.googleapis.com/zkevm/ptau/powersOfTau28_hez_final_${PTAU_POWER}.ptau`,
  `https://hermez.s3-eu-west-1.amazonaws.com/powersOfTau28_hez_final_${PTAU_POWER}.ptau`,
];

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https
      .get(url, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          file.close();
          fs.unlinkSync(dest);
          return download(res.headers.location, dest).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          file.close();
          fs.unlinkSync(dest);
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
      })
      .on('error', reject);
  });
}

function findCircom() {
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['circom']);
  if (which.status === 0) return { cmd: 'circom', args: [] };
  // fall back to the WASM build of circom shipped by the `circom2` npm package
  return { cmd: process.execPath, args: [require.resolve('circom2/cli.js')] };
}

async function main() {
  fs.mkdirSync(BUILD, { recursive: true });
  fs.mkdirSync(PUBLIC_CIRCUITS, { recursive: true });

  console.log('1/6 compiling circuit...');
  const circom = findCircom();
  execFileSync(
    circom.cmd,
    [...circom.args, path.join(ROOT, 'circuits', 'transaction.circom'), '--r1cs', '--wasm', '--sym', '-o', BUILD],
    { stdio: 'inherit' },
  );

  const r1cs = path.join(BUILD, 'transaction.r1cs');
  const info = await snarkjs.r1cs.info(r1cs, console);
  void info;

  if (!fs.existsSync(PTAU_FILE)) {
    console.log(`2/6 downloading powers-of-tau (2^${PTAU_POWER})...`);
    let ok = false;
    for (const url of PTAU_URLS) {
      try {
        await download(url, PTAU_FILE);
        ok = true;
        break;
      } catch (e) {
        console.warn(`   failed: ${e.message}`);
      }
    }
    if (!ok) throw new Error('could not download ptau; place it manually at ' + PTAU_FILE);
  } else {
    console.log('2/6 ptau already present');
  }

  console.log('3/6 groth16 setup (phase 2)...');
  const zkey0 = path.join(BUILD, 'transaction_0000.zkey');
  const zkeyFinal = path.join(BUILD, 'transaction_final.zkey');
  await snarkjs.zKey.newZKey(r1cs, PTAU_FILE, zkey0, console);

  console.log('4/6 contributing randomness...');
  const entropy = process.env.CEREMONY_ENTROPY || crypto.randomBytes(64).toString('hex');
  await snarkjs.zKey.contribute(zkey0, zkeyFinal, 'elyusion-setup', entropy, console);
  fs.unlinkSync(zkey0);

  console.log('5/6 exporting verification key + solidity verifier...');
  const vkey = await snarkjs.zKey.exportVerificationKey(zkeyFinal);
  fs.writeFileSync(path.join(BUILD, 'verification_key.json'), JSON.stringify(vkey, null, 2));
  const templates = { groth16: fs.readFileSync(path.join(ROOT, 'node_modules', 'snarkjs', 'templates', 'verifier_groth16.sol.ejs'), 'utf8') };
  let sol = await snarkjs.zKey.exportSolidityVerifier(zkeyFinal, templates);
  sol = sol.replace(/pragma solidity [^;]+;/, 'pragma solidity ^0.8.24;');
  sol = sol.replace('contract Groth16Verifier', 'contract TransactionVerifier');
  const verifierDir = path.join(ROOT, 'contracts', 'verifiers');
  fs.mkdirSync(verifierDir, { recursive: true });
  fs.writeFileSync(path.join(verifierDir, 'TransactionVerifier.sol'), sol);

  console.log('6/6 copying browser artifacts to public/circuits ...');
  fs.copyFileSync(path.join(BUILD, 'transaction_js', 'transaction.wasm'), path.join(PUBLIC_CIRCUITS, 'transaction.wasm'));
  fs.copyFileSync(zkeyFinal, path.join(PUBLIC_CIRCUITS, 'transaction_final.zkey'));
  fs.copyFileSync(path.join(BUILD, 'verification_key.json'), path.join(PUBLIC_CIRCUITS, 'verification_key.json'));

  console.log('\nDone. Recompile contracts (npm run compile) and redeploy the verifier + pools if the circuit changed.');
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
