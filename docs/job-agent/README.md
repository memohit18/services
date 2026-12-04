# Job Agent — status

Living status for the Career Job Agent (services + `thinktank_desktop` Career Hub).  
For the next implementation slice, read [`NEXT_PLAN.md`](./NEXT_PLAN.md).

**Live API:** `https://service.algoarena.co.in`  
**FE (dev):** `http://localhost:3000` → proxies Job Agent to live by default

**Phase 0 stabilize deploy:** [`PHASE_0_DEPLOY.md`](./PHASE_0_DEPLOY.md)  
**Architecture audit / roadmap:** [`../VEYRON_ARCHITECTURE_AUDIT.md`](../VEYRON_ARCHITECTURE_AUDIT.md), [`../VEYRON_IMPLEMENTATION_ROADMAP.md`](../VEYRON_IMPLEMENTATION_ROADMAP.md)

---

## Done

| Phase | Item | Notes |
|------:|------|-------|
| 1 | Career Profile foundation | Profile, prefs, experience/skills/education/projects, resumes |
| 2 | Queue + worker (pg-boss) | `ja.*` queues, `services-worker`, background tasks UI |
| 3 | Automated discovery | Source registry + connectors (manual / Greenhouse / Lever / Ashby / **gmail_alerts**) |
| 4 | Company / ATS discovery | ATS connectors + channel resolve. Full employer-page crawl still thin |
| 5 | Normalize + validate | Fingerprint dedupe, remote/India eligibility, validation runs |
| 6 | AI matching | Scored feed + LLM rationale |
| 7 | Company intelligence | Potential vs verified referrals, contacts, `ja.intel`, provider budget |
| 8 | HR outreach (drafts + approval) | Draft → revise → request-approval → approve-send |
| 9 | Application preparation | Prepare + channel resolve; **external submit still manual / adapter-gated** |
| 10 | Agent Workspace foundation | Registry, plans, approvals, Workspace UI |
| 11 | Multi-agent orchestration | LangGraph supervisor + domain tools + `ja.agent` (in-memory checkpointer) |
| 12 | Gmail send-as-you + session UX | Per-user Gmail OAuth (`gmail.send`); approve-send From = user’s mailbox; session expiry → re-login; Agent Workspace soft-error poll UX |
| — | Career dashboard ops pulse | Live pipeline + module stats (sources, matches, tasks, Gmail/outreach, applications, agents) + attention list |
| — | Task failure activity log | Mapped error codes, comments, acknowledge/resolve on failed background tasks |
| — | Business auto-close | Expected agent lifecycle/approval stops auto-resolve with activity note (no debug) |

### Phase 12 validation (live)

- User connects Gmail from **Career → Outreach → Connect Gmail**
- Test send succeeded: **From** `mohit2010sm@gmail.com` → **To** same address
- Resend remains for auth/verification mail only — **not** outreach From

---

## Need to do next

Prioritized candidates (see [`NEXT_PLAN.md`](./NEXT_PLAN.md) for the active slice):

1. **Durable LangGraph checkpointer** — replace `MemorySaver` with Postgres (or equivalent) so agent threads survive restarts  
2. **Deeper career-page discovery** — expand employer-page / ATS coverage beyond current connectors  
3. **Application submit adapters** — still no auto-submit; optional gated adapters later  
4. **Outreach polish** — follow-ups, reply tracking, richer event timeline  
5. **Google OAuth production verification** — required before non-test users can Connect Gmail at scale  
6. **Optional Apollo (or similar) people-data** — intel enrichment behind daily budget (key may exist; fetch unused until enabled)

### Phase 13B notes (Gmail job alerts)

- Connector key: `gmail_alerts` (registered in `ConnectorRegistry`)
- Reuses `UserGmailConnection`; OAuth scopes now include **`gmail.readonly`** + `gmail.send`
- Existing send-only connections must **Disconnect → Connect Gmail** again (or Outreach “Reconnect for job alerts”)
- Google Cloud → Data Access: add `https://www.googleapis.com/auth/gmail.readonly` while app is in Testing

---

## User-configurable Gmail (send-as-you)

Each user configures **their own** Gmail. There is no shared outreach From address.

| Who | What |
|-----|------|
| **End user** | Career → **Outreach** → **Connect Gmail** → Google consent (`gmail.send`) → optional **Send test** → **Disconnect** anytime |
| **Operator / server** | Shared Google **Web** OAuth client + env (below). Enable **Gmail API**. Add test users while the OAuth app is in Testing |

### User flow

1. Open Career Hub → Outreach  
2. Click **Connect Gmail** (same Google Cloud client as login)  
3. Allow send access  
4. Status shows **Connected as you@gmail.com**  
5. Approve-send and test-send use that mailbox as **From**

Tokens are stored encrypted per user (`UserGmailConnection`). Revoking/disconnecting only affects that user.

### Server env (names only)

```env
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_GMAIL_REDIRECT_URI=
GMAIL_TOKEN_ENCRYPTION_KEY=
GMAIL_OAUTH_SUCCESS_REDIRECT=
```

Typical live redirect:

`https://service.algoarena.co.in/job-agent/outreach/gmail/callback`

Must match an **Authorized redirect URI** on the Google Web client.  
While Publishing status is **Testing**, only **Test users** listed on the OAuth consent / Audience screen can connect.

### Ops checklist (once per environment)

- [ ] Gmail API enabled on the Google Cloud project  
- [ ] Redirect URI registered  
- [ ] `GOOGLE_CLIENT_SECRET` matches that Web client (login ID-token flow does not prove the secret)  
- [ ] `npm run prisma:migrate:deploy` applied (`UserGmailConnection`)  
- [ ] `pm2 restart services --update-env` (and worker) after env changes  

---

## Working agreements

- Implement one phase/slice → deploy → verify live (FE → live API) → ask before the next slice  
- Never auto-send outreach or auto-submit applications without explicit user approval  
- Do not invent emails/contacts; intel must separate potential vs verified referrals  
