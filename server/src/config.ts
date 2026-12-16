import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://orchestrator:orchestrator_dev_pass@localhost:5432/orchestrator'),
  OLLAMA_BASE_URL: z.string().url().default('http://ollama:11434'),
  COMMERCIAL_EMBED_MODEL: z.string().optional(),
  COMMERCIAL_CHAT_MODEL: z.string().optional(),
  COMMERCIAL_REVIEW_MODEL: z.string().optional(),
  COMMERCIAL_VOICE: z.string().optional().transform(v => v === 'true'),
  COMMERCIAL_CONTEXT: z.coerce.number().int().min(4096).max(16384).default(4096),
  DEFAULT_MODEL: z.string().min(1).default('gemma4:26b'),
  SESSION_SECRET: z
    .string()
    .min(16)
    .default('dev-only-insecure-session-secret-change-in-prod'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  // Sessioni normali: scadono dopo N minuti di inattivita o comunque dopo N ore
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(7 * 24 * 60).default(240),
  SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(30 * 24).default(12),
  // Dispositivi fidati (solo con 2FA attivo): restano collegati se usati almeno ogni N giorni, fino a un massimo
  TRUSTED_DEVICE_IDLE_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  TRUSTED_DEVICE_MAX_DAYS: z.coerce.number().int().min(1).max(730).default(180),
  ADMIN_EMAIL:z.string().email().default('admin@ecowastemanagement.it'),
  ADMIN_PASSWORD: z.string().min(8).default('ChangeMeStrongPassword!'),
  WORKSPACES_DIR: z.string().default('/data/workspaces'),
  GIT_READONLY_TOKEN: z.string().optional().default(''),
  DEFAULT_MISSION_REPO_URL: z
    .string()
    .default('https://github.com/EWMGit/piattaforma-EWM.git'),
  DEFAULT_MISSION_BRANCH: z.string().default('demo'),
  START_PAUSED: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  GIT_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
  ECO_CRM_READ_DATABASE_URL: z.string().default(''),
  BRAVE_SEARCH_API_KEY: z.string().default(''),
  SEED_DEFAULT_MISSION: z.string().default('true').transform(v => v !== 'false'),
  EXTERNAL_API_KEY: z.string().optional().default(''),
});

export type AppConfig = z.infer<typeof envSchema>;

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('[config] Invalid environment variables:', parsed.error.flatten().fieldErrors);
    throw new Error('Invalid environment configuration');
  }
  const cfg = parsed.data;
  if (
    cfg.NODE_ENV === 'production' &&
    cfg.SESSION_SECRET === 'dev-only-insecure-session-secret-change-in-prod'
  ) {
    throw new Error('SESSION_SECRET must be set to a strong random value in production');
  }
  if (!cfg.SEED_DEFAULT_MISSION) {
    cfg.COMMERCIAL_CHAT_MODEL ||= 'lfm3:1.7b';
    cfg.COMMERCIAL_REVIEW_MODEL ||= 'qwen3.5:9b';
  }
  cfg.WORKSPACES_DIR = path.resolve(cfg.WORKSPACES_DIR);
  cachedConfig = cfg;
  return cfg;
}
