# Privacy Policy

**Last Updated:** December 2, 2026

### 1. Introduction
Elyusion is an open-source protocol, a website and a Telegram bot. The website is non-custodial. The Telegram bot holds wallet keys for the users who set one up there (see section 6). This policy describes the data handling involved in each.

### 2. What We Do Not Collect
The web app does not ask for names, emails or identity documents, does not use cookies for tracking, and does not run analytics.

### 3. What Stays in Your Browser
On the website, your shielded keys, notes and stealth keys are derived from a wallet signature and processed locally in your browser. Zero-knowledge proofs are generated locally. These secrets are never sent to a server.

### 4. Blockchain Data
Everything you submit to the Elysium network (deposits, withdrawals, swaps, stealth announcements) is public and permanent. Shielded transfers and swaps hide amounts and links between sender and recipient, but the deposit into and the withdrawal from the shielded pool are visible on-chain.

### 5. Server Components
If the deployment you are using runs the optional server, it may process: relayer requests (a zero-knowledge proof and its public inputs, which are already public once submitted), and standard web server logs such as IP address and timestamp. Operators of a deployment are responsible for their own log retention.

### 6. Telegram Bot
If you use the Elyusion Telegram bot, the operator's server stores: your Telegram user id and username; your bot wallet's address and its private key, encrypted with a key held only by the server; any previous bot wallets you replaced (kept encrypted so their funds stay recoverable); your bot settings; and records of the trades and bridges you made through the bot (tokens, amounts, addresses, transaction hashes, status and times).

Because the bot signs for you, it also derives your bot wallet's vault keys and generates its zero-knowledge proofs on the server. Your vault activity stays private on-chain, but the operator's server can technically see the vault balances and history of bot wallets. If that matters to you, use the website, where these keys never leave your browser.

Telegram itself processes your messages under its own privacy policy. The bot only works in private chats, deletes the message you send when importing a key, and deletes exported keys from the chat after 60 seconds. To have your bot data deleted, export your key, move your funds, and contact the maintainers.

### 7. Third Parties
Wallet connection libraries and RPC providers may see your IP address and requests. Token prices, charts and details are fetched by the server from market data providers (such as GeckoTerminal). Bridges are quoted and executed through Relay. Trades are routed through the KyberSwap aggregator. These providers see the requests made to them. Choose providers you trust.

### 8. Security
On the website we have no custody of your assets, and the security of your wallet and keys is your responsibility. For Telegram bot wallets, keys are encrypted at rest and only decrypted in memory to sign what you ask for, but no system is perfectly secure: keep only what you are prepared to lose in a bot wallet, and secure your Telegram account.

### 9. Children
The Service is not intended for children below the legal age in their jurisdiction.

### 10. Changes
This policy may be updated from time to time. Continued use means you accept the changes.

### 11. Contact
Reach the maintainers through the links in the site footer.
