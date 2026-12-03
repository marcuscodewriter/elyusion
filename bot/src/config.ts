import path from 'node:path';

const env = (k: string, fallback = '') => {
  const v = process.env[k];
  return v !== undefined && v !== '' ? v : fallback;
};

export const botConfig = {
  token: env('TELEGRAM_BOT_TOKEN'),
  /** 32+ random bytes (hex or base64). Encrypts every wallet key the bot holds. Losing it makes those keys unrecoverable. */
  walletSecret: env('BOT_WALLET_SECRET'),
  /** Public https URL for Telegram webhooks (e.g. https://elyusion.app). Empty = long polling. */
  webhookUrl: env('TELEGRAM_WEBHOOK_URL').replace(/\/$/, ''),
  webhookSecret: env('TELEGRAM_WEBHOOK_SECRET'),
  siteUrl: env('VITE_SITE_URL', 'https://elyusion.app').replace(/\/$/, ''),
  dataDir: path.join(env('DATA_DIR', path.join(process.cwd(), 'data')), 'bot'),
  /** Telegram user ids allowed to use /stats. */
  admins: env('BOT_ADMIN_IDS')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  /** Trades proving at the same time (each takes a CPU core for a few seconds). */
  maxConcurrentTrades: Math.max(1, Number(env('BOT_MAX_CONCURRENT_TRADES', '2'))),
  circuits: {
    wasm: env('BOT_CIRCUIT_WASM'),
    zkey: env('BOT_CIRCUIT_ZKEY'),
  },
  internalToken: env('ELY_INTERNAL_TOKEN'),
  /** self-hosted Bot API server (https://github.com/tdlib/telegram-bot-api); empty = api.telegram.org */
  apiRoot: env('TELEGRAM_API_ROOT'),
};
