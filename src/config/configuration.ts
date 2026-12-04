function envString(value: string | undefined, fallback: string) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

function envInt(value: string | undefined, fallback: number) {
  const trimmed = value?.trim();
  if (!trimmed) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export default () => ({
  port: envInt(process.env.PORT, 3303),
  database: {
    url: process.env.DATABASE_URL,
  },
  mongodb: {
    url: process.env.MONGODB_URL,
  },
  redis: {
    url: process.env.REDIS_URL,
  },
  r2: {
    accountId: process.env.R2_ACCOUNT_ID,
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    bucket: process.env.R2_BUCKET,
    publicUrl: process.env.R2_PUBLIC_URL,
    /** Comma-separated browser origins allowed for direct R2 PUT (CORS). */
    corsOrigins: process.env.R2_CORS_ORIGINS,
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
  },
  codeRunner: {
    timeoutMs: parseInt(process.env.CODE_RUN_TIMEOUT_MS ?? '5000', 10),
    defaultQuestionTimeLimitMs: parseInt(
      process.env.DEFAULT_QUESTION_TIME_LIMIT_MS ?? '2000',
      10,
    ),
    pythonBin: process.env.PYTHON_BIN,
  },
  llm: {
    providerOrder: process.env.LLM_PROVIDER_ORDER ?? 'gemini,grok,cursor',
    maxRetries: parseInt(
      process.env.LLM_MAX_RETRIES ?? process.env.GEMINI_MAX_RETRIES ?? '3',
      10,
    ),
    gemini: {
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL,
      fallbackModels: process.env.GEMINI_FALLBACK_MODELS,
    },
    grok: {
      apiKey: process.env.XAI_API_KEY ?? process.env.GROK_API_KEY,
      model: process.env.GROK_MODEL,
      fallbackModels: process.env.GROK_FALLBACK_MODELS,
      baseUrl: process.env.GROK_BASE_URL,
    },
    cursor: {
      apiKey: process.env.CURSOR_API_KEY,
      model: process.env.CURSOR_MODEL,
      fallbackModels: process.env.CURSOR_FALLBACK_MODELS,
      baseUrl: process.env.CURSOR_BASE_URL,
      runtime: process.env.CURSOR_RUNTIME,
    },
  },
  jobAgent: {
    // Empty .env values must not become "" / NaN — that disables workers.
    pgbossSchema: envString(process.env.JOB_AGENT_PGBOSS_SCHEMA, 'pgboss'),
    workerConcurrency: Math.max(
      1,
      envInt(process.env.JOB_AGENT_WORKER_CONCURRENCY, 2),
    ),
    safeFetchTimeoutMs: envInt(
      process.env.JOB_AGENT_SAFE_FETCH_TIMEOUT_MS,
      15000,
    ),
    maintainCron: envString(
      process.env.JOB_AGENT_MAINTAIN_CRON,
      '*/15 * * * *',
    ),
    intelCacheTtlHours: envInt(
      process.env.JOB_AGENT_INTEL_CACHE_TTL_HOURS,
      24,
    ),
    providerDailyLimit: envInt(process.env.JOB_AGENT_PROVIDER_DAILY_LIMIT, 50),
  },
  apollo: {
    // Mapped from APOLLO_API_KEY for company-intel people coverage.
    apiKey: envString(process.env.APOLLO_API_KEY, ''),
  },
  resend: {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.RESEND_FROM ?? 'onboarding@resend.dev',
  },
  // Reuse the same Google OAuth web client as auth-service login.
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  },
  gmail: {
    redirectUri:
      process.env.GOOGLE_GMAIL_REDIRECT_URI ??
      process.env.GOOGLE_OAUTH_REDIRECT_URI,
    tokenEncryptionKey:
      process.env.GMAIL_TOKEN_ENCRYPTION_KEY ??
      process.env.JWT_ACCESS_SECRET,
    successRedirect:
      process.env.GMAIL_OAUTH_SUCCESS_REDIRECT ??
      'http://localhost:3000/career/outreach',
  },
});
