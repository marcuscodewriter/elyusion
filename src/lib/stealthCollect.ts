import { createWalletClient, encodeFunctionData, erc20Abi, getAbiItem, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { activeChain, rpcTransport, scanHead } from '../config/chains';
import { api } from './api';

export interface Holding {
  token: Address;
  symbol: string;
  decimals: number;
  balance: bigint;
}

const transferEvent = getAbiItem({ abi: erc20Abi, name: 'Transfer' });
const lc = (s: string) => s.toLowerCase();

/** Token transfers into any of `addresses`, scanned in shrinking windows when the RPC refuses a wide range. */
async function tokensSentTo(client: PublicClient, addresses: Address[], fromBlock: bigint): Promise<Set<string>> {
  const tokens = new Set<string>();
  const latest = await scanHead(client);
  let start = fromBlock;
  let span = 500_000n;
  while (start <= latest) {
    const end = start + span - 1n > latest ? latest : start + span - 1n;
    try {
      const logs = await client.getLogs({ event: transferEvent, args: { to: addresses }, fromBlock: start, toBlock: end });
      for (const l of logs) tokens.add(lc(l.address));
      start = end + 1n;
      if (span < 500_000n) span *= 2n;
    } catch (e) {
      if (span <= 50n) throw e;
      span /= 4n;
    }
  }
  return tokens;
}

/** Every token (other than HYPE) each stealth address currently holds. */
export async function findHoldings(client: PublicClient, addresses: Address[], knownTokens: Address[], fromBlock: bigint): Promise<Record<string, Holding[]>> {
  const out: Record<string, Holding[]> = Object.fromEntries(addresses.map((a) => [lc(a), []]));
  if (!addresses.length) return out;
  const sent = await tokensSentTo(client, addresses, fromBlock).catch(() => new Set<string>());
  const tokens = [...new Set([...sent, ...knownTokens.map(lc)])].filter((t) => t !== '0x0000000000000000000000000000000000000000') as Address[];
  if (!tokens.length) return out;
  const pairs = addresses.flatMap((owner) => tokens.map((token) => ({ owner, token })));
  const balances = await client.multicall({ allowFailure: true, contracts: pairs.map((p) => ({ address: p.token, abi: erc20Abi, functionName: 'balanceOf', args: [p.owner] }) as const) });
  const held = pairs.map((p, i) => ({ ...p, balance: balances[i]?.status === 'success' ? (balances[i]!.result as bigint) : 0n })).filter((p) => p.balance > 0n);
  const heldTokens = [...new Set(held.map((h) => lc(h.token)))] as Address[];
  const meta = await client.multicall({
    allowFailure: true,
    contracts: heldTokens.flatMap((t) => [{ address: t, abi: erc20Abi, functionName: 'symbol' } as const, { address: t, abi: erc20Abi, functionName: 'decimals' } as const]),
  });
  const info = new Map(heldTokens.map((t, i) => [t, { symbol: String(meta[i * 2]?.result ?? 'TOKEN').slice(0, 12), decimals: Number(meta[i * 2 + 1]?.result ?? 18) }]));
  for (const h of held) out[lc(h.owner)]!.push({ token: h.token, balance: h.balance, ...info.get(lc(h.token) as Address)! });
  return out;
}

interface CollectArgs {
  client: PublicClient;
  privateKey: Hex;
  announcementTx: Hex;
  to: Address;
  tokens: Holding[];
  step: (s: string) => void;
}

const MOVE_GAS = 21_500n;

/** Base fee with a small headroom. Elysium charges only the base fee and refunds the rest to the sender. */
async function tightPrice(client: PublicClient, headroomPct: bigint): Promise<bigint> {
  const block = await client.getBlock();
  const base = block.baseFeePerGas ?? (await client.getGasPrice());
  return (base * (100n + headroomPct)) / 100n;
}

/**
 * HYPE below this costs more in network fees to move than it is worth, so nobody can ever collect it.
 * Payments holding only that much count as collected.
 */
export async function dustLimit(client: PublicClient): Promise<bigint> {
  return MOVE_GAS * 2n * (await tightPrice(client, 5n));
}

/**
 * Moves every token and all the HYPE at a stealth address to `to`. If it has no HYPE for gas, the relayer tops it
 * up with just enough. HYPE is swept last with an exact fee, so at most a few billionths of a HYPE stay behind.
 */
export async function collectAll({ client, privateKey, announcementTx, to, tokens, step }: CollectArgs): Promise<Hex | undefined> {
  const account = privateKeyToAccount(privateKey);
  const wallet = createWalletClient({ account, chain: activeChain, transport: rpcTransport() });
  const startHype = await client.getBalance({ address: account.address });
  let last: Hex | undefined;
  let sponsor: Address | undefined;

  if (tokens.length) {
    step('Working out the network fee…');
    const gas = await Promise.all(tokens.map((t) => client.estimateGas({ account: account.address, to: t.token, data: encodeTransfer(to, t.balance) })));
    const limits = gas.map((g) => (g * 110n) / 100n);
    let gasPrice = await tightPrice(client, 10n);
    const needed = limits.reduce((a, b) => a + b, 0n) * gasPrice;
    if (startHype < needed) {
      step('Covering the network fee for you…');
      const { data } = await api
        .post<{ sponsored: boolean; gasPrice?: string; from?: Address }>('/stealth/sponsor', { stealthAddress: account.address, announcementTx, to, tokens: tokens.map((t) => t.token) })
        .catch((e) => {
          throw new Error(e?.response?.data?.error ?? 'Could not cover the network fee right now. Please try again later.');
        });
      if (data.gasPrice) gasPrice = BigInt(data.gasPrice);
      if (data.sponsored) sponsor = data.from;
    }
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      step(`Moving ${t.symbol}…`);
      last = await wallet.writeContract({ address: t.token, abi: erc20Abi, functionName: 'transfer', args: [to, t.balance], gas: limits[i]!, gasPrice });
      await client.waitForTransactionReceipt({ hash: last });
    }
  }

  // HYPE the payment brought goes to `to`; what is left of a gas top-up goes back to whoever paid it.
  const dest = sponsor && startHype === 0n ? sponsor : to;
  for (let attempt = 0; attempt < 3; attempt++) {
    const [bal, gas, price] = await Promise.all([client.getBalance({ address: account.address }), client.estimateGas({ account: account.address, to: dest, value: 1n }), tightPrice(client, 2n)]);
    const cost = gas * price;
    if (bal <= cost * 2n) break;
    step('Moving HYPE…');
    try {
      last = await wallet.sendTransaction({ to: dest, value: bal - cost, gas, gasPrice: price });
      await client.waitForTransactionReceipt({ hash: last });
      break;
    } catch (e) {
      // the base fee moved between reading it and sending; read it again
      if (!/fee|underpriced|insufficient funds/i.test(String((e as Error)?.message ?? e))) throw e;
    }
  }
  return last;
}

function encodeTransfer(to: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
}
