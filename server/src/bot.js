import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

const bundle = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bot', 'bot.mjs');

/** Starts the Telegram bot in this process when TELEGRAM_BOT_TOKEN is set (built by `npm run bot:build`). */
export async function maybeStartBot(app, internalToken) {
  if (!process.env.TELEGRAM_BOT_TOKEN) return;
  if (!fs.existsSync(bundle)) {
    console.warn('[bot] TELEGRAM_BOT_TOKEN is set but server/bot/bot.mjs is missing: run `npm run build`');
    return;
  }
  if (!process.env.DATA_DIR) console.warn('[bot] DATA_DIR is not set: bot wallets are stored in the app folder and are lost on redeploy. Attach a volume and set DATA_DIR.');
  process.env.ELY_BOT_API_URL ??= `http://127.0.0.1:${config.port}`;
  process.env.ELY_INTERNAL_TOKEN = internalToken;
  process.env.DATA_DIR ??= config.dataDir;
  try {
    const { startBot } = await import(bundle);
    await startBot({ app });
  } catch (e) {
    console.error(`[bot] failed to start: ${e.message}`);
  }
}
