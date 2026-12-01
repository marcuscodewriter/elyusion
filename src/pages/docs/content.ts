export type Block =
  | { t: 'h'; text: string }
  | { t: 'p'; text: string }
  | { t: 'ul'; items: string[] }
  | { t: 'code'; text: string; lang?: string };

export interface DocPage {
  slug: string;
  title: string;
  summary: string;
  blocks: Block[];
}

export const DOCS: DocPage[] = [
  {
    slug: 'welcome',
    title: 'Welcome',
    summary: 'What Elyusion is and what you can do with it.',
    blocks: [
      { t: 'p', text: 'Elyusion is a zero-knowledge privacy suite for the Elysium chain, an Arbitrum Orbit L2 that settles to HyperEVM and uses HYPE as its gas token. Everything runs from your browser and your own wallet: there is no account, no custody and no email.' },
      { t: 'h', text: 'Products' },
      { t: 'ul', items: [
        'Private vault: shield HYPE, USDC or any other ERC-20 into a Groth16 zero-knowledge pool, then withdraw to any address.',
        'Private swaps: swap between shielded assets in one transaction through Elysium\'s Uniswap V2 without linking the two sides.',
        'Private transfers: send shielded funds to another Elyusion address with hidden amounts.',
        'Stealth addresses: receive payments at one-time addresses (ERC-5564).',
      ] },
      { t: 'h', text: 'Network' },
      { t: 'ul', items: ['Elysium mainnet: chain ID 99901, RPC https://rpc.elysium.kinetiq.xyz', 'Elysium testnet: chain ID 99801, RPC https://testnet-rpc.elysium.kinetiq.xyz', 'Native token: HYPE (18 decimals)'] },
    ],
  },
  {
    slug: 'getting-started',
    title: 'Getting started',
    summary: 'Connect, bridge, shield and make your first private transfer.',
    blocks: [
      { t: 'h', text: '1. Connect a wallet on Elysium' },
      { t: 'p', text: 'Click "Connect wallet" and pick MetaMask, Rabby, Coinbase Wallet or any WalletConnect wallet. If your wallet is on another network, the app offers a one-click switch to Elysium. The Bridge page has an "Add network" button.' },
      { t: 'h', text: '2. Get HYPE or USDC on Elysium' },
      { t: 'p', text: 'Use the Bridge page. Pick the chain and token you already hold, choose HYPE or USDC on Elysium and confirm in your wallet; Relay handles the swap and the crossing, and the page tracks it until the funds land. Keep a small amount of HYPE for gas.' },
      { t: 'h', text: '3. Unlock your shielded account' },
      { t: 'p', text: 'Open the Vault and click "Unlock shielded account". Your wallet signs a fixed message (free, no transaction). Your shielded keys are derived from that signature and exist only in your browser, so the same wallet always recovers the same shielded funds on any device.' },
      { t: 'h', text: '4. Shield, then use your private balance' },
      { t: 'ul', items: ['Shield: deposit HYPE, USDC or any ERC-20 (use "+ Other token" to open a pool for a new token). Deposits have no size limit. The deposit itself is public.', 'Private swap / transfer: spend the shielded balance. Proofs are generated in your browser (a few seconds).', 'Unshield: withdraw to any address, ideally a fresh one, preferably through the relayer.'] },
      { t: 'h', text: 'Good habits' },
      { t: 'ul', items: ['Wait a while between shielding and unshielding, and avoid round-number amounts.', 'Use the relayer when available so your wallet never touches the pool contract.', 'Never sign messages for Elyusion on a site other than the official one.'] },
    ],
  },
  {
    slug: 'privacy-model',
    title: 'How privacy works',
    summary: 'The shielded pool, notes, proofs, relayers and what is (not) hidden.',
    blocks: [
      { t: 'p', text: 'Each asset has its own shielded pool contract (anyone can open the pool for a new ERC-20 through the pool factory) holding a Merkle tree (depth 20) of note commitments. A note is a (amount, public key, blinding) tuple hashed with Poseidon. Spending a note reveals a nullifier but not which note it belongs to.' },
      { t: 'h', text: 'Transactions' },
      { t: 'p', text: 'Every operation is one UTXO transaction with 2 inputs and 2 outputs, proven with a Groth16 circuit over BN254 (transaction.circom). The same circuit handles deposits, transfers and withdrawals; only the public amount differs.' },
      { t: 'ul', items: [
        'Deposit: public amount in, one private note out.',
        'Transfer: private notes in, a note for the recipient and a change note out.',
        'Withdraw: private notes in, public amount out to any address (a protocol fee applies).',
        'Swap: a withdrawal from the input pool and a deposit into the output pool, bound together by the swap router in one atomic transaction.',
      ] },
      { t: 'h', text: 'Encrypted notes' },
      { t: 'p', text: 'Output notes are encrypted to the recipient\'s encryption key (x25519 ECDH + ChaCha20-Poly1305) and stored in the commitment event, so recipients discover incoming funds by scanning the chain with their key. Elyusion addresses start with "ely1" and contain both public keys.' },
      { t: 'h', text: 'What is hidden and what is not' },
      { t: 'ul', items: ['Hidden: who owns which notes, amounts of transfers, link between a deposit and a withdrawal.', 'Visible: that an address deposited into the pool, deposit amounts, withdrawal amounts and recipients, and timing.', 'Metadata you leak yourself (reusing addresses, round amounts, instant withdrawals) can still de-anonymize you.'] },
      { t: 'h', text: 'Relayer' },
      { t: 'p', text: 'A relayer submits your proof and pays gas, taking a small fee from the withdrawn or transferred amount. This keeps your public address off the pool contract. The relayer cannot change recipients or amounts because they are bound to the proof.' },
      { t: 'h', text: 'Stealth addresses' },
      { t: 'p', text: 'Separately from the pool, the stealth registry implements ERC-5564 scheme 1 (secp256k1 with view tags). Senders derive a fresh address from your registered meta-address; only you can derive its private key.' },
    ],
  },
  {
    slug: 'contracts',
    title: 'Contracts & security',
    summary: 'The contracts, trust assumptions and known limitations.',
    blocks: [
      { t: 'ul', items: [
        'ElyusionShieldedPool: one per asset; verifies Groth16 proofs, tracks nullifiers and the Merkle tree, charges a withdrawal fee.',
        'ElyusionFeeSettler: receives every pool\'s protocol fee and private-swap surplus, swaps it to HYPE on Uniswap V2 and forwards it to the treasury. The relayer also swaps the token fees it earns to HYPE, so all earnings settle in HYPE.',
        'ElyusionPoolFactory: permissionless registry. Opens the pool for any ERC-20 with no deposit limit and wires it to the swap router.',
        'ElyusionPrivateSwapRouter: executes the atomic swap between two pools via Uniswap V2.',
        'ElyusionStealth: ERC-5564 announcer and meta-address registry.',
      ] },
      { t: 'h', text: 'Trust assumptions' },
      { t: 'ul', items: [
        'The Groth16 proving key comes from a development trusted setup unless you run your own ceremony (see DEPLOYMENT_GUIDE.md). A production deployment should use a multi-party ceremony.',
        'Pools ship with no deposit limit. The pool owner can still set one, pause new deposits (withdrawals always work) and change the fee within contract limits. The owner cannot move user funds.',
        'Fee-on-transfer and rebasing tokens are not supported: a deposit of such a token reverts or can leave the pool short. Only open pools for standard ERC-20s.',
        'The relayer sees proofs and public inputs only.',
      ] },
      { t: 'p', text: 'This software has not been audited. Do not deposit more than you can afford to lose.' },
    ],
  },
];
