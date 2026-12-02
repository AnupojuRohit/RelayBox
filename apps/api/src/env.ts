import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvFile(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../../.env'),
    path.resolve(__dirname, '../../.env'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      return;
    }
  }
}

loadEnvFile();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: z
    .string({ required_error: 'DATABASE_URL is required' })
    .min(1, 'DATABASE_URL must not be empty')
    .refine(
      (val) => val.startsWith('postgres://') || val.startsWith('postgresql://'),
      'DATABASE_URL must be a valid PostgreSQL connection string',
    ),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(2000),
  WORKER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  WORKER_LEASE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
  DELIVERY_HTTP_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(10000),
  DELIVERY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  DELIVERY_BASE_RETRY_DELAY_MS: z.coerce.number().int().min(100).max(60000).default(1000),
  ALLOW_PRIVATE_DESTINATIONS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  CORS_ORIGIN: z.string().default('http://localhost:3001,http://127.0.0.1:3001'),
  API_KEY_PEPPER: z.string().min(32).optional(),
  DEV_BOOTSTRAP_API_KEY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (result.data.NODE_ENV === 'production' && !result.data.API_KEY_PEPPER) {
    throw new Error('Invalid environment configuration:\n  - API_KEY_PEPPER: required in production');
  }
  if (
  result.data.NODE_ENV === 'production' &&
  result.data.ALLOW_PRIVATE_DESTINATIONS
) {
  throw new Error(
    'Invalid environment configuration:\n  - ALLOW_PRIVATE_DESTINATIONS: must be false in production',
  );
}
  if (result.data.NODE_ENV === 'production' && !raw.API_KEY_PEPPER) {
    throw new Error('Invalid environment configuration:\n  - API_KEY_PEPPER: required in production');
  }
  if (
  result.data.NODE_ENV === 'production' &&
  result.data.DEV_BOOTSTRAP_API_KEY
  ) {
  throw new Error(
    'Invalid environment configuration:\n  - DEV_BOOTSTRAP_API_KEY: must be false in production',
  );
  }
  return result.data;
}

export const env: Env = parseEnv();
