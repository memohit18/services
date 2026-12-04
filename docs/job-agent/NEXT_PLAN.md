# Job Agent — next plan

**Read this file** at the start of the next Job Agent session.  
Status overview: [`README.md`](./README.md).

Last validated: **2026-12-02** — Phase 12 Gmail send-as-you live (test From `mohit2010sm@gmail.com`).

---

## Done list (do not re-implement)

### Phases 1–11

- [x] Career profile + preferences + resumes  
- [x] pg-boss worker (`ja.discover`, `ja.pipeline`, `ja.intel`, `ja.prepare`, `ja.agent`, `ja.maintain`) + tasks UI  
- [x] Discovery sources + ATS connectors (Greenhouse / Lever / Ashby / gmail_alerts / manual)  
  - Note: Adzuna is **not** in `ConnectorRegistry` — do not treat as implemented
- [x] Normalize, fingerprint, eligibility, validation runs  
- [x] AI matching feed  
- [x] Company intel (`ja.intel`, cache TTL, provider daily limit)  
- [x] Outreach drafts + revise + approval gate  
- [x] Application prepare + channel resolve (submit deferred)  
- [x] Agent Workspace + LangGraph supervisor (`MemorySaver` in-process)  

### Phase 12 — Gmail send-as-you (done)

- [x] `UserGmailConnection` + encrypt tokens at rest  
- [x] OAuth connect / callback / status / disconnect / test-send APIs  
- [x] Approve-send via Gmail API when user connected (**From = user mailbox**)  
- [x] Outreach UI: Connect Gmail, status, test send, disconnect  
- [x] **Users configure Gmail themselves** (per-user Connect — not a shared Resend From)  
- [x] Session expiry → global re-login (not soft page banners)  
- [x] Agent Workspace soft-fail poll UX on API errors  
- [x] Live verify: connect + test email succeeded  

Resend stays for auth/verification only.

### Phase 13B — Gmail job-alert ingestion (done)

- [x] `GmailAlertsConnector` (`gmail_alerts`) registered  
- [x] OAuth adds `gmail.readonly`; status exposes `needsReconnectForAlerts`  
- [x] Parse alert emails → discovered listings → existing discover/pipeline path  
- [x] Discovery UI hints + Outreach reconnect CTA

### Operator notes already solved once

- OAuth Testing mode → add emails under **Audience → Test users**  
- Invalid `GOOGLE_CLIENT_SECRET` → token exchange fails (`invalid_client`)  
- Gmail API must be **enabled** on the GCP project or send fails  

---

## Next (pick one slice; ask before starting)

### Recommended next — Phase 13A: Durable agent memory

**Goal:** LangGraph threads survive API/worker restarts.

- Replace `MemorySaver` with a Postgres (or Redis) checkpointer  
- Confirm Workspace resume/replay across process restart  
- Keep send/submit approval gates unchanged  

### Phase 13B: Gmail job-alert ingestion — DONE

See Done list above. After deploy: reconnect Gmail for readonly, Sync “Gmail job alerts”.

### Phase 13C: Deeper career-page / ATS discovery

**Goal:** Broader employer coverage beyond current connectors.

- Expand permitted public ATS / career-page fetch  
- Stay inside safe-fetch timeout + robots/ToS constraints  

### Phase 13D: Outreach follow-ups + tracking

**Goal:** Reminders and clearer timeline after send.

- Follow-up scheduler (approval-gated)  
- Richer outreach events / status in UI  

### Later / gated

- Application **submit adapters** (still no auto-submit by default)  
- Google OAuth app **Production + verification** for non-test users  
- Enable Apollo (or similar) people-data fetch behind `JOB_AGENT_PROVIDER_DAILY_LIMIT`  

---

## How to continue

1. Read this file + [`README.md`](./README.md)  
2. Confirm which next slice (13A / 13B / 13C / 13D / other)  
3. Implement → `prisma:migrate:deploy` if needed → `build` → `pm2 restart … --update-env`  
4. Verify against live API from FE  
5. Update **Done** / **Next** in both docs before stopping  

### Key paths

| Area | Path |
|------|------|
| Gmail OAuth / send | `src/outreach/gmail.service.ts` |
| Approve-send | `src/outreach/outreach.service.ts` |
| LangGraph runtime | `src/agents/agent-runtime.service.ts` |
| Worker queues | `src/job-agent/` |
| Outreach UI | `thinktank_desktop/.../CareerOutreachPage.tsx` |
| Agents UI | `thinktank_desktop/.../CareerAgentWorkspacePage.tsx` |

### User Gmail (reminder)

Users self-serve under **Career → Outreach → Connect Gmail**.  
Server only supplies the shared Google Web client + `GOOGLE_GMAIL_REDIRECT_URI` + encryption key.  
