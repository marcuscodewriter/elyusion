import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

/** Tiny JSON-file persistence (atomic write via rename). Good enough for a single-instance indexer. */
export function loadJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8'));
  } catch {
    return fallback;
  }
}

export function saveJson(name, value) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const file = path.join(config.dataDir, name);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}
