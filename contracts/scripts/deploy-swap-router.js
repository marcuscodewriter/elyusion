/* eslint-disable no-console */
// Deploys ElyusionAggregatorSwapRouter on top of an existing deployment and wires it in:
//   * allow-lists the KyberSwap router and the Uniswap V2 router as swap targets
//   * trusts every pool of the pool factory
//   * lets every existing pool call it (pool owner only), and makes the factory do so for new pools
//
//   npm run deploy:swap-router
//
// Must be run with DEPLOYER_PRIVATE_KEY set to the owner of the pools / factory.
const fs = require('fs');
const path = require('path');
const hre = require('hardhat');
const { ethers } = hre;

const KYBER_ROUTER = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5';
const env = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);

async function main() {
  const [deployer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const recordFile = path.join(__dirname, '..', 'deployments', `${hre.network.name}.json`);
  const sharedFile = path.join(__dirname, '..', '..', 'src', 'config', 'deployments.json');
  const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  const c = record.contracts;
  const v2Router = record.infra?.v2Router;

  console.log(`Network  : ${hre.network.name} (chain ${chainId})`);
  console.log(`Deployer : ${deployer.address}`);

  const targets = [env('KYBER_ROUTER_ADDRESS', KYBER_ROUTER), v2Router].filter(Boolean);
  const Router = await ethers.getContractFactory('ElyusionAggregatorSwapRouter');
  const args = [env('OWNER_ADDRESS', record.owner ?? deployer.address), c.ElyusionPoolFactory, c.ElyusionFeeSettler, targets];
  const router = await Router.deploy(...args);
  await router.waitForDeployment();
  const address = await router.getAddress();
  console.log(`Router   : ${address}`);

  const factory = await ethers.getContractAt('ElyusionPoolFactory', c.ElyusionPoolFactory);
  const count = await factory.poolCount();
  const pools = count > 0n ? await factory.listPools(0, count) : [];
  for (const p of pools) {
    const pool = await ethers.getContractAt('ElyusionShieldedPool', p);
    if (await pool.allowedCallTargets(address)) continue;
    if ((await pool.owner()).toLowerCase() !== deployer.address.toLowerCase()) {
      console.log(`  skip ${p}: owned by someone else, run setAllowedCallTarget(${address}, true) from its owner`);
      continue;
    }
    await (await pool.setAllowedCallTarget(address, true)).wait();
    console.log(`  pool ${p} can now swap through the router`);
  }
  await (await factory.setRouter(address)).wait();
  console.log('  factory: new pools will use the router');

  record.contracts.ElyusionAggregatorSwapRouter = address;
  record.args.ElyusionAggregatorSwapRouter = args;
  fs.writeFileSync(recordFile, JSON.stringify(record, null, 2));
  if (fs.existsSync(sharedFile)) {
    const shared = JSON.parse(fs.readFileSync(sharedFile, 'utf8'));
    if (shared[String(chainId)]) {
      shared[String(chainId)].contracts.ElyusionAggregatorSwapRouter = address;
      fs.writeFileSync(sharedFile, JSON.stringify(shared, null, 2) + '\n');
    }
  }
  console.log('\nDone. Restart the site and the server so they pick up the new router.');
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
