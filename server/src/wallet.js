import { createWalletClient, encodeFunctionData, keccak256 } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { config } from './config.js';
import { publicClient, transport } from './chain.js';

export const account = config.relayer.enabled ? privateKeyToAccount(config.relayer.privateKey) : null;
export const wallet = account ? createWalletClient({ account, chain: config.chain, transport: transport() }) : null;

// Every transaction from the relayer wallet goes through this queue so two sends never reuse a nonce.
let chainTail = Promise.resolve();
export const serial = (fn) => {
  const run = chainTail.then(fn, fn);
  chainTail = run.catch(() => undefined);
  return run;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Signs locally, then broadcasts. An RPC can time out or error after the network has already accepted the
 * transaction (and the fallback transport may resend it, which fails as "already known"). Reporting that as a
 * failure would tell a user their withdrawal failed when it went through, so the hash is checked before giving up.
 */
export async function broadcast(tx) {
  const prepared = await wallet.prepareTransactionRequest(tx);
  const raw = await wallet.signTransaction(prepared);
  const hash = keccak256(raw);
  try {
    await wallet.sendRawTransaction({ serializedTransaction: raw });
  } catch (e) {
    for (let i = 0; i < 4; i++) {
      if (await publicClient.getTransaction({ hash }).catch(() => null)) return hash;
      await sleep(750);
    }
    throw e;
  }
  return hash;
}

/** `broadcast` for a request returned by `simulateContract`. */
export const broadcastContract = ({ address, abi, functionName, args, value }) =>
  broadcast({ to: address, data: encodeFunctionData({ abi, functionName, args }), value: value ?? 0n });
