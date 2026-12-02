import { createWalletClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { config } from './config.js';
import { transport } from './chain.js';

export const account = config.relayer.enabled ? privateKeyToAccount(config.relayer.privateKey) : null;
export const wallet = account ? createWalletClient({ account, chain: config.chain, transport: transport() }) : null;

// Every transaction from the relayer wallet goes through this queue so two sends never reuse a nonce.
let chainTail = Promise.resolve();
export const serial = (fn) => {
  const run = chainTail.then(fn, fn);
  chainTail = run.catch(() => undefined);
  return run;
};
