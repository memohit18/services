# Phase 0 — Production deployment (Job Agent stabilize)

**Product:** Veyron  
**Scope:** Stabilize Discovery → Jobs feed. No Phase 1+ features.

## What Phase 0 ships

1. **Jobs feed fix** — matches with `feedbackStatus = NULL` appear again (was empty due to Prisma `NOT` / SQL three-valued logic).
2. Regression unit tests for feed visibility + fingerprint dedupe.
3. Docs: connector registry truth (no Adzuna); this deploy checklist.

## Pre-deploy checks (operator)

```bash
cd /Users/mohit/Project/services
node -v   # expect v20.x
npm run prisma:migrate:status   # or: dotenv -e .env -- npx prisma migrate status
# Confirm Database schema is up to date
# Confirm migration 20261201120000_career_profile_foundation is among applied migrations
```

Recommended env (names only — set values on the host):

```env
LLM_PROVIDER_ORDER=gemini,grok,cursor
JOB_AGENT_WORKER_CONCURRENCY=2
DATABASE_URL=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
```

If Grok has no credits, keep Gemini first so `ja.pipeline` does not stall on Grok 403s.

## Deploy (live host)

```bash
cd /path/to/services
git pull   # or your release process
npm install
npm run prisma:migrate:deploy
npm run build
# Restart API + worker with updated env, e.g.:
pm2 restart services --update-env
pm2 restart services-worker --update-env
# Exact process names may differ — restart both HTTP and worker.main
```

## Frontend connectivity

Veyron desktop proxies `/api/job-agent/*` to `SERVICE_API_URL`  
(default `https://service.algoarena.co.in`).

- **Testing against live:** leave default; deploy backend first.
- **Testing against local API:** set `SERVICE_API_URL=http://localhost:3303` in the desktop env and restart Next.

## Post-deploy verification

1. `GET https://service.algoarena.co.in/health` → ok  
2. Career → Discovery → **Sync all** (Greenhouse / Gmail) → sync runs `succeeded`  
3. Career → Tasks → `ja.discover` / `ja.pipeline` leave `queued`  
4. Career → Jobs → **eligible matches > 0** (if user has geo-eligible postings)  
5. Confirm worker log shows Discover/Pipeline handlers registered

## Rollback

Redeploy previous `dist` / previous git SHA for API + worker. No Phase 0 schema migration is required for the feed fix (query-only).

## Out of scope (do not ship in Phase 0)

Platform capability model, Chrome extension, new connectors, follow-ups, browser automation, LangGraph checkpointer.
