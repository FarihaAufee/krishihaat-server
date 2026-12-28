# krishihaat-server

## Environment

Copy `.env.example` to `.env` and provide the required values. Do not commit real secrets.

- `GEMINI_API_KEY` - server-only Gemini API key used by `POST /api/chat` (never expose to the client)
- `GEMINI_MODEL` - Gemini model name for chat (default: `gemini-3.5-flash-lite`)

## Chat API

- `POST /api/chat`
  - body: `{ "message": string, "history"?: [{ "role": "user"|"assistant", "content": string }] }`
  - returns: `{ "success": true, "message": string, "data": { "reply": string } }`
- Public endpoint with per-IP rate limiting, input validation, history/message limits, timeout, and output token cap.
- The assistant only answers KrishiHaat marketplace and general agriculture questions and has no access to private user/order/payment/database data.

## Development

```bash
npm run dev
```

## Vercel deployment

The Express application is exposed as a Vercel Node.js function from `api/index.ts`; `vercel.json` rewrites requests to that handler. Local development remains `npm run dev`. The Vercel function disables platform body parsing so the existing Express `express.raw()` Stripe webhook middleware receives the unmodified request bytes before JSON parsing.

Configure the Vercel project with the server repository as its Root Directory, Framework Preset `Other`, Build Command `npm run build`, and Output Directory `public` (set in `vercel.json`; `public/robots.txt` keeps the static output non-empty without publishing server source files). The Node.js 22.x runtime is selected through `engines.node` in `package.json`; do not set a `runtime` field in `vercel.json`. Only `api/index.ts` in `api/` is deployed as a Vercel Function (`framework: null` in `vercel.json` prevents `src/server.ts` from being detected as a function). Do not add a custom `PORT`; Vercel supplies the function runtime.

Set these Production Environment Variables:

- `MONGODB_URI` - MongoDB URI for the intended application database.
- `BETTER_AUTH_SECRET` - unique secret of at least 32 characters.
- `BETTER_AUTH_URL` - public HTTPS origin of this Vercel deployment, without a path.
- `CLIENT_URL` - comma-separated public HTTPS frontend origin(s), without paths.
- `STRIPE_SECRET_KEY` - Stripe test-mode secret beginning with `sk_test_`.
- `STRIPE_WEBHOOK_SECRET` - webhook signing secret beginning with `whsec_`; not required for the app to start, but until a valid secret is configured `/api/payments/webhook` returns HTTP 503 instead of processing events.

Optional variables are `TRUSTED_ORIGINS` (additional comma-separated public HTTPS origins), `JWT_EXPIRES_IN` (default `7d`), `PENDING_ORDER_EXPIRY_MINUTES` (default `30`), `GEMINI_API_KEY`, and `GEMINI_MODEL`. Vercel sets `NODE_ENV=production` for Production deployments. Add secrets through Vercel's Environment Variables settings; never use client-exposed `NEXT_PUBLIC_` names for server secrets.

In Stripe test mode, configure the webhook endpoint as `https://<deployment-domain>/api/payments/webhook` and subscribe to the events listed in the Stripe Checkout section below. The webhook signature verification and raw-body processing remain enabled.

The existing pending-order expiry worker uses a process-local interval and is started only by the long-running local server. Vercel functions do not guarantee persistent timers; configure a scheduled job before relying on automatic pending-order expiry in a Vercel deployment. No new public maintenance endpoint or database behavior is added here.

## Tests / Build

```bash
npm test
npm run build
```

## One-time test admin bootstrap

The server-only bootstrap creates one account through BetterAuth and then grants it the `admin` role. It is restricted to the `krishihaat_auth_test` database, refuses `NODE_ENV=production`, refuses if any admin or an account with the requested email already exists, and records the one-time run and audit events in MongoDB. It does not use normal server startup, run index/catalog initialization, or modify existing users.

1. From `krishihaat-server`, confirm `MONGODB_URI` targets `krishihaat_auth_test` and `NODE_ENV` is not `production`.
2. In PowerShell, use an interactive email prompt and a masked password prompt. The command removes both environment variables afterward:

   ```powershell
   $env:KRISHIHAAT_ADMIN_EMAIL = Read-Host "Admin email"
   $securePassword = Read-Host "Admin password" -AsSecureString
   $passwordBstr = [IntPtr]::Zero
   try {
     $passwordBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
     $env:KRISHIHAAT_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordBstr)
     npm run bootstrap:admin
   }
   finally {
     Remove-Item Env:KRISHIHAAT_ADMIN_EMAIL -ErrorAction SilentlyContinue
     Remove-Item Env:KRISHIHAAT_ADMIN_PASSWORD -ErrorAction SilentlyContinue
     if ($passwordBstr -ne [IntPtr]::Zero) {
       [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordBstr)
     }
     $securePassword.Dispose()
   }
   ```

   Alternatively, inject both values into the process environment from an approved local secret manager, run `npm run bootstrap:admin` once, and remove both variables afterward. Never put credentials in `.env`, source code, command-line arguments, or shell history.
3. Sign in through the admin console after the command succeeds.

The command never prints the password or authentication tokens. A failed attempt consumes the one-time lock; inspect the `admin_bootstrap_runs` and `admin_bootstrap_audit` records and verify the account state before any manual remediation. Do not delete the lock or rerun blindly.

## Account capabilities

The stored `role` remains backward-compatible: missing roles and `user` mean Buyer, `operator` grants both Buyer and Seller capabilities, and `admin` remains an independent Admin capability. Seller APIs still require the existing operator verification. The existing admin user-role action can promote a Buyer to `operator`; no database migration is required. Existing Admin records are not modified or downgraded.

## Development crop seed

The sample crop seed uses the active categories named `Vegetables`, `Fruits`, `Rice & Cereals`, `Pulses`, `Spices`, `Oilseeds`, `Flowers`, and `Other Crops`. It stops if any are missing or inactive and ignores unrelated categories. It runs only when `NODE_ENV` is not `production` and `MONGODB_URI` targets exactly `krishihaat_auth_test`; insert-only upserts preserve existing crop records and make reruns safe.

After confirming those environment settings, run:

```bash
npm run seed:crops:dev
```

### Development crop image URLs

The image seed adds a direct HTTPS image URL to each of the 16 named sample crops only when that crop's `image` field is absent. It changes no other fields, does not create crops, and does not overwrite existing images. Like the crop seed, it refuses `NODE_ENV=production` and any database other than `krishihaat_auth_test`. It uses public Wikimedia Commons image URLs and requires no API key.

After confirming the same development database settings, run:

```bash
npm run seed:crop-images:dev
```

Wikimedia image credits and licenses:

| Crop | Creator | License / source |
| --- | --- | --- |
| Tomato | Softeis | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) · [file](https://commons.wikimedia.org/wiki/File:Tomato_je.jpg) |
| Eggplant | Joydeep | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) · [file](https://commons.wikimedia.org/wiki/File:Solanum_melongena_24_08_2012_%281%29.JPG) |
| Mango | Ivar Leidus | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [file](https://commons.wikimedia.org/wiki/File:Mangos_-_single_and_halved.jpg) |
| Guava | Ivar Leidus | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [file](https://commons.wikimedia.org/wiki/File:Guava_pink_fruit.jpg) |
| Aman Rice | China News Service | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) · [file](https://commons.wikimedia.org/wiki/File:20201102.Hengnan.Hybrid_rice_Sanyou-1.6.jpg) |
| Maize | Franz Eugen Köhler | Public domain · [file](https://commons.wikimedia.org/wiki/File:Zea_mays_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-283.jpg) |
| Lentil | Justinc | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/) · [file](https://commons.wikimedia.org/wiki/File:3_types_of_lentil.jpg) |
| Mung Bean | Ivar Leidus | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [file](https://commons.wikimedia.org/wiki/File:Mung_beans_%28Vigna_radiata%29.jpg) |
| Turmeric | SKsiddhartthan | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [file](https://commons.wikimedia.org/wiki/File:Turmeric_inflorescence.jpg) |
| Chili Pepper | Takeaway | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [file](https://commons.wikimedia.org/wiki/File:Madame_Jeanette_and_other_chillies.jpg) |
| Mustard | Nafiur Rahman | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [file](https://commons.wikimedia.org/wiki/File:Mustard_plant_flower.jpg) |
| Sesame | Franz Eugen Köhler | Public domain · [file](https://commons.wikimedia.org/wiki/File:Sesamum_indicum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-129.jpg) |
| Marigold | Ezhuttukari | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) · [file](https://commons.wikimedia.org/wiki/File:Tagetes_erecta_chendumalli_chedi.jpg) |
| Rose | Stan Shebs | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) · [file](https://commons.wikimedia.org/wiki/File:Rosa_rubiginosa_1.jpg) |
| Jute | Biswarup Ganguly | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) · [file](https://commons.wikimedia.org/wiki/File:Jute_-_Kolkata_2003-10-31_00538.JPG) |
| Sugarcane | Franz Eugen Köhler | Public domain · [file](https://commons.wikimedia.org/wiki/File:Saccharum_officinarum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-125.jpg) |

These are development sample assets. Before using them in a public deployment, ensure the required image credits and license terms are reflected in the user-facing experience, or replace them with appropriately licensed project-owned images.

## Stripe Checkout (test mode)

Set `STRIPE_SECRET_KEY` to a Stripe test-mode secret (`sk_test_...`) and `STRIPE_WEBHOOK_SECRET` to the webhook signing secret (`whsec_...`). Keep both server-side; never include them in frontend code or logs. Configure a Stripe test-mode webhook at:

```text
https://<your-api-host>/api/payments/webhook
```

Subscribe it to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`. For local development, forward these events with the Stripe CLI and use its printed signing secret as `STRIPE_WEBHOOK_SECRET`.

The buyer client continues to call authenticated `POST /api/payments/init` with `{ "orderId": "..." }`. It should redirect the browser to the returned `data.gatewayUrl`. Stripe returns the browser to `/payment/success` or `/payment/cancel` on the first configured `CLIENT_URL` origin. The success URL includes a Checkout Session id for UI context only: do not treat it as proof of payment. Show a pending/processing state and fetch the authenticated order (`GET /api/orders/:id`) until its server-side `paymentStatus` changes. Prices and payment status are always resolved by the server; clients must not submit or infer them.
