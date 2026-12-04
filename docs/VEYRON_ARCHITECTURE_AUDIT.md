# Veyron — Job Agent Architecture Audit

**Product name:** Veyron (official). Former name ThinkTank must not appear in new code, UI, docs, or naming.  
**Audit date:** 2026-12-04  
**Scope:** Read-only inspection of `/Users/mohit/Project/services` and `/Users/mohit/Project/thinktank_desktop`.  
**Rules followed:** No code, schema, migration, dependency, or configuration changes during this audit.

**Companion:** [`VEYRON_IMPLEMENTATION_ROADMAP.md`](./VEYRON_IMPLEMENTATION_ROADMAP.md)

---

## 1. Existing architecture overview

Veyron Career / Job Agent is already a working multi-surface product:

```
thinktank_desktop (Next.js 16 / React 19)
  └─ /api/* proxy → SERVICE_API_URL (default https://service.algoarena.co.in)
       └─ NestJS 11 modular API (services)
            ├─ career/*          profile, prefs, resume, experience/skills/edu/projects
            ├─ job-agent/*       sources, jobs, applications, tasks, discovery pulse
            ├─ job-agent/outreach/*  Gmail OAuth + HR email drafts
            ├─ job-agent/companies/* company intel
            └─ agents/*          multi-agent workspace
       └─ Worker process (worker.main) ← pg-boss queues ja.*
            └─ Postgres (Prisma) + pg-boss schema
```

**Verified stack (package.json / runtime):**

| Layer | Claimed | Verified |
|-------|---------|----------|
| Frontend | Next.js 16, React 19 | `next@16.2.9`, `react@19.2.4` |
| Backend | NestJS 11 | `@nestjs/core@^11.0.1` |
| Auth | Separate auth-service + JWT + Google OAuth | JWT secrets shared; Gmail uses same Google web client |
| DB | PostgreSQL + Prisma | Schema submodule `db-schema`; Job Agent is Postgres-only |
| MongoDB | Exists, non-job | DSA Tracker only — do not use for Job Agent without need |
| Redis | FitForge only | Must not introduce for Job Agent without justification |
| Queue | pg-boss | `pg-boss@^10.4.0` (v10.4.x baseline) |
| Node | 20.19.2 | Verified local runtime `v20.19.2` |
| LLM | Central `LlmService` | Default order `gemini,grok,cursor` |
| Storage | Cloudflare R2 | Resumes / uploads via AWS S3-compatible SDK |
| Live API | `https://service.algoarena.co.in` | Documented + health reachable |

**Do not rebuild.** Extend `ConnectorRegistry`, existing pipelines (`normalize` → eligibility → match), and approval-gated outreach/applications.

---

## 2. Repository module inventory

### Backend (`services/src`)

| Module | Path | Role |
|--------|------|------|
| JobAgentModule | `job-agent/job-agent.module.ts` | HTTP: sources, jobs, applications, tasks |
| JobAgentWorkerModule | `job-agent/job-agent-worker.module.ts` | Handlers for `ja.*` |
| CareerModule | `career/` | Profile, preferences, resume, experience, skill, education, project |
| OutreachModule | `outreach/` | Gmail connect + outreach drafts/send |
| CompanyIntelModule | `company-intel/` | Department snapshots, referral discovery runs, contacts, Apollo client (people only) |
| AgentsModule / AgentsRuntimeModule | `agents/` | Agent definitions, executions, approvals, LangGraph |
| QueueModule | `queue/` | pg-boss bootstrap |
| LlmModule | `common/ai/` | Shared LLM failover |
| MailModule | `common/email/` | Resend (auth/transactional — not outreach From) |
| AuthModule | `auth/` | JWT verification for API |
| Profile / Permissions / Health | respective folders | Shared platform |
| FitForge / Questions / … | — | Out of Job Agent scope |

**Worker entry:** `src/worker.main.ts` → `WorkerModule`.

### Connectors (actual registry)

`job-agent/connectors/connector.registry.ts` registers:

| Key | File | Fetch model |
|-----|------|-------------|
| `manual` | `manual.connector.ts` | No poll; paste import via jobs API |
| `greenhouse` | `greenhouse.connector.ts` | Public board API |
| `lever` | `lever.connector.ts` | Public postings API |
| `ashby` | `ashby.connector.ts` | Public job board API |
| `gmail_alerts` | `gmail-alerts.connector.ts` | Gmail API (`gmail.readonly`) alert parse |

**Not registered:** LinkedIn, Instahyre, Naukri, Indeed, Adzuna, Apollo-as-job-source.  
Docs (`NEXT_PLAN.md`) still mention Adzuna as done — **stale**; no Adzuna connector in code.

### Frontend (`thinktank_desktop`)

| Area | Path |
|------|------|
| Routes | `src/app/(protected)/career/**/page.tsx` |
| UI | `src/components/career/**` |
| Nav | `src/lib/career/navConfig.ts` |
| RTK | `src/lib/services/jobAgentApi.ts` (+ career services) |
| Types / presentation | `src/lib/job-agent/**` |
| Proxy | `src/lib/proxy/config.ts` → `SERVICE_API_URL` |

**Chrome extension / Playwright browser agent:** not present as product code (Playwright appears only as optional Next test peer in lockfile).

---

## 3. Working feature inventory (verified connectivity)

Classification key: **1** Implemented & verified · **2** Partial · **3** Planned/docs only · **4** Missing · **5** Blocked by external auth/ToS

| # | Feature | Class | Evidence |
|---|---------|-------|----------|
| 1 | Remote-oriented discovery prefs | **1** | `CareerPreference.remoteOnly` default true; eligibility util |
| 2 | Full-time filter | **2** | `employmentType` on `JobPosting`; not a hard feed gate everywhere |
| 3 | India / work-auth eligibility | **1** | Deterministic `eligibility.util.ts` (IN cities, remote, visa notes) |
| 4 | Multi-platform discovery | **2** | ATS boards + Gmail alerts; not LinkedIn/Naukri/Instahyre/Indeed |
| 5 | Low-manual discovery | **2** | Sync + Gmail works; still needs board tokens / Gmail reconnect |
| 6 | Profile-based matching | **1** | `MatchingService` + `JobMatch` scores/rationale via LLM |
| 7 | Cross-platform dedupe | **1** | `buildJobFingerprint` + unique `JobPosting.fingerprint` |
| 8 | Employee / referral discovery | **2** | Dept snapshots + `ReferralDiscoveryRun`; Apollo people optional via env |
| 9 | Same-dept employee counts | **2** | `CompanyDepartmentSnapshot` kinds `potential_employees` / `verified_referrals` |
| 10 | HR contact discovery | **2** | `CompanyRecruitmentContact`; verified vs invented separation documented |
| 11 | Personalized referral drafts | **2** | `OutreachDraft` + revise; HR-oriented more than peer-employee referrals |
| 12 | Application preparation | **1/2** | Prepare + channel resolve + artifacts; **no auto-submit** |
| 13 | Resume / cover management | **1/2** | Resume upload/enhance/preview/export; cover as application artifact |
| 14 | Application status tracking | **1** | `JobApplication` + `ApplicationEvent` + Applications UI |
| 15 | Referral / HR outreach tracking | **2** | Draft statuses + events; weak reply ingest |
| 16 | Follow-up reminders | **4** | Planned Phase 13D; no follow-up table |
| — | Explicit approval before send/submit | **1** | Outreach `approve-send`; application `request-approval` / `approve`; mark-submitted manual |
| — | Chrome extension ingest | **4** | None |
| — | Dedicated browser automation service | **4** | None |
| — | Agent workspace | **2** | Present; LangGraph `MemorySaver` (non-durable) |

**Known functional defect (verified 2026-12-04):** jobs feed query used Prisma `NOT: { feedbackStatus: 'dismissed' }`, which excludes `NULL` feedback and can return an empty Jobs UI despite eligible matches. Fix drafted locally in `jobs.service.ts` — **requires live deploy** to affect default FE (proxies to live API).

---

## 4. Database schema assessment

**Source of truth:** `db-schema/postgres/prisma/schema.prisma`  
**Migration `20261201120000_career_profile_foundation`:** **exists** (119-line SQL). Adds profile geo/phone fields, preference salary currency / work auth / remoteOnly, and creates `CareerExperience`, `CareerSkill`, `CareerEducation`, `CareerProject`.  
**Deploy verification:** migration files present in submodule; runtime DB in local audit contained Career + Job tables consistent with later migrations. Production deploy should be confirmed with `prisma migrate status` on the live host (not done in this audit).

### Models that already cover target concepts

| Concept | Models |
|---------|--------|
| Sources / connections | `JobSourceDefinition`, `UserJobSourceConnection`, `JobSourceSyncRun` |
| Normalized jobs | `JobPosting`, `JobPostingSource`, `JobRawListing`, `JobValidationRun` |
| Matching | `JobMatch` (+ explore/feedback columns) |
| Applications | `JobApplication`, `ApplicationEvent`, `ApplicationArtifact` |
| Company intel | `Company`, `CompanyDepartmentSnapshot`, `ReferralDiscoveryRun`, `CompanyRecruitmentContact`, `ProviderUsageCounter` |
| Outreach | `OutreachDraft`, `OutreachEvent`, `UserGmailConnection` |
| Background work | `BackgroundTask`, activities, executions/events |
| Agent approvals | `AgentExecution`, `AgentExecutionStep`, `AgentArtifact`, `AgentApproval` |
| Career identity | `CareerProfile`, `CareerPreference`, `Resume`, experience/skill/edu/project |

### Gaps (do not duplicate existing models)

| Needed | Status |
|--------|--------|
| Browser sessions / cookies / tasks | **Missing** — Auth `Session` ≠ browser automation |
| Peer employee referral graph | **Partial** — recruitment contacts only |
| Unified approval ledger | **Split** across application / outreach / agent |
| Follow-up / reminder entities | **Missing** |
| Durable LangGraph checkpointer store | **Missing** (in-memory) |

**Security note:** browser credentials must never go to LLM prompts or ordinary logs if/when browser sessions are added. Gmail tokens already encrypted at rest (`UserGmailConnection` + `GMAIL_TOKEN_ENCRYPTION_KEY`).

---

## 5. Existing API inventory (Job Agent + Career)

### Discovery / sources — `job-agent`

| Method | Path |
|--------|------|
| GET | `/job-agent/discovery/pulse` |
| GET | `/job-agent/source-definitions` |
| GET/POST/PATCH | `/job-agent/job-sources`, `/job-agent/job-sources/:id` |
| POST | `/job-agent/job-sources/:id/sync` |
| GET | `/job-agent/sync-runs` |

### Jobs — `job-agent/jobs`

| Method | Path |
|--------|------|
| GET | `/` (feed), `/:id`, `/insights`, `/pending-feedback` |
| POST | `/import`, `/clear-feed`, `/:id/explore`, `/:id/explore-feedback`, `/:id/validate`, `/:id/match`, `/:id/match/sync` |

### Applications — `job-agent`

| Method | Path |
|--------|------|
| GET/POST | `/applications`, `/jobs/:jobPostingId/applications` |
| POST | `/applications/:id/prepare`, `/prepare/sync`, `/request-approval`, `/approve`, `/mark-submitted` |

### Tasks — `job-agent/background-tasks`

List, maintain enqueue, get, activities, comments, resolve, cancel.

### Outreach — `job-agent/outreach`

Gmail status/connect/callback/disconnect/test-send; drafts CRUD-ish + revise + request-approval + approve-send + cancel.

### Company intel — `job-agent/companies`

Provider usage; by-job; get; refresh-intel.

### Agents — `/agents`

Definitions, executions CRUD/run/resume/cancel, approvals.

### Career — `/career`

Profile, preferences, resumes (upload/ingest/enhance preview/export), experiences, skills, educations, projects.

---

## 6. Existing UI inventory

Career Hub nav (`navConfig.ts`): Dashboard, Jobs, Discovery, Tasks, Outreach, Applications, Agents, Profile, Preferences, Resume.

| Page | Route | Maturity |
|------|-------|----------|
| Dashboard | `/career/dashboard` | Ops pulse / module stats |
| Jobs feed + detail | `/career/jobs`, `/career/jobs/[id]` | Matching feed, explore feedback |
| Discovery | `/career/sources` | Connect ATS/Gmail, Sync, Manual import, pulse/history |
| Tasks | `/career/tasks` | Live queue visualization |
| Outreach | `/career/outreach` | Gmail connect + drafts |
| Applications | `/career/applications` | Track prepare/approval/submit |
| Agents | `/career/agents` | Workspace executions |
| Profile / Preferences / Resume | respective routes | Foundation forms + CV enhance |

Naming: product UI uses **Veyron**; repo folder still `thinktank_desktop` (historical). Job Agent docs still say “thinktank_desktop” as path — prefer “Veyron desktop” / path reference only going forward.

---

## 7. Background processing status

| Queue / type | Handler | Purpose |
|--------------|---------|---------|
| `ja.discover` | `DiscoverHandler` | Connector sync → validate → upsert → enqueue pipeline |
| `ja.pipeline` | `PipelineHandler` | Normalize / match / score |
| `ja.intel` | `IntelHandler` | Company intelligence |
| `ja.prepare` | `PrepareHandler` | Application preparation |
| `ja.agent` | `AgentHandler` | Agent workspace runs |
| `ja.maintain` | `MaintainHandler` | Cron maintain (`JOB_AGENT_MAINTAIN_CRON`) |

**Controls:** `JOB_AGENT_WORKER_CONCURRENCY`, idempotency via `BackgroundTask.idempotencyKey`, domain status mirror + pg-boss job id.  
**Do not add Bull/Redis queues for Job Agent.**

Discovery sync is async: HTTP enqueue only; **worker must run** or sync stays queued.

---

## 8. Feature gap analysis

| Feature | Current | Files / modules | DB | API | FE | Missing work | Dependencies | Priority |
|---------|---------|-----------------|----|-----|----|--------------|--------------|----------|
| Remote-only discovery | Prefs + eligibility | `eligibility.util.ts`, preferences | Yes | Yes | Yes | Tighten employment/remote feed filters | — | P1 |
| Full-time filter | Partial field | posting normalize | Partial | Partial | Weak | Explicit preference + feed filter | — | P2 |
| India-compatible hiring | Deterministic eligibility | `eligibility.util.ts` | Yes | Yes | Feed geo gate | Continuous tuning of edge cases | — | P1 |
| Multi-platform (target 4) | ATS + Gmail only | `connectors/*` | Registry extensible | Sync APIs | Discovery UI | Platform adapters + compliance paths | Legal/API access | P0 |
| Profile matching | Working | `matching.service.ts` | `JobMatch` | Yes | Jobs UI | Feed NULL-feedback bug deploy | LLM keys | P0 |
| Dedupe | Fingerprint | `fingerprint.util.ts` | Unique fingerprint | Implicit | — | Cross-URL host normalization polish | — | P2 |
| Employee discovery | Partial intel | `company-intel/*` | Snapshots + runs | Refresh intel | Thin in UI | Peer employee model vs HR-only | Apollo budget / ToS | P1 |
| Same-dept counts | Snapshots | company-intel | Yes | Yes | Limited | Surface in job detail UI | — | P2 |
| HR contacts | Contacts table | company-intel | Yes | Via company APIs | Outreach | Verification UX | Provider caps | P1 |
| Referral messages | Outreach drafts | `outreach/*` | Drafts/events | Yes | Yes | Peer-referral templates | Gmail OAuth | P1 |
| App preparation | Prepare pipeline | applications + prepare handler | Artifacts | Yes | Yes | Channel coverage | — | P1 |
| Resume/cover | Career resume + artifacts | `career/resume/*` | Resume | Enhance APIs | Resume page | Cover-letter first-class UX | R2 | P2 |
| App tracking | Applications | applications | Events | Yes | Yes | Richer timeline | — | P2 |
| Outreach tracking | Draft events | outreach | Events | Yes | Partial | Reply ingest | Gmail readonly | P2 |
| Follow-ups | Missing | — | No | No | No | Scheduler + UI | pg-boss | P1 |
| Chrome extension | Missing | — | No | Need ingest API | No | Extension + secure auth | Backend ingest | P1 |
| Browser automation | Missing | — | No | No | No | Separate service decision | Compliance | P2 |
| LinkedIn / Naukri / Instahyre / Indeed | Missing | — | Def rows possible | — | — | Feasibility-driven adapters | §16 | P0 |
| Auto send/submit | Intentionally gated | approvals | Approval timestamps | Yes | Yes | Keep gated; optional adapters later | User approval | P3 |

---

## 9. Proposed target architecture (alignment, not rewrite)

Keep Nest as orchestrator. Add platforms only via **connector / platform capability adapters**. Introduce browser automation and Chrome extension as **optional ingestion channels** that feed the same `ja.discover` → normalize → eligibility → match pipeline.

```
[Chrome extension] ──ingest──┐
[Email alerts] ──────────────┼──► ConnectorRegistry / PlatformAdapters
[Public ATS APIs] ───────────┤         │
[User-supervised browser] ───┘         ▼
                                 Normalize + Fingerprint
                                         ▼
                                 Eligibility (deterministic)
                                         ▼
                                 Match (LLM + profile)
                                         ▼
                    ┌── Intel / People ── Outreach (approval) ──┐
                    └── Prepare App ──── Approve ──── Mark submitted / gated submit
```

**Browser automation placement:** prefer a **separate service** (Playwright workers) talking to Nest via internal APIs — isolates Chromium memory/CPU, session encryption, and crash domains from the API process. An in-process Nest module is acceptable only for a thin prototype; production should separate.

**Iframes:** do not use as automation substitute. Remote browser streaming is optional UX for supervised sessions, not required for MVP ingest.

---

## 10. Required new modules (vs reuse)

| Proposed name | Existing equivalent | Action |
|---------------|---------------------|--------|
| JobSourceRegistry | `ConnectorRegistry` + `JobSourceDefinition` | **Extend** |
| JobDiscovery | `DiscoverHandler` + sources service | **Extend** |
| JobNormalizer | `NormalizeService` | **Extend** |
| JobDeduplication | `fingerprint.util` | **Extend** |
| JobEligibility | `eligibility.util` | **Extend** |
| JobMatching | `MatchingService` | **Extend** |
| PlatformAdapters | New connectors implementing `JobSourceConnector` | **Add** (not parallel system) |
| PeopleDiscovery | `company-intel` | **Extend** |
| ReferralEngine / HROutreach | `outreach` + intel contacts | **Extend** (split templates if needed) |
| ApplicationEngine / Approval / Tracker | `applications` | **Extend** |
| FollowUpEngine | — | **Add** (pg-boss scheduled jobs + thin tables) |
| BrowserAgent / BrowserSession | — | **Add** (prefer separate service) |
| ChromeExtension bridge | — | **Add** (FE package + ingest API) |

---

## 11. Modules to extend (no duplicates)

1. `ConnectorRegistry` — new platform keys + capability flags.  
2. `DiscoverHandler` / validation gate — platform-specific listing quality.  
3. `CompanyIntelModule` — peer referrals vs HR contacts clarity.  
4. `OutreachModule` — follow-ups + reply tracking.  
5. `ApplicationsModule` — optional supervised submit adapters.  
6. `AgentsRuntime` — durable checkpointer.  
7. Career Discovery UI — extension “Send to Veyron” status; hide non-job sources.  
8. Jobs feed query — NULL-safe feedback filter (deploy).

---

## 12. Proposed database changes (audit recommendation only)

**Do not implement in this stage.** When approved:

1. **Optional** `BrowserSession` / `BrowserTask` (encrypted blob refs, userId, platform, status, lastHealthAt) — never log secrets.  
2. **Optional** `OutreachFollowUp` (draftId, dueAt, status, approval).  
3. **Optional** peer `CompanyEmployeeContact` distinct from `CompanyRecruitmentContact` *or* extend contact with `kind`.  
4. Seed `JobSourceDefinition` rows for platforms with `capabilityJson` (api | email | extension | supervised_browser).  
5. Avoid second queue system; use pg-boss for follow-ups and browser tasks.  
6. Do not touch Mongo for Job Agent.

---

## 13. API endpoint plan (future)

| Area | Suggested endpoints | Notes |
|------|---------------------|-------|
| Extension ingest | `POST /job-agent/jobs/import` (existing) + `POST /job-agent/ingest/extension` | Auth via user JWT; idempotent external id |
| Platform connect | Existing job-sources CRUD | Capability-aware config schemas |
| Browser sessions | `POST/GET /job-agent/browser/sessions`, task enqueue | Separate service backend |
| Follow-ups | `GET/POST /job-agent/outreach/follow-ups` | Approval before send |
| Capability catalog | `GET /job-agent/platforms` | What each platform may do |

Reuse existing approve-send / application approve contracts.

---

## 14. Chrome extension architecture

**Role:** assisted capture of the **currently open** job page the user already authenticated to.

**Flow:**

1. Content script detects known host (linkedin.com, naukri.com, …).  
2. Extracts **visible** title/company/location/description/apply URL (no hidden API abuse).  
3. User clicks **Send to Veyron**.  
4. Extension calls Veyron desktop session or backend with JWT (short-lived token exchange).  
5. Backend runs existing import → fingerprint → eligibility → match pipeline.

**Out of scope for v1:** auto-apply, auto-message, background scraping while idle.

**Security:** least privilege host permissions; no cookie exfiltration to LLM; explicit user gesture per job.

---

## 15. Browser automation architecture

**Evaluate separately from extension.**

| Option | Pros | Cons |
|--------|------|------|
| Separate Playwright service | Isolation, scale, crash containment | Ops complexity |
| Nest module | Faster prototype | Memory pressure on API; harder security boundary |

**Requirements if built:** per-user isolated profiles; manual login; encrypted storage; health screenshots; capability checks (no CAPTCHA bypass); structured tasks only; explicit approval for any external side effect.

**Compliance:** many platforms prohibit automated browsing/messaging — capability matrix must hard-disable prohibited actions.

---

## 16. Platform-specific integration feasibility

| Platform | Official job-seeker read API | Realistic Veyron path | Automation / messaging | Classification |
|----------|------------------------------|------------------------|-------------------------|----------------|
| **LinkedIn** | Job Posting API is partner/employer-oriented; **not accepting new Job Posting partnerships** (direct to Apply Connect). No general job-search API for aggregators | Extension “Send to Veyron”; email job alerts → `gmail_alerts`; user-supervised browser only if ToS allows | Scraping/messaging highly restricted | **5** blocked for API crawl; **extension/email** viable |
| **Indeed** | Publisher Job Search API **retired**; partner APIs are employer/ATS posting inbound | Extension ingest; Indeed email alerts via Gmail; publisher JS embed is display-only | Scraping restricted by ToS | **5** for search API; **extension/email** viable |
| **Naukri** | No public job-seeker API; employer ATS integrations only | Extension ingest; email alerts; supervised workflows | Unofficial scrapers exist but ToS/robots hostile | **5** for official API; **extension/email** viable |
| **Instahyre** | No public seeker API; employer ATS export integrations | Extension ingest; manual import; optional third-party data vendors (compliance review required) | Same caution | **5** for official API; **extension** viable |
| **Greenhouse / Lever / Ashby** | Public board APIs | **Already implemented** | N/A | **1** |
| **Gmail alerts** | Google OAuth | **Already implemented** | Send gated | **1** |

**Implication:** target platforms are primarily **extension + email + supervised** channels, not first-class public APIs. Architecture must treat “platform” as a **capability profile**, not “always scrape.”

---

## 17. Security and compliance considerations

- Explicit user approval before any external message or application submission (**already a product rule**).  
- Encrypt browser/session secrets; never log cookies/passwords; never pass them to LLM.  
- Isolate browser sessions per user.  
- Enforce per-platform capability flags in code (not only UI).  
- Respect robots.txt / ToS; no CAPTCHA bypass; no prohibited scraping.  
- Gmail: per-user OAuth; Testing vs Production Google verification risk.  
- Provider budgets (`JOB_AGENT_PROVIDER_DAILY_LIMIT`) for paid people-data.  
- Record approvals and action history (`OutreachEvent`, `ApplicationEvent`, `AgentApproval`).  
- FE defaulting to live API means local fixes need deploy or `SERVICE_API_URL=http://localhost:3303`.

---

## 18. Phased implementation roadmap

See [`VEYRON_IMPLEMENTATION_ROADMAP.md`](./VEYRON_IMPLEMENTATION_ROADMAP.md) for phases, estimates, and risks.

Summary:

0. Stabilize feed bug + deploy current Job Agent.  
1. Platform capability model + extension ingest MVP.  
2. Email/alert coverage for India boards.  
3. People/referral UX clarity + follow-ups.  
4. Supervised browser service (optional, compliance-gated).  
5. Durable agents + gated submit adapters.

---

## 19. Dependencies and risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| No seeker APIs for target boards | Cannot “just integrate LinkedIn/Naukri” | Extension + email first |
| Google OAuth still in Testing | Limited Gmail users | Production verification |
| LLM provider credits / order | Pipeline stalls (observed Grok 403 locally) | `LLM_PROVIDER_ORDER=gemini,...` |
| FE → live API default | Local fixes invisible | Deploy or local `SERVICE_API_URL` |
| Stale docs (Adzuna) | Wrong planning | Treat registry as source of truth |
| Browser automation ToS | Legal/account bans | Capability denylist; user-supervised only |
| Duplicate modules | Drift | Extend ConnectorRegistry only |
| ThinkTank naming residue | Brand confusion | Veyron-only in new docs/UI |

---

## 20. Estimated implementation complexity

| Workstream | Complexity | Notes |
|------------|------------|-------|
| Deploy feed fix + hygiene | **S** | Days |
| Platform capability flags + seeds | **S–M** | Week |
| Chrome extension MVP + ingest auth | **M** | 2–4 weeks |
| India email-alert tuning | **S–M** | Parser quality |
| Follow-up engine | **M** | Schema + pg-boss + UI |
| Peer referral vs HR split | **M** | Data model + intel |
| Durable LangGraph checkpointer | **M** | Phase 13A |
| Supervised Playwright service | **L** | 1–2+ months, high compliance cost |
| Official LinkedIn/Indeed seeker API | **Blocked / N/A** | Partner programs not available as needed |
| Auto-apply adapters | **L + gated** | Per-platform; approval mandatory |

**Overall:** Core Job Agent is **substantially built**. The multi-platform India expansion is mostly **ingestion-channel engineering + compliance**, not a greenfield rewrite.

---

## Appendix A — Target module mapping (quick)

Already covered by code: discovery, normalize, dedupe, eligibility, matching, intel, outreach, applications, tasks, agents, career profile.  
Missing: browser session/agent service, chrome extension, follow-up engine, platform capability catalog for LinkedIn/Naukri/Instahyre/Indeed.

## Appendix B — Infra notes

- No Docker/pm2 configs in-repo; ops via `npm run start:prod` / `start:worker:prod` and documented `pm2 restart`.  
- `deploy:db` = submodule + prisma generate/migrate deploy.  
- Redis/Mongo out of Job Agent scope.

## Appendix C — Audit limitations

- Did not execute `prisma migrate status` against production.  
- Did not reverse-engineer closed platform private APIs (intentionally).  
- Frontend package path remains `thinktank_desktop` on disk.

---

*End of audit. Await approval before implementation.*
