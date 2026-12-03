// Loaded before anything from src/: the shared modules read Vite's `import.meta.env`, which the build maps to this global.
const vite: Record<string, string | undefined> = {};
for (const [k, v] of Object.entries(process.env)) if (k.startsWith('VITE_')) vite[k] = v;

// Server-side names win, so the bot uses the same chain, RPC and contracts as the relayer it runs next to.
const pick = (...keys: string[]) => keys.map((k) => process.env[k]).find((v) => v !== undefined && v !== '');
vite.VITE_CHAIN_ID = pick('CHAIN_ID', 'VITE_CHAIN_ID');
const rpcs = [pick('RPC_URL', 'ELYSIUM_RPC_URL'), ...(process.env.RPC_FALLBACK_URLS ?? '').split(',')].map((s) => s?.trim()).filter(Boolean);
vite.VITE_RPC_URL = rpcs.length ? rpcs.join(',') : vite.VITE_RPC_URL;
vite.VITE_API_URL = process.env.ELY_BOT_API_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3001}`;

(globalThis as unknown as { __ELY_ENV__: Record<string, string | undefined> }).__ELY_ENV__ = vite;

export {};
