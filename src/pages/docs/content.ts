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
        'Vault: deposit any token on Elysium (any ERC-20, or native HYPE) into a Groth16 zero-knowledge pool, then withdraw to any address.',
        'Swap: trade any token in your vault for any other that has on-chain liquidity on Elysium, in one transaction, without linking the two sides.',
        'Transfer: send tokens from your vault to another member\'s private address with hidden amounts.',
        'Stealth: get paid in HYPE or any token at a brand-new address every time (ERC-5564).',
        'Bridge: swap any token on one chain for any token on another, with or without a connected wallet.',
      ] },
      { t: 'h', text: 'Network' },
      { t: 'ul', items: ['Elysium mainnet: chain ID 99901, RPC https://rpc.elysium.kinetiq.xyz', 'Elysium testnet: chain ID 99801, RPC https://testnet-rpc.elysium.kinetiq.xyz', 'Native token: HYPE (18 decimals)'] },
    ],
  },
  {
    slug: 'getting-started',
    title: 'Getting started',
    summary: 'Connect, bring tokens in, deposit and make your first private transfer.',
    blocks: [
      { t: 'h', text: '1. Connect a wallet on Elysium' },
      { t: 'p', text: 'Click "Connect wallet" and pick MetaMask, Rabby, Coinbase Wallet or any WalletConnect wallet. If your wallet is on another network, the app offers a one-click switch to Elysium. The Bridge page has an "Add Elysium to your wallet" button.' },
      { t: 'h', text: '2. Get tokens on Elysium' },
      { t: 'p', text: 'Use the Bridge page. Pick the chain and token you already hold and the token you want on Elysium, then confirm in your wallet, or choose "Send from anywhere" and send to a one-time deposit address. The page follows the transfer until the funds land. Keep a small amount of HYPE for network fees. See "Bridge" for details.' },
      { t: 'h', text: '3. Unlock your vault' },
      { t: 'p', text: 'Open the Vault and click "Unlock my vault". Your wallet signs a fixed message (free, no transaction). Your shielded keys are derived from that signature and exist only in your browser, so the same wallet always recovers the same shielded funds on any device.' },
      { t: 'h', text: '4. Deposit, then use your private balance' },
      { t: 'ul', items: ['Deposit: click the token button and pick from the tokens in your wallet (any ERC-20 or native HYPE). If yours is missing, click "+ Another token" at the bottom of the list and paste its address. If nobody has used that token in Elyusion yet, click "Add" first; anyone can, and it costs one transaction. Deposits have no size limit. The deposit itself is public.', 'Swap / Transfer: spend your vault balance privately. The proof is generated in your browser and takes a few seconds.', 'Withdraw: send to any address, ideally a brand-new one, with "Private delivery" switched on.'] },
      { t: 'h', text: 'Good habits' },
      { t: 'ul', items: ['Wait a while between depositing and withdrawing, and avoid round-number amounts.', 'Keep "Private delivery" on when it is available, so your wallet never touches the pool contract.', 'If a large withdrawal fails, click "Combine your balance" in the vault and try again.', 'Never sign messages for Elyusion on a site other than the official one.'] },
    ],
  },
  {
    slug: 'bridge',
    title: 'Bridge',
    summary: 'Move and swap tokens between any chains, with or without a wallet.',
    blocks: [
      { t: 'p', text: 'The bridge swaps any token on one chain for any token on another, including Elysium. It also works within a single chain as a plain swap. Everything happens on this site: quotes, signing and tracking.' },
      { t: 'h', text: 'With your wallet' },
      { t: 'ul', items: ['Choose "Use my wallet", pick what you are sending (From) and what you want (To), and enter an amount.', 'Check the quote: you will see the amount you receive, the fees, the price protection and the route.', 'Click the button and confirm in your wallet. Some tokens need a one-time approval first.', 'The page shows each step until the tokens arrive. Funds go to your own wallet unless you click "Change" and enter another address.'] },
      { t: 'h', text: 'Without a wallet ("Send from anywhere")' },
      { t: 'ul', items: ['Choose "Send from anywhere", pick the tokens and amount, and enter the address that should receive the funds.', 'Click "Get deposit address". You get a one-time address and a QR code.', 'Send exactly the amount shown, on the chain shown, from any wallet or exchange.', 'Keep the page open or come back later: the transfer is saved in this browser and tracked automatically.'] },
      { t: 'h', text: 'Price protection' },
      { t: 'p', text: 'Prices can move while a transfer is in flight. Price protection is the most the price may move against you before the transfer is cancelled and refunded. "Auto" picks a safe value for each route; you can set your own from the settings button on the bridge.' },
      { t: 'h', text: 'Fees' },
      { t: 'ul', items: ['Network fee: the gas for the transaction you send.', 'Bridge fee: covers delivering your tokens and paying gas on the receiving chain.', 'Price impact: how much the size of your trade moves the price.'] },
      { t: 'h', text: 'Tracking and refunds' },
      { t: 'p', text: 'Every transfer has a bridge ID. Paste it into "Track a bridge" to see its status, or sign a free message with your wallet to list all of your own bridges. Nobody else can look up your history by wallet address. If a transfer cannot be completed, the funds are refunded to the sending side automatically.' },
    ],
  },
  {
    slug: 'stealth',
    title: 'Stealth payments',
    summary: 'Get paid at a new address every time, and collect what you receive.',
    blocks: [
      { t: 'p', text: 'Normally every payment to your wallet is visible on your wallet\'s public history. With stealth payments, each payment lands at a brand-new address that only you can open, so nobody can see who paid you or add up what you received.' },
      { t: 'h', text: 'Receiving' },
      { t: 'ul', items: ['Open Stealth, then Receive, and click "Set up private receiving". This is a free signature.', 'Click "Turn on for my wallet". This is one transaction, and afterwards anyone can pay your normal wallet address privately.', 'Click "Check for payments" whenever you want to see what has arrived.', 'Click "Collect" to move HYPE to your wallet, or to a brand-new address for the most privacy.'] },
      { t: 'h', text: 'Collecting any token' },
      { t: 'p', text: '"Check for payments" lists every payment address with everything it holds: HYPE and any other token. "Collect" moves all of it to your wallet, or to the address you enter. Moving a token needs a little HYPE for the network fee; if the payment address has none, Elyusion\'s relayer sends just enough to cover it, free of charge (within a daily limit).' },
      { t: 'p', text: '"Copy key" is a backup: import that key into a wallet such as MetaMask or Rabby ("Import account" with a private key) to open the payment address there. Treat the key like a password: anyone who has it can move those funds.' },
      { t: 'h', text: 'Sending' },
      { t: 'ul', items: ['Open Stealth, then Send. Pick a token and paste the recipient\'s wallet address. They need to have turned on private receiving.', 'If they gave you a private receiving code instead, click "Have a receiving code instead?" and paste it.', 'Enter an amount and click "Send privately". The payment goes to a fresh address that only they can open.'] },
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
      { t: 'h', text: 'Private delivery (relayer)' },
      { t: 'p', text: 'With "Private delivery" on, Elyusion\'s relayer submits your proof and pays gas, taking a small fee from the withdrawn or transferred amount. This keeps your public address off the pool contract. The relayer cannot change recipients or amounts because they are bound to the proof.' },
      { t: 'h', text: 'Stealth addresses' },
      { t: 'p', text: 'Separately from the pool, the stealth registry implements ERC-5564 scheme 1 (secp256k1 with view tags). Senders derive a fresh address from your registered meta-address (the "private receiving code" in the app) and can send HYPE or any ERC-20 to it; only you can derive its private key.' },
    ],
  },
  {
    slug: 'contracts',
    title: 'Contracts & security',
    summary: 'The contracts, trust assumptions and known limitations.',
    blocks: [
      { t: 'ul', items: [
        'ElyusionShieldedPool: one per asset; verifies Groth16 proofs, tracks nullifiers and the Merkle tree, charges a withdrawal fee.',
        'ElyusionFeeSettler: receives every pool\'s protocol fee and private-swap surplus, swaps it to HYPE through Elysium\'s on-chain liquidity and forwards it to the treasury. The relayer also swaps the token fees it earns to HYPE, so all earnings settle in HYPE.',
        'ElyusionPoolFactory: permissionless registry. Opens the pool for any ERC-20 with no deposit limit and wires it to the swap router.',
        'ElyusionPrivateSwapRouter: executes the atomic swap between two pools through Elysium\'s on-chain liquidity (a constant-product AMM).',
        'ElyusionStealth: ERC-5564 announcer and meta-address registry.',
      ] },
      { t: 'h', text: 'Trust assumptions' },
      { t: 'ul', items: [
        'The Groth16 proving key comes from a development trusted setup unless a multi-party ceremony has been run for this deployment. A production deployment should use one.',
        'Pools ship with no deposit limit. The pool owner can still set one, pause new deposits (withdrawals always work) and change the fee within contract limits. The owner cannot move user funds.',
        'Fee-on-transfer and rebasing tokens are not supported: a deposit of such a token reverts or can leave the pool short. Only open pools for standard ERC-20s.',
        'The relayer sees proofs and public inputs only.',
      ] },
      { t: 'p', text: 'This software has not been audited. Do not deposit more than you can afford to lose.' },
    ],
  },
  {
    slug: 'faq',
    title: 'FAQ',
    summary: 'Short answers to common questions.',
    blocks: [
      { t: 'h', text: 'Do I need an account?' },
      { t: 'p', text: 'No. Your wallet is your account. Signing one free message unlocks your vault, and the same wallet always unlocks the same funds on any device.' },
      { t: 'h', text: 'What is the difference between my wallet address and my private address?' },
      { t: 'p', text: 'Your wallet address (0x…) is public. Your private address (ely1…) is shown at the top of your vault, and people use it to send to your vault with Transfer. Sharing it does not reveal your balance.' },
      { t: 'h', text: 'Which tokens can I use?' },
      { t: 'p', text: 'Any token on Elysium. The token list shows what is in your wallet; if yours is missing, add it with "+ Another token". Tokens that take a cut on every transfer, or whose balances change on their own, do not work.' },
      { t: 'h', text: 'Why can people see my deposit?' },
      { t: 'p', text: 'Moving tokens into the vault is a normal public transaction. What happens after that (who you pay, how much, what you swap and where you withdraw to) is private.' },
      { t: 'h', text: 'What does "Private delivery" do?' },
      { t: 'p', text: 'It lets Elyusion send the transaction for you, so your wallet never appears next to your withdrawal, transfer or swap. A small fee comes out of your vault balance.' },
      { t: 'h', text: 'A large withdrawal or transfer fails. What do I do?' },
      { t: 'p', text: 'Your balance may be split into many small pieces. Click "Combine your balance" in the vault, wait for it to finish, then try again.' },
      { t: 'h', text: 'I lost access to this browser. Are my funds gone?' },
      { t: 'p', text: 'No. Connect the same wallet on any device and unlock your vault again. Your balance is rebuilt from the chain.' },
      { t: 'h', text: 'Where can I see how Elyusion is doing?' },
      { t: 'p', text: 'The Analytics page shows live totals: token price, market cap, supply, holders and burns, value held in the vault, volume across the vault, swaps and stealth payments, and bridge volume. It only ever shows totals, never who did what. Private transfer amounts are hidden by design, so they are counted but not added to volume.' },
      { t: 'h', text: 'Where do the fees go?' },
      { t: 'p', text: 'Protocol fees are shown before you confirm and are collected in HYPE by the Elyusion treasury.' },
    ],
  },
];
