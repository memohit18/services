# Veyron — Job Agent Implementation Roadmap

**Product:** Veyron  
**Based on:** [`VEYRON_ARCHITECTURE_AUDIT.md`](./VEYRON_ARCHITECTURE_AUDIT.md) (2026-12-04)  
**Status:** Phases 0–7 implemented in repo (2026-12-04). Deploy migrations + API/worker to live; enable `BROWSER_AGENT_URL` only after ToS review for Phase 7.

Principles:

- Do not rebuild the app or duplicate modules.
- Extend `ConnectorRegistry`, existing `ja.*` pipelines, and approval gates.
- Prefer deterministic eligibility over LLM for hard constraints.
- Never auto-send or auto-submit without user approval.
- Use **Veyron** naming only in new work (not ThinkTank).
- Do not introduce Redis for Job Agent without a written justification.
- Do not use Mongo for Job Agent.

---

## Phase 0 — Stabilize current Job Agent (1–3 days)

**Goal:** Make today’s Discovery → Jobs path trustworthy on live.

**Code status (2026-12-04):** feed fix + unit tests + deploy checklist landed in repo. **Live deploy is operator-owned** — see [`job-agent/PHASE_0_DEPLOY.md`](./job-agent/PHASE_0_DEPLOY.md). Coding agent made **no production changes**.

| Item | Action | Status |
|------|--------|--------|
| Jobs feed NULL feedback bug | `jobFeedFeedbackWhere()` null-safe query | Done (code) |
| Regression tests | Feed filter, fingerprint, connector registry | Done (34 related tests pass) |
| Worker + API (local) | Health ok; `worker.main` running | Done (local) |
| Migrations (local) | Schema up to date; includes `20261201120000_career_profile_foundation` | Done (local) |
| LLM order | Default `gemini,grok,cursor`; document host override | Documented |
| Docs hygiene | Adzuna removed from “done” connectors | Done |
| Deploy checklist | `PHASE_0_DEPLOY.md` | Done |
| Live API/worker restart | Operator deploys to `service.algoarena.co.in` | **Pending you** |

**Exit criteria:** Career → Jobs shows eligible matches after Sync on **live**; Greenhouse/Gmail sync succeed on live.

---

## Phase 1 — Platform capability model (3–7 days)

**Goal:** Support “platforms without APIs” without lying in the UI.

1. Extend `JobSourceDefinition` / connector metadata with **capabilities**:  
   `public_api | email_alerts | extension_ingest | supervised_browser | people_intel | messaging | apply`
2. Discovery UI shows only capabilities that are allowed.
3. Seed definitions for LinkedIn / Naukri / Instahyre / Indeed as **capability stubs** (disabled fetch until a channel exists).
4. Keep Greenhouse / Lever / Ashby / gmail_alerts / manual as-is.

**Exit criteria:** Adding a platform does not require changing normalize/match/apply core — only a connector or ingest adapter.

---

## Phase 2 — Chrome extension MVP (2–4 weeks)

**Goal:** User-supervised ingest for LinkedIn / Naukri / Instahyre / Indeed pages.

1. Extension detects job page → extracts visible fields → **Send to Veyron**.
2. Backend reuses import / fingerprint / eligibility / match (`POST /job-agent/jobs/import` or thin dedicated ingest wrapping it).
3. Secure auth (user JWT / device code); host permissions least-privilege.
4. Discovery / Jobs UI shows `extension` as source.

**Non-goals:** background scrape, auto-apply, auto-InMail.

**Exit criteria:** User can send ≥1 real job from each target host into the Veyron feed with correct dedupe.

---

## Phase 3 — Email / alert coverage for India boards (1–2 weeks)

**Goal:** Low-manual discovery where APIs are blocked.

1. Tune `gmail_alerts` parsers for Naukri / LinkedIn / Indeed / Instahyre alert formats.
2. Stricter rejection of digest chrome (already partially done).
3. Document reconnect for `gmail.readonly`.

**Exit criteria:** Alert emails produce non-garbage, geo-eligible matches without manual paste.

---

## Phase 4 — People, referral, follow-ups (2–3 weeks)

**Goal:** Close product requirements 8–11 and 15–16 without new queue systems.

1. Clarify **HR contact** vs **peer employee referral** in intel models/UI.
2. Keep Apollo (or similar) behind daily budget — people intel only, not job fetch.
3. Add follow-up scheduling via pg-boss + thin follow-up table; approval before send.
4. Improve outreach event timeline / reply detection (readonly Gmail, careful).

**Exit criteria:** User can draft → approve → send → schedule follow-up for a verified contact.

---

## Phase 5 — Application prep polish (1–2 weeks)

**Goal:** Requirements 12–14.

1. Improve prepare artifacts (resume variant + cover letter UX).
2. Keep external submit **manual mark-submitted** by default.
3. Optional later: per-platform supervised submit adapters (capability-gated).

---

## Phase 6 — Durable agents (1–2 weeks)

**Goal:** Phase 13A from existing plan.

1. Replace LangGraph `MemorySaver` with Postgres checkpointer (prefer Postgres over Redis).
2. Verify Workspace resume across worker restarts.
3. Keep approval gates unchanged.

---

## Phase 7 — Supervised browser service (optional, 4–8+ weeks)

**Goal:** Only if extension + email are insufficient **and** legal review allows.

1. Separate Playwright service; isolated per-user sessions; encrypted secrets.
2. Health monitoring, screenshots, structured tasks.
3. Hard capability denylist (no CAPTCHA bypass, no prohibited messaging).
4. Nest orchestrates via internal APIs; does not embed Chromium in API process for production.

**Decision gate:** written ToS review per platform before coding.

---

## Suggested sequencing

```
Phase 0 (stabilize)
    → Phase 1 (capabilities)
        → Phase 2 (extension)  ║  Phase 3 (email)   [parallelizable]
            → Phase 4 (referral/follow-ups)
            → Phase 5 (applications polish)
            → Phase 6 (durable agents)
                → Phase 7 (browser service) [optional]
```

---

## Platform integration stance (do not skip)

| Platform | First delivery channel | Not planned without partnership/legal |
|----------|------------------------|----------------------------------------|
| LinkedIn | Extension + email alerts | Unofficial scrape / auto-message |
| Naukri | Extension + email alerts | Unofficial internal API clients |
| Instahyre | Extension + manual/import | Unofficial scrapers without review |
| Indeed | Extension + email alerts | Retired publisher search API revival |
| Greenhouse/Lever/Ashby | Already live | — |

---

## Complexity summary

| Phase | Size | Depends on approval for |
|-------|------|-------------------------|
| 0 | S | Deploy |
| 1 | S–M | Schema/metadata shape |
| 2 | M | New extension repo/package |
| 3 | S–M | Parser iteration |
| 4 | M | Small schema for follow-ups |
| 5 | S–M | UX only mostly |
| 6 | M | Checkpointer storage |
| 7 | L | Legal + new service |

---

## Open decisions for stakeholder approval

1. Confirm Phase 0 deploy now (jobs feed fix + worker).  
2. Approve extension-first strategy for LinkedIn/Naukri/Instahyre/Indeed (vs waiting on partnerships).  
3. Approve or defer Phase 7 browser automation.  
4. Approve follow-up schema approach (extend outreach vs new table).  
5. Confirm Apollo remains **people intel only** (not Discovery job source).  
6. Google OAuth Production verification timeline for Gmail at scale.

---

*Await approval before any implementation, schema, or dependency changes.*
