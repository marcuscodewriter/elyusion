# Elyusion

[![CI](https://github.com/marcuscodewriter/elyusion/actions/workflows/ci.yml/badge.svg)](https://github.com/marcuscodewriter/elyusion/actions/workflows/ci.yml)

Zero-knowledge privacy suite for the Elysium EVM chain (Arbitrum Orbit L2 settling to HyperEVM, native token HYPE).

- **Private vault** - deposit any ERC-20 on Elysium or native HYPE (no deposit limit; anyone can open the pool for a new token) into a Groth16 UTXO pool (Poseidon, depth-20 Merkle tree, 2-in / 2-out), transfer privately, withdraw to any address.
- **Private swaps** - between any two shielded tokens with on-chain liquidity, routed by the KyberSwap aggregator across every Elysium DEX: withdraw from one pool, swap, re-shield into the other pool in one transaction.
- **Stealth payments** - ERC-5564 (scheme 1, secp256k1, view tags) send HYPE or any ERC-20, scan and sweep.
- **Bridge** - an in-app bridge on Relay's API: any token Relay supports, from any supported chain, into any token on Elysium. Works with a connected wallet or a deposit address.
- **Relayer + indexer** - a small Node server that submits private withdrawals and serves pool history. It is not a public API.

## Layout

```
src/         React app (Vite, Chakra UI deep-blue theme, wagmi / viem / RainbowKit)
contracts/   Solidity (Hardhat), Circom circuit, deploy + verify scripts, tests
server/      Express relayer + indexer (also serves the built site)
public/      static files, including the browser proving artifacts in public/circuits/
```

## Quick start

```bash
npm run install:all
cp .env.example .env         # every variable is documented inside
npm run contracts:test
npm run build                # type-check + production bundle in dist/
npm run dev                  # http://localhost:3003
npm run server:dev           # http://localhost:3004
```

## Where things go

| You need to provide | Put it in |
| --- | --- |
| Deployer private key, RPC URLs, owner / treasury, deploy parameters | `.env` |
| Contract addresses | Automatic: the deploy script writes `src/config/deployments.json`. Overrides: `VITE_*_ADDRESS` in `.env` |
| Relayer private key, CORS origins | `.env` or `server/.env` |
| WalletConnect project id, social links | `VITE_*` in `.env` (public, compiled into the bundle) |

Full walkthrough - mainnet deploy, gas budget, running the relayer and going live on one origin - is in [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

## Scripts

| Command | |
| --- | --- |
| `npm run dev` / `build` / `preview` / `lint` / `typecheck` | frontend |
| `npm run contracts:compile` / `contracts:test` | contracts |
| `npm run circuits:build` | recompile the circuit and regenerate the zkey + Solidity verifier (needs `circom`) |
| `npm run deploy:mainnet` | deploy and write `deployments.json` |
| `npm run abis` | export ABIs |
| `npm run server` / `server:dev` | relayer + indexer server |

## Status and warnings

- The contracts have not been audited.
- The proving key in `public/circuits/` comes from a single-party setup. Do a multi-party ceremony before holding real value (see the deployment guide, section 3).
- Privacy depends on usage: withdrawing the exact amount you deposited soon after depositing links the two. Use the relayer so the withdrawal does not come from your own wallet.
