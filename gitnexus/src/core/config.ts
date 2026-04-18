import fs from 'fs/promises';
import type { FalkorConfig } from './falkor/falkor-adapter.js';

const DEFAULTS: FalkorConfig = { host: 'localhost', port: 6379, password: '', username: '' };

export const loadConfig = async (configPath?: string): Promise<FalkorConfig> => {
  for (const p of configPath ? [configPath] : ['./config.json']) {
    try {
      const raw = await fs.readFile(p, 'utf-8');
      return { ...DEFAULTS, ...JSON.parse(raw) };
    } catch {
      continue;
    }
  }
  return { ...DEFAULTS };
};
