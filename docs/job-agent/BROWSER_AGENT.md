# Supervised Browser Agent (Phase 7)

NestJS **orchestrates** browser work. Production Chromium/Playwright **must not** run inside the API process.

## Components

| Piece | Role |
|-------|------|
| `BrowserSession` / `BrowserTask` tables | Per-user metadata + approval audit |
| `POST /job-agent/browser/*` | Session/task APIs (approval-gated) |
| External Playwright service (`BROWSER_AGENT_URL`) | Isolated browser profiles, encrypted cookies |

## Safety

- No CAPTCHA bypass
- No background scraping tasks
- No auto-message / auto-apply kinds
- Platform must declare `supervised_browser` capability (currently none of the board stubs enable it until ToS review)
- Secrets never sent to LLM prompts or ordinary logs

## Enable

1. Deploy separate Playwright worker
2. Set `BROWSER_AGENT_URL=` on API/worker
3. Enable `supervised_browser` on selected platforms after legal review
