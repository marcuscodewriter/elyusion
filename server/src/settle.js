// Keeps every earning in HYPE. After each withdrawal the relayer swaps the token fee it just received,
// and the fee settler contract swaps the treasury's protocol fee (and any swap surplus) before forwarding it.
import { erc20Abi, maxUint256, zeroAddress } from 'viem';
import { config } from './config.js';
import { publicClient } from './chain.js';
import { account, broadcastContract, serial } from './wallet.js';
import { settlerAbi, v2RouterAbi, poolFeeAbi } from './abi.js';
import { listedPrice } from './prices.js';

const { whype, usdc, v2Router, feeSettler } = config.contracts;
const ready = () => config.settle.enabled && !!account && !!v2Router && !!whype;
const lc = (s) => String(s).toLowerCase();
const isNative = (token) => token === zeroAddress || lc(token) === lc(whype);

async function bestRoute(token, amount) {
  const paths = [[token, whype]];
  if (usdc && lc(token) !== lc(usdc)) paths.push([token, usdc, whype]);
  let best = null;
  for (const path of paths) {
    try {
      const amounts = await publicClient.readContract({ address: v2Router, abi: v2RouterAbi, functionName: 'getAmountsOut', args: [amount, path] });
      const out = amounts[amounts.length - 1];
      if (out > 0n && (!best || out > best.out)) best = { path, out };
    } catch {
      /* no pair on this path */
    }
  }
  if (best && !(await fairPrice(token, amount, best.out))) {
    console.warn(`[settle] V2 price for ${token} is too far below market; holding ${amount} until liquidity improves`);
    return null;
  }
  return best;
}

const decimalsAbi = [{ type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] }];

/** A thin pool quotes itself, so slippage alone can't catch a bad price; compare against the market feed. */
async function fairPrice(token, amount, out) {
  const [tokenUsd, hypeUsd, decimals] = await Promise.all([
    listedPrice(token).catch(() => null),
    listedPrice(zeroAddress).catch(() => null),
    publicClient.readContract({ address: token, abi: decimalsAbi, functionName: 'decimals' }).catch(() => null),
  ]);
  if (!tokenUsd || !hypeUsd || decimals === null) return true;
  const inUsd = (Number(amount) / 10 ** Number(decimals)) * tokenUsd;
  const outUsd = (Number(out) / 1e18) * hypeUsd;
  return outUsd >= inUsd * (1 - config.settle.maxLossBps / 10_000);
}

const withSlippage = (out) => (out * BigInt(10_000 - config.settle.slippageBps)) / 10_000n;

async function send(request) {
  const hash = await broadcastContract(request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`tx ${hash} reverted`);
  return hash;
}

/** Swaps the relayer's whole balance of `token` to HYPE. */
async function swapRelayerBalance(token) {
  const bal = await publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
  if (bal === 0n) return;
  const route = await bestRoute(token, bal);
  if (!route) return console.warn(`[settle] no HYPE route for ${token}; relayer keeps ${bal}`);
  const allowance = await publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [account.address, v2Router] });
  if (allowance < bal) {
    const { request } = await publicClient.simulateContract({ account, address: token, abi: erc20Abi, functionName: 'approve', args: [v2Router, maxUint256] });
    await send(request);
  }
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  const { request } = await publicClient.simulateContract({
    account,
    address: v2Router,
    abi: v2RouterAbi,
    functionName: 'swapExactTokensForETH',
    args: [bal, withSlippage(route.out), route.path, account.address, deadline],
  });
  const hash = await send(request);
  console.log(`[settle] relayer swapped ${bal} of ${token} -> ~${route.out} wei HYPE (${hash})`);
}

/** Pulls a pool's protocol fees into the settler, swaps them to HYPE and forwards them to the treasury. */
async function settleTreasury(pool) {
  const accrued = await publicClient.readContract({ address: pool.pool, abi: poolFeeAbi, functionName: 'accruedProtocolFees' });
  let path = [];
  let minOut = 0n;
  if (pool.token === zeroAddress) {
    const held = await publicClient.getBalance({ address: feeSettler });
    if (accrued === 0n && held === 0n) return;
  } else {
    const held = await publicClient.readContract({ address: pool.token, abi: erc20Abi, functionName: 'balanceOf', args: [feeSettler] });
    const total = accrued + held;
    if (total === 0n) return;
    if (!isNative(pool.token)) {
      const route = await bestRoute(pool.token, total);
      if (!route) return console.warn(`[settle] no HYPE route for ${pool.token}; ${total} stays in the settler`);
      path = route.path;
      minOut = withSlippage(route.out);
    }
  }
  const { request } = await publicClient.simulateContract({ account, address: feeSettler, abi: settlerAbi, functionName: 'settlePool', args: [pool.pool, path, minOut] });
  const hash = await send(request);
  console.log(`[settle] treasury fees for ${pool.symbol} pool ${pool.pool} settled in HYPE (${hash})`);
}

const pending = new Set();
const run = (key, job) => {
  if (pending.has(key)) return;
  pending.add(key);
  serial(async () => {
    pending.delete(key);
    try {
      await job();
    } catch (e) {
      console.warn(`[settle] ${key}: ${(e.shortMessage || e.message).split('\n')[0]}`);
    }
  });
};

/** A withdrawal paid a protocol fee, or a private swap left surplus, in this pool's asset. */
export function onTreasuryFee(pool) {
  if (!ready() || !feeSettler) return;
  run(`treasury:${lc(pool.pool)}`, () => settleTreasury(pool));
}

/** Called after the relayer submits a transaction; the relayer fee arrives in the pool's asset. */
export function afterRelay(pool, txHash) {
  if (!ready()) return;
  publicClient
    .waitForTransactionReceipt({ hash: txHash })
    .then((r) => {
      if (r.status !== 'success') return;
      if (!isNative(pool.token)) run(`relayer:${lc(pool.token)}`, () => swapRelayerBalance(pool.token));
      onTreasuryFee(pool);
    })
    .catch((e) => console.warn(`[settle] waiting for ${txHash}: ${e.shortMessage || e.message}`));
}

export async function settleStatus() {
  if (!config.settle.enabled) return 'auto-settle off';
  if (!account) return 'auto-settle needs RELAYER_PRIVATE_KEY';
  if (!v2Router || !whype) return 'auto-settle off: no Uniswap V2 router / WHYPE configured';
  if (!feeSettler) return 'relayer fees settle to HYPE; no fee settler deployed, treasury fees stay in their token';
  const keeper = await publicClient.readContract({ address: feeSettler, abi: settlerAbi, functionName: 'keepers', args: [account.address] }).catch(() => false);
  return keeper
    ? 'relayer and treasury fees settle to HYPE'
    : `relayer fees settle to HYPE; relayer is NOT a keeper of the fee settler (owner must call setKeeper(${account.address}, true))`;
}
