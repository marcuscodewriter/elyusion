// Bundles the Telegram bot (and the shared vault code from src/lib) into server/bot/bot.mjs.
// npm packages stay external and are installed with the server (see server/package.json).
import { build } from 'esbuild';

await build({
  entryPoints: ['bot/src/main.ts'],
  outfile: 'server/bot/bot.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  sourcemap: true,
  // the shared modules read Vite's build-time env; the bot fills it from process.env at startup
  define: { 'import.meta.env': 'globalThis.__ELY_ENV__' },
  logLevel: 'warning',
});
console.log('bot -> server/bot/bot.mjs');
