import './env';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bot, GrammyError, InlineKeyboard, webhookCallback, type Context } from 'grammy';
import { formatUnits, isAddress, parseUnits, type Address, type Hex } from 'viem';
import { api } from '../../src/lib/api';
import { fetchTokenInfo, type TokenInfo, type TrendingToken } from '../../src/lib/market';
import { setCircuitFiles } from '../../src/lib/shielded/prover';
import { DeliveryError } from '../../src/lib/shielded/trade';
import { isNative, type Quote } from '../../src/lib/bridge';
import { explorerTx } from '../../src/config/chains';
import { botConfig } from './config';
import {
  chainById,
  chainChoices,
  createDepositOrder,
  quoteDraft,
  refreshOrder,
  runWalletBridge,
  sourceBalance,
  startOrderWatcher,
  takesBotWallet,
  tokenChoices,
  userOrders,
  validRecipient,
  type BridgeDraft,
} from './bridging';
import { flushAll, getUser, orders, saveUser, type BotUser, type BridgeOrder } from './store';
import { formatAmount, isBusy, prepareTrade, rememberToken, runTrade, type AmountSpec, type PreparedTrade, type Side } from './trading';
import { code, esc, homeKeyboard, homeText, HTML, link, orderLine, orderText, planText, short, tokenCard, tokenKeyboard, txLink } from './ui';
import { forgetVault, vaultBalances, walletBalances, withdrawAll } from './vault';
import { checkWalletSecret, newPrivateKey, openKey, parsePrivateKey, publicClient, sealKey, walletFor } from './wallet';
import { privateKeyToAccount } from 'viem/accounts';

// ---- per-user session (memory only; a restart just drops a half-typed answer) ------------------------
type Pending =
  | { kind: 'import' }
  | { kind: 'buy-amount'; token: string }
  | { kind: 'sell-amount'; token: string }
  | { kind: 'send-address' }
  | { kind: 'send-amount'; to: Address }
  | { kind: 'bridge-token-search'; which: 'from' | 'to' }
  | { kind: 'bridge-amount' }
  | { kind: 'bridge-recipient' }
  | { kind: 'bridge-refund' };

interface Session {
  pending?: Pending;
  prepared?: PreparedTrade;
  bridge?: BridgeDraft;
  bridgeQuote?: Quote;
  send?: { to: Address; amount: bigint };
  hits: number[];
}

const sessions = new Map<number, Session>();
const session = (id: number): Session => {
  let s = sessions.get(id);
  if (!s) sessions.set(id, (s = { hits: [] }));
  return s;
};

const TERMS = [
  '<b>Before you start</b>',
  '',
  'This bot creates or imports a wallet that <b>the bot holds for you</b>. Its private key is stored encrypted on Elyusion\'s server so the bot can trade when you tap a button.',
  '',
  '• Anyone who gets your Telegram account can trade and withdraw with this wallet. Protect your Telegram with a password and 2-step verification.',
  '• Only keep what you are prepared to lose. Export your key and keep a copy somewhere safe; if our server or your Telegram account is lost, the key is the only way back.',
  '• Do not import a key you use elsewhere for large amounts.',
  '• Trades and bridges are final. Prices move, tokens can be scams, and network or third-party failures happen. Elyusion is not liable for losses.',
  '• Elyusion provides software, not financial advice, custody insurance or a bank account.',
  '',
  `By tapping "I agree" you accept the ${link(`${botConfig.siteUrl}/tos`, 'Terms of Service')} and ${link(`${botConfig.siteUrl}/privacy`, 'Privacy Policy')}, including the section on Telegram bot wallets.`,
].join('\n');

const HELP = [
  '<b>How it works</b>',
  '',
  'Paste a token contract address on Elysium to see its price and chart and to buy or sell it. Every trade runs through the Elyusion vault: your HYPE goes in, the swap happens privately, and the tokens come back to your wallet (or stay in your vault if you choose that in /settings).',
  '',
  '/wallet: address, balance, deposit, send out, export key',
  '/vault: private balances, withdraw them to your wallet',
  '/bridge: move funds between chains, in or out (works without a bot wallet using a deposit address)',
  '/orders: your bridges and their status',
  '/trending: most active Elysium tokens',
  '/settings: price protection, where results go, confirmations',
  '/terms: the terms you agreed to',
].join('\n');

const DESCRIPTION = [
  'Private trading on Elysium.',
  '',
  'Paste any token address to see its price and chart, then buy or sell it through the Elyusion vault, so the trade cannot be traced back to your wallet. Bridge in or out from Ethereum, Base, Arbitrum, Solana, Bitcoin and more.',
  '',
  'The bot holds a wallet for you, encrypted on our server. Back up its key with /wallet and only keep what you are prepared to lose.',
].join('\n');
const SHORT_DESCRIPTION = 'Private trading on Elysium. Buy and sell any token through the Elyusion vault, and bridge in from any chain.';

// ---- helpers ------------------------------------------------------------------------------------------
const errText = (e: unknown) => {
  const m = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? String(e);
  if (/insufficient funds/i.test(m)) return 'Not enough HYPE in your wallet for the network fee.';
  return m.split('\n')[0]!.slice(0, 400);
};

const tokenCache = new Map<string, { at: number; t: TokenInfo }>();
async function token(addr: string, fresh = false): Promise<TokenInfo> {
  const k = addr.toLowerCase();
  const hit = tokenCache.get(k);
  if (hit && !fresh && Date.now() - hit.at < 30_000) return hit.t;
  const t = await fetchTokenInfo(addr);
  tokenCache.set(k, { at: Date.now(), t });
  return t;
}

/** Edits a status message at most every 1.5 s, always showing the newest step. */
function progressEditor(ctx: Context, chatId: number, messageId: number, title: string) {
  let last = 0;
  let pending: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  const flush = () => {
    timer = undefined;
    if (!pending) return;
    const text = pending;
    pending = undefined;
    last = Date.now();
    ctx.api.editMessageText(chatId, messageId, `${title}\n\n${esc(text)}`, HTML).catch(() => undefined);
  };
  return (s: string) => {
    pending = s;
    if (timer) return;
    timer = setTimeout(flush, Math.max(0, 1500 - (Date.now() - last)));
  };
}

async function showHome(ctx: Context, user: BotUser, edit = false) {
  const hype = user.wallet ? await publicClient.getBalance({ address: user.wallet.address }).catch(() => undefined) : undefined;
  const text = homeText(user, hype);
  if (edit) await ctx.editMessageText(text, { ...HTML, reply_markup: homeKeyboard(user) }).catch(() => ctx.reply(text, { ...HTML, reply_markup: homeKeyboard(user) }));
  else await ctx.reply(text, { ...HTML, reply_markup: homeKeyboard(user) });
}

async function showToken(ctx: Context, user: BotUser, addr: string, edit = false) {
  const t = await token(addr, edit);
  const bal = user.wallet ? await walletBalances(user.wallet.address, t.native ? undefined : t.address).catch(() => undefined) : undefined;
  const text = tokenCard(t, user, bal);
  const opts = { ...HTML, reply_markup: t.native ? undefined : tokenKeyboard(t, user) };
  if (edit) await ctx.editMessageText(text, opts).catch((e) => (e instanceof GrammyError && /not modified/.test(e.description) ? undefined : ctx.reply(text, opts)));
  else await ctx.reply(text, opts);
}

/** Circuit files: BOT_CIRCUIT_* when set, otherwise the copies shipped with the site (repo public/ or the built dist/). */
function circuitFiles() {
  if (botConfig.circuits.wasm && botConfig.circuits.zkey) return botConfig.circuits;
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const dir of ['../../public/circuits', '../../dist/circuits', '../public/circuits']) {
    const wasm = path.resolve(here, dir, 'transaction.wasm');
    const zkey = path.resolve(here, dir, 'transaction_final.zkey');
    if (fs.existsSync(wasm) && fs.existsSync(zkey)) return { wasm, zkey };
  }
  throw new Error('Circuit files not found: set BOT_CIRCUIT_WASM and BOT_CIRCUIT_ZKEY');
}

const setupKeyboard = () => new InlineKeyboard().text('Create a new wallet', 'w:new').row().text('Import a private key', 'w:import').row().text('🌉 Just bridge, no wallet', 'br:start');

// ---- trading --------------------------------------------------------------------------------------------
async function startTrade(ctx: Context, user: BotUser, addr: string, side: Side, amount: AmountSpec) {
  if (!user.wallet) return ctx.reply('Set up a wallet first.', { reply_markup: setupKeyboard() });
  if (isBusy(user.id)) return ctx.reply('You already have a trade running. Wait for it to finish.');
  const t = await token(addr);
  const msg = await ctx.reply(`Getting a price for ${esc(t.symbol)}…`, HTML);
  try {
    const prepared = await prepareTrade(user, t, side, amount);
    session(user.id).prepared = prepared;
    if (user.settings.confirm) {
      await ctx.api.editMessageText(msg.chat.id, msg.message_id, planText(side, t, prepared.plan, prepared.needsPool), {
        ...HTML,
        reply_markup: new InlineKeyboard().text('✅ Confirm', 'cf').text('✖ Cancel', 'cx'),
      });
    } else {
      await executePrepared(ctx, user, prepared, msg.chat.id, msg.message_id);
    }
  } catch (e) {
    await ctx.api.editMessageText(msg.chat.id, msg.message_id, `❌ ${esc(errText(e))}`, HTML);
  }
}

async function executePrepared(ctx: Context, user: BotUser, prepared: PreparedTrade, chatId: number, messageId: number) {
  const t = prepared.token;
  const title = `<b>${prepared.side === 'buy' ? 'Buying' : 'Selling'} ${esc(t.symbol)}</b>`;
  const step = progressEditor(ctx, chatId, messageId, title);
  step('Starting…');
  try {
    const res = await runTrade(user, prepared, step);
    const outPool = prepared.plan.poolOut;
    const links = [txLink(res.swapHash, 'trade'), res.withdrawHash ? txLink(res.withdrawHash, 'delivery') : ''].filter(Boolean).join(' · ');
    await new Promise((r) => setTimeout(r, 1600));
    await ctx.api.editMessageText(
      chatId,
      messageId,
      [
        `✅ <b>${prepared.side === 'buy' ? 'Bought' : 'Sold'} ${esc(t.symbol)}</b>`,
        `Received at least ${formatAmount(res.received, outPool.decimals)} ${esc(outPool.symbol)} in your ${res.delivery}.`,
        res.delivery === 'wallet' ? 'Anything filled above the minimum was sent to your wallet too.' : 'It stays private in your vault until you withdraw it (/vault).',
        links,
      ].join('\n'),
      { ...HTML, reply_markup: new InlineKeyboard().text('↻ Token', `t:${t.address}`).text('🏠 Menu', 'home') },
    );
  } catch (e) {
    if (e instanceof DeliveryError) rememberToken(user, t, prepared.side, e.swapHash);
    await new Promise((r) => setTimeout(r, 1600));
    await ctx.api.editMessageText(chatId, messageId, `${e instanceof DeliveryError ? '⚠️' : '❌'} ${esc(errText(e))}`, {
      ...HTML,
      reply_markup: e instanceof DeliveryError ? new InlineKeyboard().text('🔒 Open vault', 'v') : new InlineKeyboard().text('↻ Token', `t:${t.address}`),
    });
  }
}

// ---- bridge wizard ---------------------------------------------------------------------------------------
async function bridgeChainStep(ctx: Context, draft: BridgeDraft, which: 'from' | 'to', page = 0) {
  const list = await chainChoices({ sending: which === 'from', walletOnly: which === 'from' && draft.mode === 'wallet' });
  const per = 12;
  const kb = new InlineKeyboard();
  list.slice(page * per, page * per + per).forEach((c, i) => {
    kb.text(c.name, `br:${which}:${c.id}`);
    if (i % 3 === 2) kb.row();
  });
  kb.row();
  if (page > 0) kb.text('‹ Prev', `br:${which}p:${page - 1}`);
  if ((page + 1) * per < list.length) kb.text('More ›', `br:${which}p:${page + 1}`);
  kb.row().text('✖ Cancel', 'br:cancel');
  const title = which === 'from' ? (draft.mode === 'wallet' ? 'Send from your bot wallet on which chain?' : 'Which chain are you sending from?') : 'Which chain should receive?';
  await ctx.editMessageText(`<b>Bridge</b>\n\n${title}`, { ...HTML, reply_markup: kb });
}

/** `term` searches Relay; `reply` sends a new message (after a typed search) instead of editing the menu. */
async function bridgeTokenStep(ctx: Context, draft: BridgeDraft, which: 'from' | 'to', opts: { page?: number; term?: string; reply?: boolean } = {}) {
  const chain = which === 'from' ? draft.from! : draft.to!;
  const page = opts.page ?? 0;
  if (page === 0 || !draft.choices) draft.choices = await tokenChoices(chain, opts.term);
  const list = draft.choices;
  const per = 16;
  const kb = new InlineKeyboard();
  list.slice(page * per, page * per + per).forEach((t, i) => {
    kb.text(`${t.verified === false ? '⚠️ ' : ''}${t.symbol}`.slice(0, 24), `br:${which}t:${page * per + i}`);
    if (i % 4 === 3) kb.row();
  });
  kb.row();
  if (page > 0) kb.text('‹ Prev', `br:${which}tp:${page - 1}`);
  if ((page + 1) * per < list.length) kb.text('More ›', `br:${which}tp:${page + 1}`);
  kb.row().text('🔎 Search or paste address', `br:${which}ts`).row().text('✖ Cancel', 'br:cancel');
  const head = opts.term
    ? list.length
      ? `Results for "${esc(opts.term)}" on ${esc(chain.name)}:`
      : `Nothing found for "${esc(opts.term)}" on ${esc(chain.name)}. Try another name or paste the token address.`
    : `Which token ${which === 'from' ? 'are you sending' : 'should arrive'} on ${esc(chain.name)}?`;
  const warn = list.some((t) => t.verified === false) ? '\n⚠️ = not verified by Relay. Check the address before you bridge.' : '';
  const text = `<b>Bridge</b>\n\n${head}${warn}`;
  if (opts.reply) await ctx.reply(text, { ...HTML, reply_markup: kb });
  else await ctx.editMessageText(text, { ...HTML, reply_markup: kb });
}

async function bridgeAmountStep(ctx: Context, user: BotUser, draft: BridgeDraft) {
  session(user.id).pending = { kind: 'bridge-amount' };
  const bal = await sourceBalance(user, draft).catch(() => undefined);
  const balText = bal !== undefined ? `\nYour bot wallet has ${formatAmount(bal, draft.fromToken!.decimals)} ${esc(draft.fromToken!.symbol)} on ${esc(draft.from!.name)}.` : '';
  await ctx.reply(`<b>Bridge</b>\n\nHow much ${esc(draft.fromToken!.symbol)}? Type an amount${bal !== undefined ? ' or "max"' : ''}.${balText}`, HTML);
}

async function bridgeRecipientStep(ctx: Context, user: BotUser, draft: BridgeDraft) {
  session(user.id).pending = { kind: 'bridge-recipient' };
  const kb = user.wallet && takesBotWallet(draft.to) ? new InlineKeyboard().text('My bot wallet', 'br:self') : undefined;
  await ctx.reply(`<b>Bridge</b>\n\nWhich ${esc(draft.to!.name)} address should receive the funds? Type it${kb ? ', or use your bot wallet' : ''}.`, { ...HTML, reply_markup: kb });
}

async function bridgeQuoteStep(ctx: Context, user: BotUser) {
  const s = session(user.id);
  const draft = s.bridge!;
  s.pending = undefined;
  const msg = await ctx.reply('Getting a bridge quote…');
  try {
    const q = await quoteDraft(user, draft);
    s.bridgeQuote = q;
    const d = q.details;
    const fees = Object.entries(q.fees)
      .filter(([k, v]) => k !== 'currency' && v && typeof v === 'object' && 'amountUsd' in (v as object))
      .map(([k, v]) => `${k} $${Number((v as { amountUsd?: string }).amountUsd ?? 0).toFixed(2)}`)
      .join(' · ');
    const text = [
      '<b>Bridge quote</b>',
      '',
      `Send: <b>${esc(d.currencyIn?.amountFormatted ?? '?')} ${esc(draft.fromToken!.symbol)}</b> on ${esc(draft.from!.name)}`,
      `Receive: <b>≈ ${esc(d.currencyOut?.amountFormatted ?? '?')} ${esc(draft.toToken!.symbol)}</b> on ${esc(draft.to!.name)}`,
      `To: ${code(draft.recipient!)}`,
      d.timeEstimate ? `Time: about ${d.timeEstimate < 60 ? `${d.timeEstimate} s` : `${Math.round(d.timeEstimate / 60)} min`}` : '',
      fees ? `Fees: ${esc(fees)}` : '',
      d.totalImpact?.percent ? `Total cost vs. market: ${esc(d.totalImpact.percent)}%` : '',
      '',
      draft.mode === 'wallet' ? 'The bot wallet sends this when you confirm.' : 'You will get a deposit address to send to from any wallet or exchange.',
    ]
      .filter((l) => l !== '')
      .join('\n');
    await ctx.api.editMessageText(msg.chat.id, msg.message_id, text, {
      ...HTML,
      reply_markup: new InlineKeyboard().text(draft.mode === 'wallet' ? '✅ Send now' : '✅ Get deposit address', 'br:go').text('✖ Cancel', 'br:cancel'),
    });
  } catch (e) {
    await ctx.api.editMessageText(msg.chat.id, msg.message_id, `❌ ${esc(errText(e))}`, { ...HTML, reply_markup: new InlineKeyboard().text('Start again', 'br:start') });
  }
}

// ---- bot --------------------------------------------------------------------------------------------------
export async function startBot(opts: { app?: { post: (path: string, handler: unknown) => void } } = {}) {
  if (!botConfig.token) return;
  if (!botConfig.walletSecret) {
    console.warn('[bot] TELEGRAM_BOT_TOKEN is set but BOT_WALLET_SECRET is missing: the bot stays off');
    return;
  }
  checkWalletSecret();
  if (botConfig.internalToken) api.defaults.headers.common['x-ely-internal'] = botConfig.internalToken;
  const circuits = circuitFiles();
  setCircuitFiles(circuits);

  const bot = new Bot(botConfig.token, botConfig.apiRoot ? { client: { apiRoot: botConfig.apiRoot } } : undefined);

  // private chats only: wallet details never belong in a group
  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== 'private') return;
    if (!ctx.from) return;
    const s = session(ctx.from.id);
    const now = Date.now();
    s.hits = s.hits.filter((t) => now - t < 10_000);
    if (s.hits.length >= 20) return;
    s.hits.push(now);
    await next();
  });

  const userOf = (ctx: Context) => getUser(ctx.from!.id, ctx.from!.username);

  const needWallet = async (ctx: Context, user: BotUser) => {
    if (user.wallet) return true;
    if (!user.termsAcceptedAt) await ctx.reply(TERMS, { ...HTML, reply_markup: new InlineKeyboard().text('I agree', 'terms:ok') });
    else await ctx.reply('Set up a wallet first, or bridge without one.', { reply_markup: setupKeyboard() });
    return false;
  };
  /** Bridging by deposit address needs no wallet, only the accepted terms. */
  const needTerms = async (ctx: Context, user: BotUser) => {
    if (user.termsAcceptedAt) return true;
    await ctx.reply(TERMS, { ...HTML, reply_markup: new InlineKeyboard().text('I agree', 'terms:ok') });
    return false;
  };

  bot.command('start', async (ctx) => {
    const user = userOf(ctx);
    session(user.id).pending = undefined;
    const arg = ctx.match?.trim();
    if (!user.wallet) return needWallet(ctx, user);
    if (arg && isAddress(arg, { strict: false })) return showToken(ctx, user, arg);
    return showHome(ctx, user);
  });
  bot.command(['menu', 'home'], (ctx) => showHome(ctx, userOf(ctx)));
  bot.command('help', (ctx) => ctx.reply(HELP, HTML));
  bot.command('terms', (ctx) => ctx.reply(TERMS.replace(/By tapping[\s\S]*$/, `Full text: ${link(`${botConfig.siteUrl}/tos`, 'Terms of Service')} · ${link(`${botConfig.siteUrl}/privacy`, 'Privacy Policy')}`), HTML));

  bot.callbackQuery('terms:ok', async (ctx) => {
    const user = userOf(ctx);
    user.termsAcceptedAt = Date.now();
    saveUser(user);
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
    if (!user.wallet)
      await ctx.reply('Do you want a new wallet, or to import one you already have? To only move funds between chains, you can bridge without a wallet.', { reply_markup: setupKeyboard() });
    else await showHome(ctx, user);
  });

  bot.callbackQuery('home', async (ctx) => {
    await ctx.answerCallbackQuery();
    await showHome(ctx, userOf(ctx), true);
  });

  // ---- wallet ----
  const walletText = async (user: BotUser) => {
    const w = user.wallet!;
    const hype = await publicClient.getBalance({ address: w.address }).catch(() => undefined);
    return [
      '<b>Your bot wallet</b>',
      code(w.address),
      hype !== undefined ? `HYPE: <b>${formatAmount(hype, 18, 6)}</b>` : '',
      '',
      'Send HYPE on Elysium to this address to start trading, or bridge in from another chain with /bridge. The same address works on every EVM chain.',
      w.imported ? 'This wallet was imported.' : '',
    ]
      .filter((l) => l !== '')
      .join('\n');
  };
  const walletKeyboard = () =>
    new InlineKeyboard().text('🌉 Bridge in', 'br:start').text('📤 Send HYPE out', 'w:send').row().text('🔑 Export private key', 'w:export').text('♻️ Replace wallet', 'w:replace').row().text('« Menu', 'home');

  bot.command('wallet', async (ctx) => {
    const user = userOf(ctx);
    if (!(await needWallet(ctx, user))) return;
    await ctx.reply(await walletText(user), { ...HTML, reply_markup: walletKeyboard() });
  });
  bot.callbackQuery('w', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (!(await needWallet(ctx, user))) return;
    await ctx.editMessageText(await walletText(user), { ...HTML, reply_markup: walletKeyboard() }).catch(() => undefined);
  });
  bot.callbackQuery('w:setup', async (ctx) => {
    await ctx.answerCallbackQuery();
    await needWallet(ctx, userOf(ctx));
  });

  const setWallet = (user: BotUser, key: Hex, imported: boolean) => {
    if (user.wallet) user.previousWallets = [...(user.previousWallets ?? []), user.wallet];
    user.wallet = { address: privateKeyToAccount(key).address, key: sealKey(user.id, key), imported, createdAt: Date.now() };
    forgetVault(user.id);
    saveUser(user);
  };

  bot.callbackQuery('w:new', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (!user.termsAcceptedAt) return needWallet(ctx, user);
    if (user.wallet) return ctx.reply('You already have a wallet. Use /wallet → Replace wallet to change it.');
    setWallet(user, newPrivateKey(), false);
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
    await ctx.reply(
      `✅ Wallet created:\n${code(user.wallet!.address)}\n\nBack up its private key now with /wallet → Export private key. Then send HYPE on Elysium to the address above, or use /bridge.`,
      HTML,
    );
    await showHome(ctx, user);
  });

  bot.callbackQuery('w:import', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (!user.termsAcceptedAt) return needWallet(ctx, user);
    session(user.id).pending = { kind: 'import' };
    await ctx.reply('Send the private key (64 hex characters, with or without 0x). The message is deleted as soon as it is read.\n\nDo not import a wallet that holds funds you are not prepared to keep in a bot.', {
      reply_markup: { force_reply: true },
    });
  });

  bot.callbackQuery('w:replace', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply(
      'Replacing the wallet keeps the old one\'s encrypted key on file, but the bot stops using it. <b>Export the old key first</b> if it still holds funds.\n\nReplace it?',
      { ...HTML, reply_markup: new InlineKeyboard().text('New wallet', 'w:replace:new').text('Import a key', 'w:replace:import').row().text('Cancel', 'home') },
    );
  });
  bot.callbackQuery(['w:replace:new', 'w:replace:import'], async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (ctx.callbackQuery.data === 'w:replace:new') {
      setWallet(user, newPrivateKey(), false);
      await ctx.editMessageText(`✅ New wallet:\n${code(user.wallet!.address)}\n\nExport its key with /wallet and keep it safe.`, HTML);
    } else {
      session(user.id).pending = { kind: 'import' };
      await ctx.editMessageText('Send the private key to import. The message is deleted as soon as it is read.');
    }
  });

  bot.callbackQuery('w:export', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply('Your private key gives full control of this wallet on every chain. Never share it with anyone, including anyone claiming to be Elyusion support.\n\nShow it now? It is deleted after 60 seconds.', {
      reply_markup: new InlineKeyboard().text('Show my private key', 'w:export:yes').text('Cancel', 'home'),
    });
  });
  bot.callbackQuery('w:export:yes', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (!user.wallet) return;
    const key = openKey(user.id, user.wallet.key);
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
    const msg = await ctx.reply(`Private key for ${code(user.wallet.address)}:\n<tg-spoiler>${key}</tg-spoiler>\n\nThis message deletes itself in 60 seconds.`, { ...HTML, protect_content: true });
    setTimeout(() => ctx.api.deleteMessage(msg.chat.id, msg.message_id).catch(() => undefined), 60_000);
  });

  bot.callbackQuery('w:send', async (ctx) => {
    await ctx.answerCallbackQuery();
    session(ctx.from.id).pending = { kind: 'send-address' };
    await ctx.reply('Send HYPE on Elysium to which address? (To move tokens or bridge to another chain, use /bridge.)', { reply_markup: { force_reply: true } });
  });
  bot.callbackQuery('w:send:yes', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    const s = session(user.id);
    if (!s.send) return;
    const { to, amount } = s.send;
    s.send = undefined;
    try {
      await ctx.editMessageText('Sending…');
      const { client } = walletFor(user);
      const hash = await client.sendTransaction({ account: client.account!, chain: client.chain, to, value: amount });
      const r = await publicClient.waitForTransactionReceipt({ hash });
      await ctx.editMessageText(r.status === 'success' ? `✅ Sent ${formatAmount(amount, 18)} HYPE to ${code(to)}\n${txLink(hash)}` : `❌ The transfer failed. ${txLink(hash)}`, HTML);
    } catch (e) {
      await ctx.editMessageText(`❌ ${esc(errText(e))}`, HTML);
    }
  });

  // ---- tokens & trading ----
  bot.command('trending', (ctx) => showTrending(ctx, false));
  bot.callbackQuery('tr', async (ctx) => {
    await ctx.answerCallbackQuery();
    await showTrending(ctx, true);
  });
  async function showTrending(ctx: Context, edit: boolean) {
    const list = (await api.get<TrendingToken[]>('/token/trending').then((r) => r.data).catch(() => [])) as TrendingToken[];
    if (!list.length) return ctx.reply('No trending data right now. Paste a token address instead.');
    const kb = new InlineKeyboard();
    list.slice(0, 10).forEach((t, i) => {
      kb.text(`${t.symbol} ${t.priceChange24h !== null ? `${t.priceChange24h > 0 ? '+' : ''}${t.priceChange24h.toFixed(0)}%` : ''}`, `t:${t.address}`);
      if (i % 2 === 1) kb.row();
    });
    kb.row().text('« Menu', 'home');
    const text = '<b>Trending on Elysium</b>\nTap one to see it and trade it.';
    if (edit) await ctx.editMessageText(text, { ...HTML, reply_markup: kb }).catch(() => ctx.reply(text, { ...HTML, reply_markup: kb }));
    else await ctx.reply(text, { ...HTML, reply_markup: kb });
  }

  bot.callbackQuery(/^t:(0x[0-9a-fA-F]{40})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await showToken(ctx, userOf(ctx), ctx.match[1]!, true).catch((e) => ctx.reply(`❌ ${esc(errText(e))}`, HTML));
  });
  bot.callbackQuery(/^dv:(0x[0-9a-fA-F]{40})$/, async (ctx) => {
    const user = userOf(ctx);
    user.settings.delivery = user.settings.delivery === 'wallet' ? 'vault' : 'wallet';
    saveUser(user);
    await ctx.answerCallbackQuery({ text: user.settings.delivery === 'wallet' ? 'Results go to your wallet' : 'Results stay in your vault (most private)' });
    await showToken(ctx, user, ctx.match[1]!, true).catch(() => undefined);
  });
  bot.callbackQuery(/^b:(0x[0-9a-fA-F]{40}):([\d.]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    await startTrade(ctx, user, ctx.match[1]!, 'buy', { kind: 'hype', wei: parseUnits(ctx.match[2]!, 18) });
  });
  bot.callbackQuery(/^s:(0x[0-9a-fA-F]{40}):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await startTrade(ctx, userOf(ctx), ctx.match[1]!, 'sell', { kind: 'percent', pct: Math.min(100, Number(ctx.match[2])) });
  });
  bot.callbackQuery(/^(bx|sx):(0x[0-9a-fA-F]{40})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const buy = ctx.match[1] === 'bx';
    session(ctx.from.id).pending = buy ? { kind: 'buy-amount', token: ctx.match[2]! } : { kind: 'sell-amount', token: ctx.match[2]! };
    await ctx.reply(buy ? 'How much HYPE do you want to spend?' : 'How much do you want to sell? Type an amount of tokens, or a percent like 30%.', { reply_markup: { force_reply: true } });
  });
  bot.callbackQuery('cf', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    const s = session(user.id);
    const prepared = s.prepared;
    s.prepared = undefined;
    const m = ctx.callbackQuery.message;
    if (!prepared || !m) return ctx.editMessageText('That quote is gone. Tap buy or sell again.').catch(() => undefined);
    if (Date.now() - prepared.createdAt > 90_000) return ctx.editMessageText('That quote expired. Tap buy or sell again for a fresh price.').catch(() => undefined);
    await executePrepared(ctx, user, prepared, m.chat.id, m.message_id);
  });
  bot.callbackQuery('cx', async (ctx) => {
    await ctx.answerCallbackQuery();
    session(ctx.from.id).prepared = undefined;
    await ctx.editMessageText('Cancelled.').catch(() => undefined);
  });

  // ---- vault ----
  const showVault = async (ctx: Context, user: BotUser) => {
    const msg = await ctx.reply('Checking your vault… (a few seconds)');
    try {
      const list = await vaultBalances(user);
      const kb = new InlineKeyboard();
      for (const b of list) if (b.withdrawable > 0n) kb.text(`Withdraw ${b.pool.symbol} to wallet`, `vw:${b.pool.pool}`).row();
      kb.text('« Menu', 'home');
      const lines = list.length ? list.map((b) => `• ${formatAmount(b.balance, b.pool.decimals)} ${esc(b.pool.symbol)}`) : ['Nothing in your vault.'];
      await ctx.api.editMessageText(
        msg.chat.id,
        msg.message_id,
        ['<b>Your vault</b>', 'Private balances only you can see. They are the same as on the website when you connect this wallet.', '', ...lines].join('\n'),
        { ...HTML, reply_markup: kb },
      );
    } catch (e) {
      await ctx.api.editMessageText(msg.chat.id, msg.message_id, `❌ ${esc(errText(e))}`, HTML);
    }
  };
  bot.command('vault', async (ctx) => {
    const user = userOf(ctx);
    if (await needWallet(ctx, user)) await showVault(ctx, user);
  });
  bot.callbackQuery('v', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (await needWallet(ctx, user)) await showVault(ctx, user);
  });
  bot.callbackQuery(/^vw:(0x[0-9a-fA-F]{40})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (isBusy(user.id)) return ctx.reply('Wait for your running trade to finish.');
    const m = await ctx.reply('Withdrawing…');
    const step = progressEditor(ctx, m.chat.id, m.message_id, '<b>Vault withdrawal</b>');
    try {
      const hash = await withdrawAll(user, ctx.match[1] as Address, step);
      await new Promise((r) => setTimeout(r, 1600));
      await ctx.api.editMessageText(m.chat.id, m.message_id, `✅ Withdrawn to your wallet. ${txLink(hash)}`, HTML);
    } catch (e) {
      await new Promise((r) => setTimeout(r, 1600));
      await ctx.api.editMessageText(m.chat.id, m.message_id, `❌ ${esc(errText(e))}`, HTML);
    }
  });

  // ---- settings ----
  const settingsView = (user: BotUser) => {
    const s = user.settings;
    const kb = new InlineKeyboard();
    for (const v of [1, 3, 5, 10]) kb.text(`${s.slippage === v ? '• ' : ''}${v}%`, `st:sl:${v}`);
    kb.row()
      .text(`${s.delivery === 'wallet' ? '• ' : ''}Results to wallet`, 'st:dv:wallet')
      .text(`${s.delivery === 'vault' ? '• ' : ''}Keep in vault`, 'st:dv:vault')
      .row()
      .text(s.confirm ? 'Confirm trades: on' : 'Confirm trades: off', 'st:cf')
      .row()
      .text('« Menu', 'home');
    const text = [
      '<b>Settings</b>',
      '',
      `Price protection: <b>${s.slippage}%</b> (the trade is cancelled if the price moves further)`,
      `Results go to: <b>${s.delivery === 'wallet' ? 'your wallet' : 'your vault'}</b>${s.delivery === 'vault' ? ' (most private: nobody sees what you bought)' : ''}`,
      `Confirm before each trade: <b>${s.confirm ? 'on' : 'off'}</b>`,
    ].join('\n');
    return { text, kb };
  };
  bot.command('settings', async (ctx) => {
    const { text, kb } = settingsView(userOf(ctx));
    await ctx.reply(text, { ...HTML, reply_markup: kb });
  });
  bot.callbackQuery(/^st(?::(sl|dv|cf)(?::(\w+))?)?$/, async (ctx) => {
    const user = userOf(ctx);
    const [, what, val] = ctx.match;
    if (what === 'sl') user.settings.slippage = Number(val);
    if (what === 'dv') user.settings.delivery = val === 'vault' ? 'vault' : 'wallet';
    if (what === 'cf') user.settings.confirm = !user.settings.confirm;
    if (what) saveUser(user);
    await ctx.answerCallbackQuery();
    const { text, kb } = settingsView(user);
    await ctx.editMessageText(text, { ...HTML, reply_markup: kb }).catch(() => undefined);
  });

  // ---- bridge ----
  const bridgeStart = async (ctx: Context, edit: boolean) => {
    const user = userOf(ctx);
    if (!(await needTerms(ctx, user))) return;
    session(user.id).bridge = undefined;
    const anywhere = '<b>Send from anywhere</b>: you get a deposit address to fund from any wallet or exchange, on any chain including Solana and Bitcoin. No wallet needed here.';
    const text = user.wallet
      ? ['<b>Bridge</b>', '', '<b>From my bot wallet</b>: the bot sends from its wallet on any EVM chain (Elysium, Ethereum, Base, Arbitrum…).', anywhere].join('\n')
      : ['<b>Bridge</b>', '', anywhere, '', 'Set up a bot wallet if you also want the bot to send for you or to trade.'].join('\n');
    const kb = user.wallet
      ? new InlineKeyboard().text('From my bot wallet', 'br:mode:wallet').row().text('Send from anywhere', 'br:mode:deposit').row().text('« Menu', 'home')
      : new InlineKeyboard().text('Send from anywhere', 'br:mode:deposit').row().text('Set up a bot wallet', 'w:setup').row().text('📜 My bridges', 'o');
    if (edit) await ctx.editMessageText(text, { ...HTML, reply_markup: kb }).catch(() => ctx.reply(text, { ...HTML, reply_markup: kb }));
    else await ctx.reply(text, { ...HTML, reply_markup: kb });
  };
  bot.command('bridge', (ctx) => bridgeStart(ctx, false));
  bot.callbackQuery('br:start', async (ctx) => {
    await ctx.answerCallbackQuery();
    await bridgeStart(ctx, true);
  });
  bot.callbackQuery('br:cancel', async (ctx) => {
    await ctx.answerCallbackQuery();
    const s = session(ctx.from.id);
    s.bridge = undefined;
    s.bridgeQuote = undefined;
    s.pending = undefined;
    await ctx.editMessageText('Bridge cancelled.').catch(() => undefined);
  });
  bot.callbackQuery(/^br:mode:(wallet|deposit)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    if (!(await needTerms(ctx, user))) return;
    if (ctx.match[1] === 'wallet' && !(await needWallet(ctx, user))) return;
    const draft: BridgeDraft = { mode: ctx.match[1] as BridgeDraft['mode'] };
    session(ctx.from.id).bridge = draft;
    await bridgeChainStep(ctx, draft, 'from');
  });
  bot.callbackQuery(/^br:(from|to)p:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const draft = session(ctx.from.id).bridge;
    if (draft) await bridgeChainStep(ctx, draft, ctx.match[1] as 'from' | 'to', Number(ctx.match[2]));
  });
  bot.callbackQuery(/^br:(from|to):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const draft = session(ctx.from.id).bridge;
    if (!draft) return ctx.editMessageText('Start again with /bridge.');
    const chain = await chainById(Number(ctx.match[2]));
    if (!chain) return;
    if (ctx.match[1] === 'from') draft.from = chain;
    else draft.to = chain;
    await bridgeTokenStep(ctx, draft, ctx.match[1] as 'from' | 'to');
  });
  bot.callbackQuery(/^br:(from|to)tp:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const draft = session(ctx.from.id).bridge;
    if (draft) await bridgeTokenStep(ctx, draft, ctx.match[1] as 'from' | 'to', { page: Number(ctx.match[2]) });
  });
  bot.callbackQuery(/^br:(from|to)ts$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const s = session(ctx.from.id);
    if (!s.bridge) return ctx.editMessageText('Start again with /bridge.');
    const which = ctx.match[1] as 'from' | 'to';
    s.pending = { kind: 'bridge-token-search', which };
    const chain = which === 'from' ? s.bridge.from : s.bridge.to;
    await ctx.reply(`Type a token name or symbol, or paste its ${esc(chain?.name ?? '')} address.`, { ...HTML, reply_markup: { force_reply: true } });
  });
  bot.callbackQuery(/^br:(from|to)t:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    const draft = session(user.id).bridge;
    if (!draft) return ctx.editMessageText('Start again with /bridge.');
    const which = ctx.match[1] as 'from' | 'to';
    const chain = which === 'from' ? draft.from : draft.to;
    const tok = chain ? draft.choices?.[Number(ctx.match[2])] : undefined;
    if (!tok) return;
    draft.choices = undefined;
    session(user.id).pending = undefined;
    const note = tok.verified === false ? `\n⚠️ ${esc(tok.symbol)} is not verified by Relay: ${code(tok.address)}` : '';
    if (note) await ctx.reply(`Picked ${esc(tok.symbol)} on ${esc(chain!.name)}.${note}`, HTML);
    if (which === 'from') {
      draft.fromToken = tok;
      await bridgeChainStep(ctx, draft, 'to');
    } else {
      draft.toToken = tok;
      if (draft.from!.id === draft.to!.id && draft.fromToken!.address.toLowerCase() === tok.address.toLowerCase()) {
        return ctx.editMessageText('That is the same token on the same chain. Start again with /bridge.');
      }
      await ctx.editMessageText(`<b>Bridge</b>\n\n${esc(draft.fromToken!.symbol)} on ${esc(draft.from!.name)} → ${esc(tok.symbol)} on ${esc(draft.to!.name)}`, HTML);
      await bridgeAmountStep(ctx, user, draft);
    }
  });
  bot.callbackQuery('br:self', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    const s = session(user.id);
    if (!s.bridge || !user.wallet) return;
    s.bridge.recipient = user.wallet.address;
    if (s.bridge.mode === 'deposit' && s.bridge.from?.vmType !== 'evm') {
      s.pending = { kind: 'bridge-refund' };
      return ctx.reply(`If the bridge cannot complete, where on ${esc(s.bridge.from!.name)} should the refund go? Type your address there.`, HTML);
    }
    await bridgeQuoteStep(ctx, user);
  });
  bot.callbackQuery('br:go', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = userOf(ctx);
    const s = session(user.id);
    const draft = s.bridge;
    const quote = s.bridgeQuote;
    s.bridgeQuote = undefined;
    const m = ctx.callbackQuery.message;
    if (!draft || !quote || !m) return ctx.editMessageText('That quote is gone. Start again with /bridge.').catch(() => undefined);
    try {
      if (draft.mode === 'deposit') {
        const fresh = await quoteDraft(user, draft);
        const order = createDepositOrder(user, draft, fresh);
        order.chatId = m.chat.id;
        order.messageId = m.message_id;
        orders.set(order.id, order);
        await ctx.editMessageText(
          `${orderText(order)}\n\nSend from any wallet or exchange. This page updates by itself, and you get a message when it arrives. Deposit addresses are for this one bridge only.`,
          { ...HTML, reply_markup: new InlineKeyboard().text('↻ Refresh', `o:${order.id}`) },
        );
      } else {
        const fresh = await quoteDraft(user, draft);
        const step = progressEditor(ctx, m.chat.id, m.message_id, '<b>Bridging</b>');
        step('Starting…');
        const order = await runWalletBridge(user, draft, fresh, (p) => {
          const cur = p.steps.find((x) => x.state !== 'done' && x.state !== 'idle') ?? p.steps.at(-1);
          step(p.error ? p.error : cur ? `${cur.description || cur.action}: ${cur.state}` : 'Working…');
        });
        order.chatId = m.chat.id;
        order.messageId = m.message_id;
        orders.set(order.id, order);
        await new Promise((r) => setTimeout(r, 1600));
        await ctx.api.editMessageText(m.chat.id, m.message_id, orderText(order), { ...HTML, reply_markup: new InlineKeyboard().text('↻ Refresh', `o:${order.id}`) });
      }
    } catch (e) {
      await ctx.editMessageText(`❌ ${esc(errText(e))}`, HTML).catch(() => undefined);
    }
  });

  // ---- orders ----
  const showOrders = async (ctx: Context, user: BotUser, edit: boolean) => {
    const list = userOrders(user.id).slice(0, 10);
    const kb = new InlineKeyboard();
    list.forEach((o, i) => {
      if (i > 0 && i % 2 === 0) kb.row();
      kb.text(`${i + 1}. ${o.fromSymbol}→${o.toSymbol}`, `o:${o.id}`);
    });
    if (list.length) kb.row();
    kb.text('🌉 New bridge', 'br:start').text('« Menu', 'home');
    const text = list.length ? ['<b>Your bridges</b>', '', ...list.map((o, i) => `${i + 1}. ${orderLine(o)}`)].join('\n') : 'No bridges yet. Start one with /bridge.';
    if (edit) await ctx.editMessageText(text, { ...HTML, reply_markup: kb }).catch(() => ctx.reply(text, { ...HTML, reply_markup: kb }));
    else await ctx.reply(text, { ...HTML, reply_markup: kb });
  };
  bot.command('orders', (ctx) => showOrders(ctx, userOf(ctx), false));
  bot.callbackQuery('o', async (ctx) => {
    await ctx.answerCallbackQuery();
    await showOrders(ctx, userOf(ctx), true);
  });
  bot.callbackQuery(/^o:(\w+)$/, async (ctx) => {
    const o = orders.get(ctx.match[1]!);
    if (!o || o.userId !== ctx.from.id) return ctx.answerCallbackQuery({ text: 'Not found' });
    await refreshOrder(o).catch(() => undefined);
    await ctx.answerCallbackQuery({ text: 'Updated' });
    await ctx.editMessageText(orderText(o), { ...HTML, reply_markup: new InlineKeyboard().text('↻ Refresh', `o:${o.id}`).text('« Orders', 'o') }).catch(() => undefined);
  });

  bot.command('stats', async (ctx) => {
    if (!botConfig.admins.includes(String(ctx.from!.id))) return;
    const all = orders.values();
    await ctx.reply(`Bridges: ${all.length} (${all.filter((o) => o.status === 'success').length} arrived)`);
  });

  // ---- typed answers and pasted addresses ----
  bot.on('message:text', async (ctx) => {
    const user = userOf(ctx);
    const s = session(user.id);
    const text = ctx.message.text.trim();
    const pending = s.pending;

    if (pending?.kind === 'import') {
      s.pending = undefined;
      await ctx.deleteMessage().catch(() => undefined);
      const key = parsePrivateKey(text);
      if (!key) return ctx.reply('That is not a valid private key. Tap Import again to retry.', { reply_markup: setupKeyboard() });
      setWallet(user, key, true);
      await ctx.reply(`✅ Imported ${code(user.wallet!.address)}\nYour message with the key was deleted.`, HTML);
      return showHome(ctx, user);
    }
    if (text.startsWith('/')) return;

    if (pending?.kind === 'buy-amount' || pending?.kind === 'sell-amount') {
      s.pending = undefined;
      if (pending.kind === 'buy-amount') {
        const n = Number(text.replace(',', '.'));
        if (!(n > 0)) return ctx.reply('Type a positive number of HYPE.');
        return startTrade(ctx, user, pending.token, 'buy', { kind: 'hype', wei: parseUnits(String(n), 18) });
      }
      const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(text);
      if (pct) return startTrade(ctx, user, pending.token, 'sell', { kind: 'percent', pct: Math.min(100, Number(pct[1])) });
      const t = await token(pending.token);
      const n = Number(text.replace(',', '.'));
      if (!(n > 0)) return ctx.reply('Type an amount of tokens, or a percent like 30%.');
      return startTrade(ctx, user, pending.token, 'sell', { kind: 'tokens', wei: parseUnits(String(n), t.decimals) });
    }

    if (pending?.kind === 'send-address') {
      if (!isAddress(text, { strict: false })) return ctx.reply('That is not an address. Send an Elysium address starting with 0x.');
      s.pending = { kind: 'send-amount', to: text as Address };
      return ctx.reply('How much HYPE? Type an amount, or "max".', { reply_markup: { force_reply: true } });
    }
    if (pending?.kind === 'send-amount') {
      s.pending = undefined;
      const bal = await publicClient.getBalance({ address: user.wallet!.address });
      const gas = await publicClient.getGasPrice().then((p) => p * 21_000n * 2n);
      const amount = text.toLowerCase() === 'max' ? bal - gas : parseUnits(String(Number(text.replace(',', '.')) || 0), 18);
      if (amount <= 0n || amount + gas > bal) return ctx.reply(`Not enough HYPE. You have ${formatAmount(bal, 18)}.`);
      s.send = { to: pending.to, amount };
      return ctx.reply(`Send <b>${formatAmount(amount, 18)} HYPE</b> to ${code(pending.to)}?\nThis is a normal public transfer.`, {
        ...HTML,
        reply_markup: new InlineKeyboard().text('✅ Send', 'w:send:yes').text('✖ Cancel', 'home'),
      });
    }

    if (pending?.kind === 'bridge-token-search' && s.bridge) {
      return bridgeTokenStep(ctx, s.bridge, pending.which, { term: text.slice(0, 64), reply: true });
    }
    if (pending?.kind === 'bridge-amount' && s.bridge) {
      const draft = s.bridge;
      const dec = draft.fromToken!.decimals;
      let amount: bigint;
      if (text.toLowerCase() === 'max') {
        const bal = await sourceBalance(user, draft);
        if (bal === undefined) return ctx.reply('Type an amount.');
        // leave gas behind when sending the chain's own coin
        amount = isNative(draft.from, draft.fromToken!.address) ? (bal * 97n) / 100n : bal;
      } else {
        try {
          amount = parseUnits(text.replace(',', '.'), dec);
        } catch {
          return ctx.reply('Type a number, like 0.5');
        }
      }
      if (amount <= 0n) return ctx.reply('Type a positive amount.');
      draft.amount = amount;
      await ctx.reply(`Amount: ${formatUnits(amount, dec)} ${esc(draft.fromToken!.symbol)}`, HTML);
      return bridgeRecipientStep(ctx, user, draft);
    }
    if (pending?.kind === 'bridge-recipient' && s.bridge) {
      if (!validRecipient(s.bridge.to, text)) return ctx.reply(`That is not a valid ${esc(s.bridge.to!.name)} address. Try again.`, HTML);
      s.bridge.recipient = text;
      if (s.bridge.mode === 'deposit' && s.bridge.from?.vmType !== 'evm') {
        s.pending = { kind: 'bridge-refund' };
        return ctx.reply(`If the bridge cannot complete, where on ${esc(s.bridge.from!.name)} should the refund go? Type your address there.`, HTML);
      }
      return bridgeQuoteStep(ctx, user);
    }
    if (pending?.kind === 'bridge-refund' && s.bridge) {
      if (!validRecipient(s.bridge.from, text)) return ctx.reply(`That is not a valid ${esc(s.bridge.from!.name)} address. Try again.`, HTML);
      s.bridge.refundTo = text;
      return bridgeQuoteStep(ctx, user);
    }

    const addr = /0x[0-9a-fA-F]{40}/.exec(text)?.[0];
    if (addr) {
      if (!(await needWallet(ctx, user))) return;
      return showToken(ctx, user, addr).catch((e) => ctx.reply(`❌ ${esc(errText(e))}`, HTML));
    }
    return ctx.reply('Paste a token address (0x…) to trade it, or open the /menu.');
  });

  bot.catch((err) => {
    console.error(`[bot] update ${err.ctx.update.update_id}: ${err.error instanceof Error ? err.error.message : String(err.error)}`);
  });

  await bot.api.setMyCommands([
    { command: 'menu', description: 'Main menu' },
    { command: 'wallet', description: 'Your wallet, deposit, export key' },
    { command: 'vault', description: 'Private balances' },
    { command: 'trending', description: 'Most active tokens' },
    { command: 'bridge', description: 'Move funds between chains' },
    { command: 'orders', description: 'Your bridges' },
    { command: 'settings', description: 'Price protection and delivery' },
    { command: 'help', description: 'How it works' },
  ]);
  // shown on the empty chat before /start (max 512 chars) and on the bot's profile and share card (max 120)
  await bot.api.setMyDescription(DESCRIPTION).catch(() => undefined);
  await bot.api.setMyShortDescription(SHORT_DESCRIPTION).catch(() => undefined);

  startOrderWatcher(async (o: BridgeOrder) => {
    if (o.chatId && o.messageId) {
      await bot.api.editMessageText(o.chatId, o.messageId, orderText(o), { ...HTML, reply_markup: new InlineKeyboard().text('↻ Refresh', `o:${o.id}`) }).catch(() => undefined);
    }
    if (['success', 'failure', 'refund', 'refunded'].includes(o.status)) {
      const out = o.txHashes.at(-1);
      await bot.api
        .sendMessage(o.userId, `${orderLine(o)}${out && o.toChainId === publicClient.chain?.id ? `\n${link(explorerTx(out), 'view')}` : ''}`, HTML)
        .catch(() => undefined);
    }
  });

  process.once('SIGTERM', flushAll);
  process.once('SIGINT', flushAll);

  if (botConfig.webhookUrl && opts.app) {
    const secret = botConfig.webhookSecret || botConfig.token.split(':')[1]!.slice(0, 32).replace(/[^A-Za-z0-9_-]/g, '');
    const route = `/telegram/${secret}`;
    opts.app.post(route, webhookCallback(bot, 'express', { secretToken: secret }));
    await bot.api.setWebhook(`${botConfig.webhookUrl}${route}`, { secret_token: secret, allowed_updates: ['message', 'callback_query'] });
    console.log(`[bot] @${(await bot.api.getMe()).username} on webhook`);
  } else {
    await bot.api.deleteWebhook().catch(() => undefined);
    // during a redeploy the old instance may still be polling (Telegram answers 409); keep retrying until it is gone
    const poll = (): void => {
      bot.start({ allowed_updates: ['message', 'callback_query'], onStart: (me) => console.log(`[bot] @${me.username} polling`) }).catch((e: unknown) => {
        console.warn(`[bot] polling stopped (${e instanceof Error ? e.message : String(e)}), retrying in 10 s`);
        setTimeout(poll, 10_000);
      });
    };
    poll();
  }
  console.log(`[bot] wallet secret ok, circuits ${short(circuits.zkey)}`);
}
