/* eslint-disable no-console */
// Deploys the whole Elyusion suite to the selected network and records the addresses.
//
//   npm run deploy:testnet      (Elysium testnet, chain 99801)
//   npm run deploy:mainnet      (Elysium mainnet, chain 99901)
//   npm run deploy:local        (in-process Hardhat network with a mock DEX, useful as a dry run)
//
// Everything below can be overridden from the root `.env` (see .env.example).
const fs = require('fs');
const path = require('path');
const hre = require('hardhat');
const { ethers } = hre;
const { poseidonContract } = require('circomlibjs');

// Known infrastructure on Elysium mainnet (chain 99901).
const ELYSIUM = {
  whype: '0xbA876237B0F021A6c6D852d6c26E107997cC5E81',
  v2Router: '0xE783DE89a7F0408687f051e3E6D0BEb62719EbAd',
  v2Factory: '0xBbBcC62853a5fA27b93d6Bab3E6F7ce841E25Df2',
  usdc: '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65',
};

const env = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
const E = ethers.parseEther;

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  const chainId = Number(net.chainId);
  const isLocal = hre.network.name === 'hardhat' || hre.network.name === 'localhost';
  const balance = await ethers.provider.getBalance(deployer.address);

  console.log(`Network   : ${hre.network.name} (chain ${chainId})`);
  console.log(`Deployer  : ${deployer.address}`);
  console.log(`Balance   : ${ethers.formatEther(balance)} HYPE`);
  if (balance === 0n) throw new Error('Deployer has no HYPE for gas. Fund it first.');

  const owner = env('OWNER_ADDRESS', deployer.address);
  const treasury = env('TREASURY_ADDRESS', deployer.address);
  // The relayer becomes a keeper of the fee settler so it can swap fees to HYPE after each withdrawal.
  const relayerKey = env('RELAYER_PRIVATE_KEY', '');
  const keeper = env('RELAYER_ADDRESS', relayerKey ? new ethers.Wallet(relayerKey.startsWith('0x') ? relayerKey : `0x${relayerKey}`).address : '');
  const out = { chainId, network: hre.network.name, deployer: deployer.address, owner, treasury, keeper, contracts: {}, args: {}, pools: [] };

  let gasUsed = 0n;
  let feePaid = 0n;
  const track = (receipt) => {
    gasUsed += receipt.gasUsed;
    feePaid += receipt.fee;
  };
  const send = async (txPromise) => {
    const receipt = await (await txPromise).wait();
    track(receipt);
    return receipt;
  };

  const deploy = async (name, args = [], label = name) => {
    const F = await ethers.getContractFactory(name);
    const c = await F.deploy(...args);
    await c.waitForDeployment();
    track(await c.deploymentTransaction().wait());
    const address = await c.getAddress();
    out.contracts[label] = address;
    out.args[label] = args.map((a) => (typeof a === 'bigint' ? a.toString() : a));
    console.log(`  ${label.padEnd(24)} ${address}`);
    return c;
  };

  // ---- external infrastructure ----------------------------------------------------------------
  let infra;
  let usdcAddress = env('USDC_ADDRESS', ELYSIUM.usdc);
  if (isLocal) {
    console.log('\nLocal network: deploying mock DEX + USDC');
    const whype = await deploy('MockWHYPE');
    const factory = await deploy('MockV2Factory');
    const router = await deploy('MockV2Router', [await factory.getAddress(), await whype.getAddress()]);
    const usdc = await deploy('MockERC20', ['USD Coin', 'USDC', 6], 'MockUSDC');
    infra = { whype: await whype.getAddress(), v2Router: await router.getAddress(), v2Factory: await factory.getAddress() };
    usdcAddress = await usdc.getAddress();
  } else {
    infra = {
      whype: env('WHYPE_ADDRESS', ELYSIUM.whype),
      v2Router: env('UNISWAP_V2_ROUTER', ELYSIUM.v2Router),
      v2Factory: env('UNISWAP_V2_FACTORY', ELYSIUM.v2Factory),
    };
    // Sanity check: the router must be wired to the expected WHYPE.
    const r = await ethers.getContractAt('IUniswapV2Router02', infra.v2Router);
    const routerWhype = await r.WETH();
    if (routerWhype.toLowerCase() !== infra.whype.toLowerCase()) {
      throw new Error(`Router WETH() is ${routerWhype}, expected ${infra.whype}. Check WHYPE_ADDRESS / UNISWAP_V2_ROUTER.`);
    }
  }
  out.infra = { ...infra, usdc: usdcAddress };

  // ---- privacy layer --------------------------------------------------------------------------
  console.log('\nPrivacy layer');
  const poseidonFactory = new ethers.ContractFactory(poseidonContract.generateABI(2), poseidonContract.createCode(2), deployer);
  const hasher = await poseidonFactory.deploy();
  await hasher.waitForDeployment();
  track(await hasher.deploymentTransaction().wait());
  out.contracts.PoseidonHasher = await hasher.getAddress();
  console.log(`  ${'PoseidonHasher'.padEnd(24)} ${out.contracts.PoseidonHasher}`);

  const verifier = await deploy('TransactionVerifier');

  const protocolFeeBps = Number(env('POOL_PROTOCOL_FEE_BPS', '25')); // 0.25% on withdrawals

  // Every pool pays its protocol fee to the settler, which swaps it to HYPE and forwards it to the treasury.
  const settler = await deploy('ElyusionFeeSettler', [infra.v2Router, treasury, deployer.address]);
  const feeRecipient = await settler.getAddress();
  if (keeper) await send(settler.setKeeper(keeper, true));
  else console.log('  (no RELAYER_ADDRESS / RELAYER_PRIVATE_KEY: call setKeeper(relayer, true) on the settler later)');

  // The factory is deployer-owned until wiring is done; ownership moves to `owner` at the end.
  const poolFactory = await deploy(
    'ElyusionPoolFactory',
    [await verifier.getAddress(), out.contracts.PoseidonHasher, 20, protocolFeeBps, feeRecipient, deployer.address],
  );
  const router = await deploy('ElyusionPrivateSwapRouter', [infra.v2Router, deployer.address]);
  await send(router.setRegistry(await poolFactory.getAddress()));
  await send(router.setFeeSink(feeRecipient));
  await send(poolFactory.setRouter(await router.getAddress()));

  // Pools have no deposit limit. Anyone can open further pools for other ERC-20s through the factory.
  const poolDefs = [
    { symbol: 'HYPE', name: 'HYPE', token: ethers.ZeroAddress, decimals: 18 },
    { symbol: 'USDC', name: 'USD Coin', token: usdcAddress, decimals: 6 },
  ];
  const poolContracts = [];
  for (const d of poolDefs) {
    await send(poolFactory.createPool(d.token));
    const address = await poolFactory.poolFor(d.token);
    out.contracts[`ShieldedPool_${d.symbol}`] = address;
    // constructor arguments the factory used (needed for explorer verification)
    out.args[`ShieldedPool_${d.symbol}`] = [await verifier.getAddress(), out.contracts.PoseidonHasher, d.token, 20, ethers.MaxUint256.toString(), protocolFeeBps, feeRecipient, await poolFactory.getAddress()];
    out.pools.push({ symbol: d.symbol, name: d.name, token: d.token, decimals: d.decimals, pool: address });
    console.log(`  ${`ShieldedPool_${d.symbol}`.padEnd(24)} ${address}`);
    poolContracts.push(await ethers.getContractAt('ElyusionShieldedPool', address));
  }

  if (owner.toLowerCase() !== deployer.address.toLowerCase()) {
    for (const p of poolContracts) await send(p.transferOwnership(owner));
    await send(poolFactory.transferOwnership(owner));
    await send(router.transferOwnership(owner));
    await send(settler.transferOwnership(owner));
    console.log(`  Ownership of settler, factory, router and pools transferred to ${owner}`);
  }

  // ---- stealth address registry ---------------------------------------------------------------
  console.log('\nStealth');
  await deploy('ElyusionStealth');

  out.deployedAt = new Date().toISOString();
  out.blockNumber = await ethers.provider.getBlockNumber();

  // ---- persist --------------------------------------------------------------------------------
  const dir = path.join(__dirname, '..', 'deployments');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${hre.network.name}.json`), JSON.stringify(out, null, 2));

  // The frontend and backend read one merged file keyed by chain id.
  const sharedFile = path.join(__dirname, '..', '..', 'src', 'config', 'deployments.json');
  let shared = {};
  if (fs.existsSync(sharedFile)) shared = JSON.parse(fs.readFileSync(sharedFile, 'utf8'));
  // The in-process "hardhat" network disappears when the script exits, so it is never recorded.
  // A persistent local node (`npx hardhat node` + `--network localhost`) is recorded under chain 31337.
  if (hre.network.name !== 'hardhat') {
    shared[String(chainId)] = {
      chainId,
      deployedAt: out.deployedAt,
      startBlock: out.blockNumber,
      contracts: out.contracts,
      infra: out.infra,
      pools: out.pools,
    };
    fs.mkdirSync(path.dirname(sharedFile), { recursive: true });
    fs.writeFileSync(sharedFile, JSON.stringify(shared, null, 2) + '\n');
    console.log(`\nWrote ${path.relative(process.cwd(), sharedFile)}`);
  }
  console.log(`Wrote deployments/${hre.network.name}.json`);
  console.log(`\nGas used  : ${gasUsed.toLocaleString('en-US')}  (cost ${ethers.formatEther(feePaid)} HYPE)`);
  console.log('\nDone. Next: npm run verify -- --network ' + hre.network.name + ' (optional) and copy addresses into your .env if you prefer env overrides.');
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
