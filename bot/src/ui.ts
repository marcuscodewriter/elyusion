import { InlineKeyboard } from 'grammy';
import { explorerAddress, explorerTx } from '../../src/config/chains';
import { fmtPct, fmtPrice, fmtUsd, type TokenInfo } from '../../src/lib/market';
import type { TradePlan } from '../../src/lib/shielded/trade';
import { botConfig } from './config';
import type { BotUser, BridgeOrder } from './store';
import { formatAmount } from './trading';

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const code = (s: string) => `<code>${esc(s)}</code>`;
export const link = (url: string, text: string) => (url ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text));
export const txLink = (hash: string, text = 'view') => link(explorerTx(hash), text);
export const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

export const HTML = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };

export function homeText(user: BotUser, hype?: bigint): string {
  const w = user.wallet;
  return [
    '<b>Elyusion</b> · private trading on Elysium',
    '',
    w ? `Wallet: ${code(w.address)}` : 'No wallet yet.',
    w && hype !== undefined ? `Balance: <b>${formatAmount(hype, 18, 4)} HYPE</b>` : '',
    '',
    w ? 'Paste any token address to see it and trade it. Every trade runs through the Elyusion vault.' : 'Set up a wallet to trade. You can bridge between chains without one.',
  ]
    .filter((l, i, a) => l !== '' || a[i - 1] !== '')
    .join('\n');
}

export function homeKeyboard(user: BotUser) {
  if (!user.wallet) return new InlineKeyboard().text('Set up a wallet', 'w:setup').row().text('🌉 Bridge', 'br:start').text('📜 Orders', 'o');
  return new InlineKeyboard()
    .text('🔥 Trending', 'tr')
    .text('💼 Wallet', 'w')
    .row()
    .text('🌉 Bridge', 'br:start')
    .text('📜 Orders', 'o')
    .row()
    .text('🔒 Vault', 'v')
    .text('⚙️ Settings', 'st')
    .row()
    .url('Open the website', `${botConfig.siteUrl}/trade`);
}

export function tokenCard(t: TokenInfo, user: BotUser, bal?: { hype: bigint; token: bigint }): string {
  const s = user.settings;
  const socials = [
    link(`${botConfig.siteUrl}/trade/${t.address}`, 'Chart'),
    link(explorerAddress(t.address), 'Explorer'),
    ...t.socials.websites.slice(0, 1).map((u) => link(u, 'Website')),
    t.socials.twitter ? link(t.socials.twitter, 'X') : '',
    t.socials.telegram ? link(t.socials.telegram, 'Telegram') : '',
  ].filter(Boolean);
  return [
    `<b>${esc(t.symbol)}</b> · ${esc(t.name)}${t.verified ? ' ✓' : ''}`,
    code(t.address),
    '',
    `Price <b>${fmtPrice(t.priceUsd)}</b> (${fmtPct(t.priceChange24h)} 24h)`,
    `${t.marketCapKind === 'market cap' ? 'MC' : 'FDV'} ${fmtUsd(t.marketCapUsd)} · Liq ${fmtUsd(t.liquidityUsd)} · Vol ${fmtUsd(t.volume24hUsd)}`,
    `Holders ${t.holders?.toLocaleString('en-US') ?? '—'}${t.topHoldersPct !== null ? ` · top 10 hold ${t.topHoldersPct.toFixed(1)}%` : ''}`,
    socials.join(' · '),
    !t.tracked ? '\n⚠️ Market sites have not picked this token up yet. Check the contract before buying.' : '',
    '',
    bal ? `Your wallet: ${formatAmount(bal.hype, 18, 4)} HYPE · ${formatAmount(bal.token, t.decimals, 4)} ${esc(t.symbol)}` : '',
    `Price protection ${s.slippage}% · results go to your ${s.delivery === 'wallet' ? 'wallet' : 'vault (most private)'}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

export function tokenKeyboard(t: TokenInfo, user: BotUser) {
  const kb = new InlineKeyboard();
  for (const p of user.settings.buyPresets) kb.text(`Buy ${p}`, `b:${t.address}:${p}`);
  kb.text('Buy X', `bx:${t.address}`).row();
  for (const p of [25, 50, 100]) kb.text(`Sell ${p}%`, `s:${t.address}:${p}`);
  kb.text('Sell X', `sx:${t.address}`).row();
  kb.text('↻ Refresh', `t:${t.address}`).text(user.settings.delivery === 'wallet' ? 'To: wallet' : 'To: vault', `dv:${t.address}`).text('⚙️', 'st');
  return kb;
}

export function planText(side: 'buy' | 'sell', t: TokenInfo, plan: TradePlan, needsPool: boolean): string {
  const inSym = plan.poolIn.symbol;
  const outSym = plan.poolOut.symbol;
  const pct = (b: bigint) => `${Number(b) / 100}%`;
  return [
    `<b>${side === 'buy' ? 'Buy' : 'Sell'} ${esc(t.symbol)}</b>`,
    '',
    `You pay: <b>${formatAmount(plan.amountIn, plan.poolIn.decimals)} ${esc(inSym)}</b>`,
    `You get: <b>≈ ${formatAmount(plan.receiveExpected, plan.poolOut.decimals)} ${esc(outSym)}</b>`,
    `At least: ${formatAmount(plan.receiveMin, plan.poolOut.decimals)} ${esc(outSym)}`,
    '',
    `Vault fee ${pct(plan.limitsIn.protocolFeeBps)}: ${formatAmount(plan.protocolFeeIn, plan.poolIn.decimals)} ${esc(inSym)}`,
    `Private delivery: ${formatAmount(plan.swapFee, plan.poolIn.decimals)} ${esc(inSym)}`,
    plan.delivery === 'wallet' ? `Delivery to wallet: ${formatAmount(plan.withdrawFee, plan.poolOut.decimals)} ${esc(outSym)} + vault fee ${pct(plan.limitsOut.protocolFeeBps)}` : '',
    plan.quote.sources.length ? `Route: ${esc(plan.quote.sources.slice(0, 3).join(', '))}` : '',
    `Goes to: your ${plan.delivery === 'wallet' ? 'wallet' : 'vault'}`,
    needsPool ? `\nFirst private trade of ${esc(t.symbol)}: your wallet opens its vault first (one extra transaction, paid in HYPE).` : '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

const STATUS_ICON: Record<string, string> = { success: '✅', failure: '❌', refund: '↩️', refunded: '↩️', expired: '⌛', waiting: '⏳', depositing: '⏳', pending: '🔄', submitted: '🔄' };
const STATUS_TEXT: Record<string, string> = {
  waiting: 'Waiting for the deposit',
  depositing: 'Deposit confirming',
  pending: 'Crossing',
  submitted: 'Filling',
  success: 'Arrived',
  failure: 'Failed',
  refund: 'Refunded',
  refunded: 'Refunded',
  expired: 'Expired (nothing was sent)',
  unknown: 'Unknown',
};

export const orderLine = (o: BridgeOrder) =>
  `${STATUS_ICON[o.status] ?? '•'} ${esc(o.amountIn || '?')} ${esc(o.fromSymbol)} (${esc(o.fromChain)}) → ${esc(o.expectedOut ? `≈${o.expectedOut} ` : '')}${esc(o.toSymbol)} (${esc(o.toChain)}) · ${STATUS_TEXT[o.status] ?? esc(o.status)}`;

export function orderText(o: BridgeOrder): string {
  return [
    `<b>Bridge ${esc(o.id)}</b>`,
    orderLine(o),
    '',
    o.depositAddress ? `Send exactly <b>${esc(o.amountIn)} ${esc(o.fromSymbol)}</b> on ${esc(o.fromChain)} to:\n${code(o.depositAddress)}` : '',
    `Recipient: ${code(o.recipient)}`,
    o.requestId ? `Bridge ID: ${code(o.requestId)}` : '',
    o.requestId ? link(`${botConfig.siteUrl}/bridge/tx/${o.requestId}`, 'Track on the website') : '',
    o.error ? `\nNote: ${esc(o.error)}` : '',
    `\nCreated ${new Date(o.createdAt).toUTCString()}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}
