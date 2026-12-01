import axios from 'axios';
import { env } from '../config/env';

/** Axios instance pointing at the Elyusion relayer / indexer (`server/`). */
export const api = axios.create({
  baseURL: `${env.apiUrl}/api`,
  timeout: 30_000,
  headers: { 'Content-Type': 'application/json' },
});
