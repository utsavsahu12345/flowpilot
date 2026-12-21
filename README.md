# FlowPilot

FlowPilot is a small subscription SaaS. You sign up, pick a plan (paid in Stripe **test mode**) and add a real website. A **background job** then audits the site on a schedule. A free **Gemini** model reads the audit report and tells you what to fix, and the dashboard shows the run history, the report and the AI suggestions.

**Stack:** MongoDB + Mongoose · Express 5 · React 19 (Vite) + Tailwind 4 + TanStack Query · Node 22 · Agenda (Mongo-backed jobs) · Stripe test mode · Google Gemini (free tier)

> Live demo: `<your Vercel URL>` · API: `<your Render URL>`. See [Test accounts](#test-accounts).
> Design decisions and trade-offs: **[DECISIONS.md](DECISIONS.md)** · Security: **[SECURITY.md](SECURITY.md)**

---

## Test accounts

| Role | Email | Password | Notes |
|---|---|---|---|
| Free user | `demo@flowpilot.dev` | `Demo@12345` | Use it to try Stripe checkout and the plan limits |
| Pro user | `pro@flowpilot.dev` | `Pro@12345` | Complimentary Pro (no Stripe sub), shows AI suggestions immediately |
| Admin | `admin@flowpilot.dev` | `Admin@12345` | Admin panel: list and disable users |

**Stripe test card:** `4242 4242 4242 4242`, any future expiry, any CVC, any postcode.
To test a failed payment, use `4000 0000 0000 0341`.

Real sites to try: `https://www.python.org`, `https://edgelinktechnology.com`, `nodejs.org`.
A made-up domain such as `this-does-not-exist-xyz.com` is rejected before it is saved.

---

## Run it locally (about 10 minutes)

### 1. Prerequisites
- Node.js **22+** and npm
- MongoDB, either local (`mongodb://127.0.0.1:27017`) or a free Atlas M0 connection string
- Optional: the [Stripe CLI](https://docs.stripe.com/stripe-cli) for webhooks, and a free Gemini key from <https://aistudio.google.com/apikey>

### 2. Install
```bash
git clone <repo-url> flowpilot && cd flowpilot
npm install                       # installs both workspaces (server + client)
cp server/.env.example server/.env
cp client/.env.example client/.env
```

### 3. Configure `server/.env`
The minimum to boot the app:
```ini
MONGODB_URI=mongodb://127.0.0.1:27017/flowpilot
JWT_ACCESS_SECRET=<any 32+ char random string>
AI_PROVIDER=mock            # or: gemini + GEMINI_API_KEY=...
```
Without Stripe keys, everything except checkout works. To enable billing:
1. In the Stripe dashboard (**test mode**), create two products with **recurring monthly prices**: *Pro* and *Business*. Copy their price IDs into `STRIPE_PRICE_PRO` and `STRIPE_PRICE_BUSINESS`.
2. Put your `sk_test_...` key in `STRIPE_SECRET_KEY`.
3. Forward webhooks to the API and copy the `whsec_...` it prints into `STRIPE_WEBHOOK_SECRET`:
   ```bash
   stripe listen --forward-to localhost:4000/api/billing/webhook
   ```
4. Enable the customer portal once: Dashboard → Settings → Billing → Customer portal (allow plan switching and cancellation).

### 4. Seed and run
```bash
npm run seed     # creates the three test accounts above
npm run dev      # API on :4000 (worker in-process), web on http://localhost:5173
```
Open <http://localhost:5173> and log in as `pro@flowpilot.dev`. Add `python.org`; within a minute the scheduler picks it up and the report and suggestions appear.

> To run the worker as a separate process, set `RUN_WORKER=false` and run `npm run worker -w server` in a second terminal. To get faster scheduler ticks while testing, set `SCHEDULER_TICK=20 seconds`.

### 5. Tests and lint
```bash
npm run lint
npm test          # server: Vitest + supertest + in-memory MongoDB; client: Vitest + Testing Library
```
CI (`.github/workflows/ci.yml`) runs lint, tests and the client build on every push.

---

## Deploy (free tiers, no card)

| Piece | Where | How |
|---|---|---|
| Database | MongoDB Atlas M0 | Create a cluster and allow access from `0.0.0.0/0` (Render IPs are dynamic) |
| API + worker | Render free web service | *New → Blueprint* from this repo (`render.yaml`). Fill in the `sync: false` env vars. `CLIENT_URL` = your Vercel URL |
| Web | Vercel | Import the repo with **Root Directory = `client`**. In `client/vercel.json`, replace `YOUR-API.onrender.com` with your Render host |
| Stripe webhook | Stripe dashboard (test) | Endpoint `https://<render-host>/api/billing/webhook`. Events: `checkout.session.completed`, `customer.subscription.created/updated/deleted`, `invoice.paid`, `invoice.payment_failed`. Put its signing secret in `STRIPE_WEBHOOK_SECRET` |

Then run the seed once against Atlas: `MONGODB_URI=<atlas uri> npm run seed`.

Render's free instance sleeps after 15 minutes without traffic, and a sleeping instance runs no scheduled audits. A free uptime pinger (for example UptimeRobot or cron-job.org) that hits `/api/health` every 10 minutes keeps it awake (see DECISIONS.md, trade-off #2).

---

## Project layout
```
server/src
  config/        env validation (zod), plan limits (single source of truth), db
  routes/        HTTP routes + zod request schemas
  controllers/   thin HTTP adapters
  services/      business logic: auth, billing, plan, website, run (jobs), admin
    audit/       crawler, page analysis, scoring, PageSpeed (optional)
    ai/          provider interface: gemini | mock, prompt + output schema
  jobs/          Agenda setup + queue abstraction
  models/        Mongoose models
  server.js      API (optionally also runs the worker)
  worker.js      standalone worker process
client/src
  api/ context/ hooks/   fetch client (token refresh), auth state, React Query hooks
  pages/ components/     screens and UI kit
```

## API summary
| Method | Path | |
|---|---|---|
| POST | `/api/auth/register` · `/login` · `/refresh` · `/logout` · `/forgot-password` · `/reset-password` | Auth |
| GET | `/api/auth/me` | Current user + plans |
| POST | `/api/billing/checkout` · `/portal` · `/sync-session` · `/webhook` | Stripe |
| GET/POST/PATCH/DELETE | `/api/websites[/:id]` | Website CRUD (plan limits enforced) |
| POST | `/api/websites/:id/status` · `/api/websites/:id/run` | Pause/resume, queue an audit now |
| GET | `/api/websites/:id/runs` · `/api/runs/:id` | Run history and full report |
| POST | `/api/runs/:id/ai` | Re-request AI suggestions |
| GET/PATCH | `/api/admin/users[/:id]` | Admin: list and disable users |
