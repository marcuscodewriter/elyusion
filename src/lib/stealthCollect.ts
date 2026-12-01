import { createWalletClient, encodeFunctionData, erc20Abi, getAbiItem, http, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { activeChain } from '../config/chains';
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
  const latest = await client.getBlockNumber();
  let start = fromBlock;
  let span = 500_000n;
  while (start <= latest) {
    const end = start + span - 1n > latest ? latest : start + span - 1n;
    try {
      const logs = await client.getLogs({ event: transferEvent, args: { to: addresses }, fromBlock: start, toBlock: end });
      for (const l of logs) tokens.add(lc(l.address));
      start = end + 1n;
    } catch (e) {
      if (span <= 1_000n) throw e;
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
  /** HYPE the payment itself brought, which is swept last */
  hype: bigint;
  step: (s: string) => void;
}

/** Moves every token and the HYPE at a stealth address to `to`. If it has no HYPE for gas, the relayer tops it up. */
export async function collectAll({ client, privateKey, announcementTx, to, tokens, hype, step }: CollectArgs): Promise<Hex | undefined> {
  const account = privateKeyToAccount(privateKey);
  const wallet = createWalletClient({ account, chain: activeChain, transport: http(activeChain.rpcUrls.default.http[0]) });
  let gasPrice = await client.getGasPrice();
  let last: Hex | undefined;

  if (tokens.length) {
    step('Working out the network fee…');
    const gas = await Promise.all(tokens.map((t) => client.estimateGas({ account: account.address, to: t.token, data: encodeTransfer(to, t.balance) })));
    const needed = gas.reduce((a, b) => a + b, 0n) * gasPrice * 2n;
    const have = await client.getBalance({ address: account.address });
    if (have < needed) {
      step('Covering the network fee for you…');
      const { data } = await api
        .post<{ sponsored: boolean; gasPrice?: string }>('/stealth/sponsor', { stealthAddress: account.address, announcementTx, to, tokens: tokens.map((t) => t.token) })
        .catch((e) => {
          throw new Error(e?.response?.data?.error ?? 'Could not cover the network fee right now. Please try again later.');
        });
      if (data.gasPrice) gasPrice = BigInt(data.gasPrice);
    }
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      step(`Moving ${t.symbol}…`);
      last = await wallet.writeContract({ address: t.token, abi: erc20Abi, functionName: 'transfer', args: [to, t.balance], gas: (gas[i]! * 12n) / 10n, gasPrice });
      await client.waitForTransactionReceipt({ hash: last });
    }
  }

  if (hype > 0n) {
    const gas = await client.estimateGas({ account: account.address, to, value: 1n });
    const price = await client.getGasPrice();
    const cost = (gas * price * 15n) / 10n;
    const bal = await client.getBalance({ address: account.address });
    if (bal > cost) {
      step('Moving HYPE…');
      last = await wallet.sendTransaction({ to, value: bal - cost, gas: (gas * 12n) / 10n, gasPrice: price });
      await client.waitForTransactionReceipt({ hash: last });
    } else if (!tokens.length) {
      throw new Error('This payment is too small to cover the network fee');
    }
  }
  return last;
}

function encodeTransfer(to: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
}
