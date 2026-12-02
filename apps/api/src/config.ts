import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().url(),
  DATABASE_OWNER_URL: z.string().url().optional(),
  DATABASE_APP_ROLE: z.string().default('school_app'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ENCRYPTION_MASTER_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_MASTER_KEY must be 32 bytes, base64'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  TENANT_BASE_DOMAIN: z.string().optional().transform((v) => (v ? v.toLowerCase() : undefined)),
  STORAGE_DIR: z.string().default('./storage'),
  STORAGE_DRIVER: z.enum(['local', 'db']).default('local'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  // Number of reverse proxies in front of the API that APPEND to X-Forwarded-For (load balancer → Next.js → API = 2 in
  // production with an LB; 1 when only Next.js). Wrong values let clients spoof their IP for rate limiting.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  // Outgoing email. brevo / resend use HTTPS (works on hosts that block SMTP ports, e.g. Render free); smtp needs ports 465/587.
  EMAIL_PROVIDER: z.enum(['log', 'brevo', 'resend', 'smtp']).optional(),
  EMAIL_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(), // e.g. "Takhti <no-reply@takhti.online>"
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  // AI assistant (Anthropic Claude). Off when no key is set.
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-sonnet-5-5'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

export const config = parsed.data;
export type AppConfig = typeof config;
