# DECISIONS

This document covers what I built and what I skipped, the choices behind them, and how the hard parts work.

## 1. Built vs skipped

**Built (all the "hard parts" are kept)**
- Email/password auth: bcrypt (cost 12), a 15-minute access JWT, and **rotating, revocable refresh tokens with reuse detection**. Forgot-password uses a time-limited, single-use token. Roles are `user` and `admin`; an admin can list users and disable accounts.
- **Razorpay test-mode billing** (Subscriptions): embedded Razorpay Checkout, server-side payment-signature verification, in-app plan change and cancellation (immediately or at period end), HMAC-verified webhooks, de-duplication by event id, and an order-independent state sync.
- **Server-side plan limits** for site count, schedule interval and AI access, plus a documented **downgrade policy**.
- **Live URL validation** before saving: parse → DNS → private-IP (SSRF) guard → a real HTTP request.
- **Website audit**: homepage plus up to 5 internal pages; robots.txt respected; clear User-Agent; timeouts. Covers every minimum check (HTTPS, status, response time, page size, title/meta, headings, alt text, internal-link sample, robots.txt, sitemap.xml, schema.org) and a few more (compression, HSTS, mixed content, viewport, lang, form labels, canonical, noindex). The result is a structured JSON report with category scores, an overall 0–100 score and a list of issues.
- **Background jobs** with Agenda: a scheduler tick, an audit job and an AI job. They are idempotent, recover from crashes, retry with backoff, record every run and respect the plan's schedule limits. Business users get queue priority.
- **AI suggestions** from Gemini. The model reads the compact report (never the raw HTML) and returns schema-constrained JSON.
- Dashboard: auth screens, billing, a websites list (add/edit/pause), website detail (run history, report tabs, AI suggestions) and an admin panel. Loading, empty and error states throughout; works down to mobile width; optimistic create, toggle and delete with rollback.
- 38 server tests and 9 client tests, a GitHub Actions CI, a Render blueprint and a Vercel config.

**Skipped or reduced (and why)**
- **Email verification on sign-up.** It is not in the brief, and it adds friction for reviewers.
- **PageSpeed Insights** is optional: it runs only when `PSI_API_KEY` is set, otherwise the report marks it `skipped`. A PSI call takes 10–30 s and has its own quota, and the brief allows mocking it.
- **Real email delivery.** The mailer uses SMTP when configured, otherwise an auto-created Ethereal inbox (the preview URL is logged), otherwise the console.
- **JavaScript rendering of SPAs.** The crawler reads server HTML (fetch + Cheerio, as the brief suggests). Client-rendered sites will show thin content; a headless browser would fix that, but it does not fit a free instance.
- **Multi-currency, taxes, proration UI.** Plans are INR monthly; Razorpay applies its own proration on plan change.

## 2. Changes from the preferred stack and mocked services

| What | Change | Why | Trade-off |
|---|---|---|---|
| Frontend | **Vite + React** instead of Next.js | The whole product sits behind login, so SSR/SEO has nothing to render for anonymous users. A static SPA on Vercel plus an API on Render is simpler to deploy and reason about. The brief lists "React / Next.js". | No server components; first paint waits for the session refresh (one small request). |
| Payments | **Razorpay** instead of Stripe | Stripe onboarding in India is invite-only, so a Stripe account could not be created. Razorpay gives test keys immediately (KYC is only needed for live mode) and supports recurring subscriptions with signed webhooks. The brief allows any gateway. | No hosted customer portal, so plan change and cancel are built in-app. Checkout is Razorpay's embedded modal, not a hosted page. |
| Jobs | **Agenda 6** (+ `@agendajs/mongo-backend`) | Mongo-only, so the app needs no Redis service on a free tier. Supports priority, so Business runs go first. | Polling-based (every 5 s) with lock contention at high volume; see §8. |
| AI | **Gemini** (`@google/genai`, model set by `GEMINI_MODEL`) | Free key, native JSON-schema output. A `mock` provider (`AI_PROVIDER=mock`) gives deterministic output for tests and offline demos. | Free-tier rate limits are handled by retry with backoff. |
| Tests | **Vitest** instead of Jest | Agenda 6 and the Gemini SDK are ESM-only. Vitest runs ESM natively; Jest needs experimental flags. | None in practice. |
| Email | **Mock** (Ethereal / console) behind `sendMail()` | No paid provider needed. Used for reset links, failure alerts and failed payments. | Mail is not delivered to real inboxes unless SMTP is set. |
| PSI | **Optional** | See above. | Core Web Vitals appear only when a key is configured. |

## 3. My three hardest trade-offs

1. **Owning retries in the job instead of using Agenda's backoff.** Agenda 6 has built-in backoff, but then the run document and the queue would hold two separate copies of "attempt n / next retry" state. Instead, the job handler **never throws**. It classifies the error (transient or permanent), writes the run back to `queued` with `nextRetryAt` (30 s → 2 m → 8 m, 3 attempts max), and enqueues a delayed job itself. *Cost:* a little more code. *Gain:* one source of truth that the UI can show ("Attempt 2 failed: timed out — retrying"), and logic that can be tested without Agenda.
2. **One free instance runs both the API and the worker** (`RUN_WORKER=true`). Two Render services would double the free-tier usage, and a free "background worker" type doesn't exist. *Cost:* a crawl spike can slow API latency, and Render's free tier sleeps after 15 minutes without traffic, which pauses the scheduler. Missed slots are **not backfilled** (the next run is scheduled from "now", so a wake-up doesn't trigger a storm), and an uptime pinger keeps the instance awake. The code is already split: `npm run worker` runs the same jobs in a separate process, and running more workers is safe because jobs claim runs atomically.
3. **Downgrade behaviour.** When a Business user with 40 sites moves to Free, deleting data is wrong and keeping all sites active breaks the limit. Policy:
   - the **most recently added** N sites stay active (N = the new plan's limit), and the rest are paused with `pausedReason: 'plan_limit'`;
   - intervals below the new minimum are raised to it (15 min → daily on Free);
   - nothing is deleted, and the run history stays;
   - on upgrade, plan-paused sites **resume automatically** (oldest first) up to the new limit; sites the user paused themselves are never resumed.

   *Alternative considered:* keep the oldest site, on the theory that it's the "main" one. I chose newest because it's what the user most recently cared about, and they can swap with one click (pause one site, resume another), which the server re-checks against the limit.

## 4. How idempotency works (background jobs)

- **Processed-run key.** Every audit run has a unique `slotKey` = `websiteId:scheduledSlotISO` (manual runs use `websiteId:manual:<minute>`). The scheduler tick *upserts* by `slotKey` with `$setOnInsert`, and the unique index guarantees one run per slot. Suppose the tick crashes after creating the run but before advancing `nextRunAt`: the next tick computes the same slotKey, finds the run already there, creates nothing new and does not enqueue again.
- **Compare-and-set schedule.** `nextRunAt` is advanced with `updateOne({_id, nextRunAt: <value read>})`, so two ticks (two workers) cannot both advance it.
- **Run lock (lease).** A job claims a run with one atomic `findOneAndUpdate`: status `queued` (and retry time reached) **or** `running` with an expired `lockedUntil` → `running`, with a 5-minute lease. A duplicate job, or a second worker, finds nothing to claim and exits. A run that is already `succeeded` or `failed` is never redone. Writing the result is also conditional on `status: 'running'`.
- **Crash recovery.** Each tick also sweeps for runs `running` past their lease (the worker died) and `queued` runs whose job was lost, and re-enqueues them. Re-enqueuing is safe because of the claim above.
- The **AI step** uses the same pattern on `aiStatus` (`pending → running → succeeded/failed`, with its own lease and attempts).
- Tests: `server/tests/jobs.test.js` covers the double tick, concurrent duplicate jobs, crash with an expired lease, retry then fail, and permanent failure.

## 5. How token rotation works

- **Login** issues a 15-minute **access JWT** (HS256, returned in the JSON body and kept only in memory by the SPA) and a **refresh token**: 48 random bytes in an `httpOnly` cookie scoped to `/api/auth`. The database stores only its **SHA-256 hash**, with `familyId`, `expiresAt` and `revokedAt`.
- **`POST /auth/refresh`** looks the token up by hash and checks that it is not revoked or expired and that the user is not disabled. It then atomically marks the token revoked (`revokedAt`, `replacedByHash`) and issues a new token in the **same family**. Each refresh token works exactly once.
- **Reuse detection:** if a token that has already been revoked is presented again, it was stolen or replayed. The server revokes **the whole family**, which logs out both the attacker and the victim's session descended from that login, and returns `REFRESH_REUSED`.
- **Logout** revokes the presented token. **Password reset** and **admin disable** revoke all of the user's tokens. Because `requireAuth` loads the user on every request, a disabled user's still-valid access token stops working immediately.
- The SPA refreshes **single-flight**: parallel 401s share one refresh call, which matters because tokens are single-use. On page load it restores the session from the cookie.
- Expired tokens are removed by a Mongo TTL index.

## 6. How webhook sync works

1. **Checkout.** `POST /billing/checkout` creates a Razorpay subscription (`notes.userId` set) and stores its id on the user with status `created`. The plan does **not** change yet. The browser opens Razorpay Checkout for that subscription.
2. **Payment verification.** Checkout returns `razorpay_payment_id`, `razorpay_subscription_id` and `razorpay_signature`. `POST /billing/verify` recomputes `HMAC-SHA256(payment_id|subscription_id, key_secret)` and compares it in constant time. It also checks that the subscription belongs to the caller, and then syncs. The plan therefore updates instantly even with no webhook (e.g. locally), and the client cannot fake a payment.
3. **Webhook authenticity.** `POST /api/billing/webhook` is mounted **before** `express.json()` with `express.raw()`. The server recomputes `HMAC-SHA256(raw body, webhook secret)` and compares it in constant time with `X-Razorpay-Signature`. A bad or missing signature returns **400**.
4. **De-duplication.** The `X-Razorpay-Event-Id` header is inserted into `WebhookEvent` (unique index). A duplicate delivery returns `{duplicate: true}` without processing. An event whose earlier attempt `failed`, or that has been stuck `processing` for over 5 minutes, may be processed again.
5. **Order-independent state.** Handlers never trust the payload for state. For every relevant event (`subscription.authenticated/activated/charged/updated/pending/halted/cancelled/completed`, `payment.failed`) the server **re-fetches the subscription from Razorpay** and writes its *current* status, plan and period end. Out-of-order or late events therefore converge on the true state (this is tested).
6. **Plan mapping.**
   - `authenticated | active | pending` + a known plan id → that plan. `pending` means a renewal charge failed and Razorpay is retrying; the plan stays active during this grace period, and the user gets an email plus a dashboard banner.
   - `halted | cancelled | completed | expired` → **free**.
   - `created` (checkout opened but never paid) → no change.

   When the plan changes, `applyPlanLimits` runs (see the downgrade policy).
7. **Plan change / cancel** go through the Razorpay API (`subscriptions.update` with `schedule_change_at: 'now'`, `subscriptions.cancel` immediately or at cycle end), then the same sync runs. The resulting webhooks are harmless repeats.
8. If processing fails, the event is marked `failed` and the server returns **500**, so Razorpay retries later.

## 7. Audit scoring

Each check returns a score from 0 to 1 (partial credit, e.g. a title that exists but is too long scores 0.5) and has a weight from 1 to 3.

- **Category score** = `round(100 × Σ(weight × score) / Σ(weight))`
- **Overall** = SEO 30% + Performance 25% + Accessibility 25% + Technical 20% → grade A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 50, F otherwise
- **Issues** = every check scoring below 1, with severity from `weight × (1 − score)`: high ≥ 2, medium ≥ 1, low otherwise

Each issue carries a concrete recommendation. Speed thresholds (homepage response): ≤ 800 ms = 1, ≤ 1.8 s = 0.6, ≤ 3 s = 0.3. When PSI is configured, its mobile performance score is added as an extra weight-3 performance check. The full list is in `server/src/services/audit/scoring.js`.

**Failure policy.** Timeouts, resets, 5xx and 429 are *transient* and retried. DNS gone, 401/403 (blocks the crawler), robots.txt disallow, 404 and non-HTML are *permanent*: the run fails immediately with the reason, and the owner gets an alert email. The job never crashes.

## 8. Scaling to 10k users and the first bottleneck

Rough load: 10k users × ~3 sites = **30k sites**. With a mix of 75% daily, 20% hourly and 5% every 15 minutes, that is ≈ 16 + 100 + 100 = **~220 audits per minute**, and each audit makes 8–14 HTTP requests over 3–10 s.

**The first bottleneck is crawl throughput in the single in-process worker.** One instance with concurrency 4 completes roughly 30 audits a minute, so the queue would grow without bound. The design already allows the fix:
1. Run `npm run worker` as N separate processes (about 8–10 at this load) and set `RUN_WORKER=false` on the API. The atomic claims make extra workers safe.
2. Next, **Agenda's Mongo polling and locking** on one collection becomes the contention point, along with the 500-site cap per tick. At that stage I'd move the queue to **BullMQ + Redis** (push-based, native priorities and rate limiting) behind the existing `enqueue()` abstraction (`server/src/jobs/queue.js`), and split the scheduler into a single leader.
3. **AI quota.** With ~120 AI calls a minute from Pro and Business users, Gemini's free-tier rate limits are hit long before the hardware is. Fixes: a paid tier or several providers, per-plan AI quotas, and skipping AI when the report hasn't changed since the last run (hash the compact report).
4. **Storage.** Each report is 20–60 KB, so 300k runs a day ≈ 10 GB a day. A 90-day TTL is already on `auditruns`. Beyond that, store full reports in object storage and keep only scores and issues in Mongo.
5. **Politeness and egress:** per-host rate limits and spreading `nextRunAt` with jitter, so that thousands of daily sites don't all fall due at the same minute.
