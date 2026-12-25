# CareSync — Server (REST API)

Backend REST API for **CareSync**, a telehealth and specialist care booking platform that connects patients with verified doctors and clinics, gives operators tools to run their practice, and gives administrators oversight of verification, users, payments and platform analytics.

- **Live site:** https://caresync-client-mu.vercel.app (the Next.js frontend proxies `/api/*` to the active Render backend, so the browser only talks to the live site origin)
- **Client repository:** `caresync-client` (Next.js App Router)
- **API base path:** `/api`

## Demo Accounts (test credentials)

**Public demo credentials are not currently available for the live deployment.** Existing live accounts use private passwords configured through server environment variables and managed outside this repository; working admin, compliance-admin, operator and patient passwords are not published here. The `@1234` demo passwords shown in earlier revisions do not work in production.

`npm run seed` is intended only for a disposable local database. It creates or updates the admin and compliance-admin accounts, the demo patient and operator accounts, demo doctor profiles and slots from environment variables; re-running it overwrites existing account passwords and profiles. **Never run `npm run seed` against the live/production database.**

- For local development, configure the seed passwords in your local `.env` and use those accounts only against the local database.
- For the live site, use your own private credentials for the role you need.

## Key Features

- **Authentication & roles** — email/password registration and login, optional Google Sign-In (ID token verification), JWT stored in an HttpOnly cookie, CSRF token claim, `user` / `operator` / `admin` role guards, account suspension.
- **Doctor catalog** — public listings of approved, non-suspended doctors with compound filters (search text, department, city, fee range), sorting and server-side pagination; doctor profile and open slots.
- **Clinic directory & departments** — six default departments (Cardiology, Neurology, Pediatrics, Dermatology, Orthopedics, General Medicine), clinics grouped from approved doctors, and public platform stats.
- **Operator doctor profile** — operators submit/update their professional profile (department, qualifications, license number and document URL, chamber details, fee). New or edited profiles go back to `pending` until an admin approves them; updates to an approved profile keep it approved.
- **Schedule & slots** — operators create, edit and delete consultation slots (`in-person` or `online`). A unique index plus a short distributed lock prevents duplicate or overlapping slot creation.
- **Booking with collision prevention** — patients book a slot with their symptoms. The requested doctor/date/time slot must be `available`; colliding or already-booked requests are rejected with a clean error. Unpaid bookings hold the slot until `PAYMENT_HOLD_MINUTES` expires, then a sweeper releases it.
- **Payments (SSLCommerz Sandbox)** — payment initiation, gateway redirect, success/fail/cancel callbacks and IPN handling, idempotent confirmation, payment history, audited admin detail view and downloadable PDF receipts. Gateway config is optional: without credentials the API returns `503 PAYMENT_GATEWAY_NOT_CONFIGURED`.
- **Operator consultation workflow** — patient queue, attendance marking (`present` / `no-show`), start and complete consultation (clinical notes required), digital prescription, and a PDF consultation notes download for the patient or treating doctor.
- **Operator analytics** — single MongoDB aggregation pipeline (`$match`, `$group`, `$lookup`, `$project`) for paid revenue, monthly appointment volume and doctor ratings.
- **Admin dashboard API** — platform overview analytics, doctor verification queue (approve/reject with a note, verification badge toggle, suspend/reactivate doctor accounts through their owner user), user and role management with admin/self protection, transaction listing and audit trail.
- **AI Health Assistant** — Google Gemini-powered triage chat grounded in CareSync data (active departments and approved, non-suspended specialists only), with structured JSON replies, urgency levels, red flags and a safety disclaimer. See [AI Health Assistant](#ai-health-assistant).
- **Contact support** — validated contact form that stores a support ticket and returns a reference number.
- **Image uploads** — authenticated image upload to ImgBB (JPG/PNG/WEBP/GIF, max 5 MB) for avatars and license documents.
- **Oversight audit log** — verification, badge, role, suspension, payment detail access and receipt downloads are recorded with the acting admin.

## Tech Stack

- Node.js 20+ with Express 5 and TypeScript (strict)
- MongoDB with Mongoose (Atlas or local replica set)
- JWT (`jsonwebtoken`) in HttpOnly cookies, bcrypt password hashing
- Zod request and environment validation
- Google Gemini REST API via built-in `fetch` (no extra SDK dependency)
- SSLCommerz Sandbox for payments, PDFKit for receipts and clinical notes
- Multer + ImgBB for image uploads
- Helmet, CORS allowlist, `express-rate-limit`
- Vitest + Supertest + `mongodb-memory-server` for integration tests

## Local Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your environment file from the example and fill in the values:

   ```bash
   copy .env.example .env
   ```

   Minimum for a full local demo:

   - `MONGODB_URI` — local MongoDB replica set or MongoDB Atlas connection string.
   - `JWT_SECRET` — at least 32 random characters (required in production).
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD` — main admin account.
   - `SEED_COMPLIANCE_ADMIN_EMAIL` / `SEED_COMPLIANCE_ADMIN_PASSWORD` — second admin (must differ from the main admin).
   - `SEED_PATIENT_EMAIL` / `SEED_PATIENT_PASSWORD` and `SEED_OPERATOR_EMAIL` / `SEED_OPERATOR_PASSWORD` — demo patient and operator accounts.
   - `GEMINI_API_KEY` — optional; enables the AI Health Assistant.

   Generate a JWT secret with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

3. Seed a local database (safe to re-run; guarded by default):

   ```bash
   npm run seed
   ```

   The seed refuses to run when `NODE_ENV=production` or when `MONGODB_URI` is not a local loopback connection (`localhost`, `127.0.0.1`, or `[::1]`). The `SEED_ALLOW_UNSAFE_TARGET=true` override is a break-glass option only and must not be used against the live/production database. All four seed account emails (Admin, Compliance Admin, Patient and Operator) must be unique.

   This upserts the six departments, both admin accounts, the demo patient and operator accounts, nine approved doctors across all six departments, and upcoming consultation slots for each doctor (re-running resets the demo doctor profiles and keeps existing accounts/slots without duplicating them).

4. Start the development server:

   ```bash
   npm run dev
   ```

   The API starts on `http://localhost:5000`. Check health with `curl http://localhost:5000/api/health`.

5. Start the client (`../caresync-client`, `npm run dev`) on `http://localhost:3000`. The client proxies `/api/*` to `http://localhost:5000` by default.

## Deployment (Render)

- The live backend is the existing Render service currently targeted by the Vercel project's `API_PROXY_TARGET`. Keep using that service; do not replace it with a legacy or unrelated Render hostname.
- Render settings: root directory = repository root, runtime = Node (`>=20`), build command `npm ci && npm run build`, start command `npm start`, health check path `/api/health`.
- Production environment names include `NODE_ENV`, `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL`, `CLIENT_ORIGINS` and `SERVER_URL`, plus optional AI, Google, ImgBB and SSLCommerz settings listed below. Set `CLIENT_URL` and `CLIENT_ORIGINS` for the canonical frontend `https://caresync-client-mu.vercel.app`, and `SERVER_URL` to the public URL of the active Render service (used for payment callbacks).
- Startup only connects to MongoDB and runs the existing booking-hold expiry sweep; it does not seed or migrate data. Never run `npm run seed` against the live database.
- Apply environment changes in the Render dashboard. Do not run a Blueprint sync until `render.yaml` has been checked against the existing service (its frontend origin values are currently behind the canonical URL).

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `NODE_ENV` | No | `development` (default), `test` or `production`. |
| `PORT` | No | API port (default `5000`). |
| `MONGODB_URI` | Yes | MongoDB connection string. |
| `CLIENT_URL` | No | Canonical frontend origin used in redirects and links (default `http://localhost:3000`). |
| `CLIENT_ORIGINS` | No | Comma-separated allowed browser origins for CORS/CSRF. |
| `JWT_SECRET` | Production | Secret for signing auth tokens (min 32 characters); dev/test fall back to a dev-only secret. |
| `JWT_EXPIRES_IN` | No | Session lifetime (default `7d`). |
| `GOOGLE_CLIENT_ID` | For Google login | Google OAuth Web Client ID; must match the client value. |
| `IMGBB_API_KEY` | For uploads | ImgBB API key used for avatar and license image uploads. |
| `PAYMENT_HOLD_MINUTES` | No | Minutes an unpaid booking holds a slot (default `15`). |
| `SLOT_LOCK_TTL_MS` | No | Lifetime of the short slot creation/edit lock (default `10000`). |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD` | For payments | SSLCommerz sandbox credentials; leave empty to disable online payments. |
| `SSLCOMMERZ_IS_SANDBOX` | No | `true` (default) for sandbox, `false` for live. |
| `SERVER_URL` | No | Public base URL of this API for gateway callbacks; falls back to `CLIENT_URL` (works locally through the `/api` proxy). |
| `GEMINI_API_KEY` | For AI | Google AI Studio API key; empty disables the assistant (`503 AI_NOT_CONFIGURED`). |
| `GEMINI_MODEL` | No | Gemini model name (default `gemini-2.5-flash`). |
| `AI_ENABLED` | No | `true` (default) or `false` to turn the assistant off without removing the key. |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Seed | Main admin account. |
| `SEED_COMPLIANCE_ADMIN_EMAIL`, `SEED_COMPLIANCE_ADMIN_PASSWORD` | Seed | Second admin for exceptional clinical access approval. |
| `SEED_PATIENT_EMAIL`, `SEED_PATIENT_PASSWORD` | Seed | Demo patient account. |
| `SEED_OPERATOR_EMAIL`, `SEED_OPERATOR_PASSWORD` | Seed | Demo operator account (Dr. Farhana Rahman). |
| `SEED_ALLOW_UNSAFE_TARGET` | No | Safety override for `npm run seed` (default `false`). Set to `true` only to intentionally allow seeding with `NODE_ENV=production` or a non-local MongoDB URI. |

All secrets stay in `.env` (never committed). See `.env.example` for commented guidance.

## AI Health Assistant

- `GET /api/ai/status` → `{ enabled, disclaimer }` so the client can show availability and the safety notice.
- `POST /api/ai/chat` → body `{ messages: [{ role: "user" | "assistant", content: string }] }` (1–12 messages, last from `user`, each ≤ 2000 chars, total ≤ 8000 chars). Public endpoint with its own rate limit of 30 requests per 15 minutes.
- The server calls Gemini with a system prompt that restricts it to general triage guidance, forbids diagnosis/prescription, requires an emergency instruction to call 999 and Bangla replies for Bangla questions, and asks for structured JSON: `reply`, `urgency` (`emergency | urgent | routine | general`), `redFlags` and `departmentSlugs`.
- **Grounding:** the model only picks slugs from active departments; the server matches them to real departments (max 2) and returns up to 4 approved, non-suspended specialists from those departments, with verified doctor counts. The model never queries the database directly.
- **Errors:** `503 AI_NOT_CONFIGURED` (missing key or `AI_ENABLED=false`), `503 AI_BUSY` (Gemini 429/503), `502 AI_UPSTREAM_ERROR` / `AI_EMPTY_RESPONSE` (timeout, bad JSON or empty answer), `429 AI_RATE_LIMITED` (own limiter) and `400 VALIDATION_ERROR` for invalid conversations.
- **Safety:** every response carries the `AI_DISCLAIMER` text; the client always shows a safety notice and an emergency banner for `emergency` replies.

## API Overview

All responses use the envelope `{ "success": true, "message": "...", "data": ..., "meta"?: {...} }` or `{ "success": false, "message": "...", "code": "...", "errors"?: [...] }` and are sent with `Cache-Control: no-store`.

### Public

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check (not rate limited). |
| `GET` | `/api/departments` | Active departments with approved doctor counts. |
| `GET` | `/api/clinics` | Clinics grouped from approved doctors, with cities. |
| `GET` | `/api/doctors` | Approved doctor catalog. Query: `q`, `department` (slug), `city`, `minFee`, `maxFee`, `sort` (`rating`, `fee_asc`, `fee_desc`, `experience`, `newest`), `page`, `limit`. |
| `GET` | `/api/doctors/:id` | Public doctor profile. |
| `GET` | `/api/doctors/:id/slots` | Upcoming available slots for a doctor. |
| `GET` | `/api/stats` | Platform stats (doctors, departments, cities, clinics, average rating, reviews). |
| `POST` | `/api/contact` | Submit a contact/support ticket; returns a reference. |
| `GET` | `/api/ai/status` | AI assistant availability and disclaimer. |
| `POST` | `/api/ai/chat` | AI triage reply (rate limited, see above). |

### Authentication & profile

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Register as `user` (patient) or `operator` (doctor/clinic). |
| `POST` | `/api/auth/login` | Public | Email/password login; sets HttpOnly cookie and returns CSRF token. |
| `POST` | `/api/auth/google` | Public | Google Sign-In with ID token. |
| `GET` | `/api/auth/me` | Any signed-in user | Current user session. |
| `POST` | `/api/auth/logout` | Any | Clear the session cookie. |
| `PATCH` | `/api/users/me` | Any signed-in user | Update name, phone, bio, profile image URL. |
| `POST` | `/api/uploads/image` | Any signed-in user | Upload an image to ImgBB (multipart field `image`; JPG/PNG/WEBP/GIF ≤ 5 MB). |

### Patient

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/appointments` | Patient | Book a slot (with symptoms). Rejects collisions/double booking. |
| `GET` | `/api/appointments` | Signed-in user | Own appointments (operators see their queue). |
| `GET` | `/api/appointments/:id` | Owning patient / treating operator | Appointment detail. |
| `POST` | `/api/appointments/:id/cancel` | Patient | Cancel a pending appointment and release the slot. |
| `GET` | `/api/appointments/:id/notes` | Patient or treating doctor | Download consultation notes as PDF. |
| `POST` | `/api/payments/init` | Patient | Start an SSLCommerz payment for a pending appointment. |
| `GET` | `/api/payments` | Patient | Own payment history. |
| `GET` | `/api/payments/:id` | Owner or admin | Payment details (admin access is audited). |
| `GET` | `/api/payments/:id/receipt` | Owner or admin | Download PDF receipt (admin access is audited). |
| `GET/POST` | `/api/payments/sslcommerz/{success,fail,cancel,ipn}` | Gateway callbacks | SSLCommerz status handlers (verified with the gateway validation API). |

### Operator (Doctor / Clinic)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/operator/profile` | Load own doctor profile and verification status. |
| `PUT` | `/api/operator/profile` | Create/update own doctor profile (submits for verification). |
| `GET` | `/api/slots` | List own slots (filters: date range, status; paginated). |
| `POST` | `/api/slots` | Create a slot. Doctor details come from the session, never the request body. |
| `PATCH` | `/api/slots/:id` | Edit an available slot. |
| `DELETE` | `/api/slots/:id` | Delete an available slot. |
| `GET` | `/api/analytics/operator` | Revenue, monthly appointment volume and ratings (aggregation pipeline). |
| `PATCH` | `/api/appointments/:id/attendance` | Mark patient `present` or `no-show`. |
| `POST` | `/api/appointments/:id/start` | Start the consultation. |
| `POST` | `/api/appointments/:id/complete` | Complete the consultation with clinical notes. |
| `PUT` | `/api/appointments/:id/prescription` | Issue or update a digital prescription. |

### Admin

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/admin/overview` | Platform totals, monthly paid revenue and top specialties. |
| `GET` | `/api/admin/doctors` | Doctor verification queue (status/search filters, paginated). |
| `PATCH` | `/api/admin/doctors/:id/verification` | Approve or reject a doctor profile (rejection requires a note). |
| `PATCH` | `/api/admin/doctors/:id/badge` | Toggle the verified badge on an approved doctor. |
| `GET` | `/api/admin/users` | User list (search, role/status filters, paginated). |
| `PATCH` | `/api/admin/users/:id/role` | Promote/demote a user (admin and self accounts protected; operators with doctor profiles cannot be demoted). |
| `PATCH` | `/api/admin/users/:id/suspension` | Suspend (reason required) or reactivate a user; mirrored to `Doctor.ownerSuspended`. |
| `GET` | `/api/admin/payments` | All payment transactions (status/search filters, paginated). |
| `GET` | `/api/admin/audit-logs` | Recent oversight audit trail (paginated). |

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start the API in watch mode with `tsx` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run start` | Run the compiled server |
| `npm run typecheck` | Type-check without emitting files |
| `npm run seed` | Seed departments, admins, demo accounts, doctors and slots |
| `npm test` | Run the integration test suite (Vitest) |

## Testing

```bash
npm test
```

The suite currently covers **17 test files / 176 tests** (all passing) against an in-memory MongoDB replica set:

- auth, Google login, profile and image upload validation
- catalog filters/sorting/pagination, clinics, departments and stats
- slots CRUD and collision prevention
- booking, hold expiry, cancelling, operator queue actions, prescriptions and notes PDF
- SSLCommerz init/callbacks/IPN, idempotent confirmation, receipts and access control
- operator analytics aggregation, operator doctor profile and suspension filtering
- admin overview, verification, users/roles/suspension, payments, audit logs
- AI Health Assistant status, validation, grounding, failure modes and rate-limit errors (Gemini `fetch` mocked)
- seed validation and idempotency for admin and demo data

## Security Notes

- Secrets (database URL, JWT secret, payment keys, Gemini key, seed passwords) live only in environment variables; `.env` is git-ignored and `.env.example` contains no secrets.
- Auth cookie is HttpOnly, SameSite and first-party (through the client's `/api` proxy). State-changing requests require a matching CSRF header when a session cookie is present, and browser `Origin` must be in `CLIENT_ORIGINS`.
- Passwords are hashed with bcrypt; registration and seed passwords must satisfy the assignment rule (min 6 characters, upper and lower case).
- Helmet security headers, strict JSON body limit, zod validation on input, allowlisted CORS origins and rate limiting (300 requests / 15 min per IP globally and 30 / 15 min for AI chat).
- Clinical notes and prescriptions are readable only by the owning patient and the treating doctor; admin platform tools never expose clinical content.

## Project Structure

```
src/
  config/       Environment validation and MongoDB connection
  lib/          Shared helpers (API envelope, errors, JWT, password, time, PDF, catalog)
  middleware/   Auth/role guards, CSRF, error handling, upload handling
  models/       Mongoose models (User, Doctor, Department, Slot, Appointment, Payment, ...)
  routes/       Express route modules mounted under /api
  services/     Business logic (payments, analytics, AI, operator, admin, seed, demo seed)
  app.ts        Express application factory
  index.ts      Server entry point
  seed.ts       Database seed script (`npm run seed`)
tests/          Vitest + Supertest integration tests and helpers
```

## License

Private project built for educational purposes.
