# FINAL_DEPLOYMENT_CHECKLIST

## 1. Code issues fixed
- Vercel function entrypoint `api/index.ts` exports a default Express handler with `config.api.bodyParser = false` so Stripe receives the raw body; `framework: null` prevents `src/server.ts` from being deployed as a function.
- `vercel.json` sets `outputDirectory: "public"` with `public/robots.txt` to avoid `STATIC_BUILD_NO_OUT_DIR` without publishing `src/`, `dist/`, or config files as static assets; `rewrites` routes `/(.*)` to `/api`.
- `engines.node: "22.x"` selects Node 22 (no invalid `runtime` field); `@types/*` and `typescript ~5.9.3` are production dependencies and `typeRoots` is set to fix `TS2688`.
- `MONGODB_URI` is read from `process.env` (trimmed) with an actionable error naming Vercel Environment Variables / local `.env`; unused `MONGODB_USERNAME` removed from `.env.example`.
- `dotenv.config()` is guarded to local development only, so Vercel production uses platform environment variables and never loads a cwd `.env` file.
- Production startup validates `BETTER_AUTH_SECRET` (>=32 chars), public HTTPS `BETTER_AUTH_URL`, `CLIENT_URL`, `TRUSTED_ORIGINS`, and test-mode `STRIPE_SECRET_KEY`; CORS, BetterAuth `baseURL`/`trustedOrigins`, and JWT issuer/audience use those origins. Origin parsing tolerates surrounding quotes, whitespace, comma/newline-separated lists, and a single trailing slash, and reports the exact failing entry/reason while still rejecting non-HTTPS, private/local hosts, and any path/query/fragment.
- Stripe webhook keeps raw-body parsing and mandatory `constructEvent` signature verification; returns 503 when `STRIPE_WEBHOOK_SECRET` is missing/invalid.
- All frontend API paths were checked against Express routes (`/api/auth/*`, `/api/crops`, `/api/batches`, `/api/orders`, `/api/payments`, `/api/admin/*`, `/api/chat`); `npm run dev` remains functional.

## 2. Required Vercel environment variables
Set in the backend project's Production Environment Variables (server-side only):
- `MONGODB_URI` - MongoDB Atlas URI for the intended application database, with percent-encoded password.
- `BETTER_AUTH_SECRET` - unique random secret of at least 32 characters.
- `BETTER_AUTH_URL` - public HTTPS origin of this backend deployment only, e.g. `https://<backend>.vercel.app` (a trailing `/` is allowed; `/api` or `/api/auth` suffixes, `http://`, and localhost/private hosts are rejected; enter bare values without surrounding quotes).
- `CLIENT_URL` - public HTTPS frontend origin(s) only, e.g. `https://<frontend>.vercel.app`; comma, space, or newline separated; no paths; the first origin is used for Stripe Checkout success/cancel URLs.
- `STRIPE_SECRET_KEY` - Stripe test-mode secret starting with `sk_test_` (live keys are rejected).
- `STRIPE_WEBHOOK_SECRET` - Stripe test-mode signing secret starting with `whsec_`; not needed for startup, but `/api/payments/webhook` returns 503 until set.

Optional: `TRUSTED_ORIGINS`, `JWT_EXPIRES_IN` (default `7d`), `PENDING_ORDER_EXPIRY_MINUTES` (default `30`), `GEMINI_API_KEY`, `GEMINI_MODEL`. Vercel sets `NODE_ENV=production` and `VERCEL=1`.

## 3. Required MongoDB Atlas settings
- Use `mongodb+srv://<user>:<percent-encoded-password>@<cluster>/<database>` (or `mongodb://...?authSource=admin`); keep credentials inside `MONGODB_URI` only.
- Database user must have `readWrite` on the target database; authenticate against the user's Atlas auth database (normally `admin`).
- Allow Vercel serverless egress in Atlas Network Access (Atlas-Vercel integration or `0.0.0.0/0` with a strong unique password).
- Target the intended production database; `ensureIndexes()` aborts if `payments.valId` contains `null` or `""` (unset manually before startup), and startup aborts if `crops._id = 000000000000000000000001` is a non-catalog document.

## 4. Required Stripe settings
- Use Stripe test mode with `STRIPE_SECRET_KEY` (`sk_test_...`).
- Create a test-mode webhook endpoint at `https://<backend-domain>/api/payments/webhook` and set its signing secret (`whsec_...`) as `STRIPE_WEBHOOK_SECRET`.
- Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`.
- Checkout returns to `<first CLIENT_URL>/payment/success` and `<first CLIENT_URL>/payment/cancel`; do not treat `session_id` as proof of payment.

## 5. Exact manual actions still needed
1. Import `krishihaat-server` in Vercel with Root Directory `krishihaat-server`, Framework Preset `Other`, Build Command `npm run build`, Output Directory `public`; do not set a custom `PORT` or function `runtime`.
2. Add all required environment variables in section 2 to the `krishihaat-server` Vercel project for the **Production** target (and **Preview** if testing preview deployments; Preview does not inherit Production-only variables). Enter bare values without literal surrounding quotes. After any Vercel environment change, **Redeploy** the deployment so the new values are injected; existing deployments keep their previous environment snapshot. Do not override Vercel's `NODE_ENV=production` / `VERCEL=1`. Never use `NEXT_PUBLIC_` names for server secrets.
3. In the `krishihaat-client` Vercel project set `NEXT_PUBLIC_API_URL` to the backend origin only (e.g. `https://<backend>.vercel.app`, no `/api` suffix), and include the frontend origin (plus any preview origins used) in backend `CLIENT_URL` / `TRUSTED_ORIGINS`.
4. Configure MongoDB Atlas user permissions and network access as in section 3, and verify `MONGODB_URI` points to the intended database with the `valId` / category-catalog preconditions satisfied.
5. Create the Stripe test webhook endpoint, copy its signing secret into `STRIPE_WEBHOOK_SECRET`, and verify a signed test event returns HTTP 200.
6. Smoke-test `GET https://<backend-domain>/`, `/api/auth/sign-in/email`, `/api/auth/token`, an authenticated route, and a test Checkout flow.
7. Schedule an external job for pending-order expiry (the process-local interval is intentionally disabled on Vercel); raise function max duration only if cold-start initialization needs it.
