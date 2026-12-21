# SECURITY

## Measures taken

**Authentication and sessions**
- Passwords are hashed with **bcrypt, cost 12**; plaintext is never stored or logged (pino redacts `password`, `token`, `authorization` and `cookie`). The password policy is at least 8 characters with a letter and a number, validated on both server and client.
- Login uses a generic error message, and an unknown email is compared against a real dummy bcrypt hash, so neither the message nor the response time reveals whether an account exists. Forgot-password always returns the same message.
- The **access token** is a 15-minute HS256 JWT. The algorithm is pinned on verify, and the token lives in memory only (not in `localStorage`), which limits the damage an XSS bug could do.
- The **refresh token** is opaque (48 random bytes) and **httpOnly**, **Secure** in production, **SameSite=Lax** and scoped to `/api/auth`. Only its SHA-256 hash is stored. It rotates on every use, **reuse revokes the whole token family**, logout revokes it, and a TTL index removes expired tokens.
- **Password reset tokens** are 32 random bytes; only the hash is stored. They expire after 30 minutes and are single-use (claimed atomically). Requesting a new one invalidates older ones. A successful reset revokes every session.
- **Disabled accounts** are rejected on every request, because the user is loaded per request rather than trusted from JWT claims, and all their refresh tokens are revoked.

**Authorization**
- Every website and run query is scoped by `userId`, so another user's id returns 404. Admin routes use `requireRole('admin')`, and an admin cannot disable their own account.
- **Plan limits are enforced on the server** (site count, interval, AI), not only in the UI.

**Billing**
- The Razorpay webhook signature (HMAC-SHA256 of the **raw body**) is checked with a constant-time comparison, and unsigned or forged events return 400. Events are de-duplicated by event id, and state is re-fetched from Razorpay rather than trusted from the payload.
- Checkout success is never trusted from the browser: the payment signature `HMAC(payment_id|subscription_id, key_secret)` is verified on the server, and the subscription must belong to the caller.
- The server refuses any key id that is not `rzp_test_`, so the app runs in test mode only.

**Crawler (SSRF and abuse)**
- Only `http`/`https` URLs on ports 80/443 are accepted. IP literals, credentials in URLs, `localhost`, `.local` and `.internal` are rejected.
- A **custom DNS lookup runs on every outgoing connection, including redirects**, and refuses loopback, private (RFC 1918), link-local (including `169.254.169.254` cloud metadata), CGNAT, multicast and IPv6 ULA/link-local and IPv4-mapped addresses. Because the check runs at connect time, DNS-rebinding tricks fail too.
- Limits: 3 redirects, 5 MB response cap, 6–15 s timeouts, at most 2 pages fetched in parallel, a clear User-Agent, and robots.txt respected.

**API hardening**
- **helmet** security headers, a **CORS allow-list** (`CLIENT_URL` plus `CORS_ORIGINS`), and JSON bodies capped at 100 KB.
- **Rate limits:** auth 30 per 15 minutes per IP, forgot-password 5 per hour, general API 120 per minute.
- **zod** validates every request body. Mongoose `strictQuery` is on and ObjectIds are cast, so unknown or invalid input fields can't change queries. Admin search input is regex-escaped.
- A central error handler returns no stack traces. Secrets live only in env vars (validated at boot), and `.env` is gitignored.
- **AI prompt injection:** the model only sees the structured report. The system prompt says to treat page text as data, and the output is schema-constrained and re-validated (`normalizeSuggestions`) before it is stored. React escapes it on render (no `dangerouslySetInnerHTML` anywhere).

## Known gaps

- **No CSRF token** on `/api/auth/refresh` and `/logout`. These are the only cookie-authenticated endpoints; SameSite=Lax plus the CORS allow-list block cross-site POSTs in modern browsers, and refresh returns the token only in a response an attacker cannot read. A double-submit token would be defence in depth.
- **No email verification and no MFA.** Anyone can sign up with an address they don't own.
- **No account lockout.** IP rate limiting only, so distributed credential stuffing is not stopped.
- **The in-memory rate limiter** is per instance. With several API instances it needs a shared store (Redis).
- **Behind the Vercel rewrite**, client IPs depend on the correct `TRUST_PROXY` hop count; if it is misconfigured, rate limits could key on proxy IPs.
- **The access JWT cannot be revoked** before expiry, except that disabled users are blocked because of the per-request user load. Logout leaves the current access token valid for up to 15 minutes.
- **Crawled HTML is parsed in-process** with Cheerio (no script execution). A pathological page could still consume CPU within the 5 MB cap.
- **No audit log** of admin actions and **no dependency scanning** (Dependabot or `npm audit` in CI) yet.
- **Test-mode billing only**, by design.
