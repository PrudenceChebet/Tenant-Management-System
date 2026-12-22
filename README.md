# Tenant Management System (TMS)

A mobile-based distributed tenant management system with AI-assisted priority recommendation for maintenance requests.

| Folder | What it is | Status |
|---|---|---|
| `server/` | Node.js + Express API, Prisma, MySQL | Steps 1 and 2 done: database, login, maintenance request API |
| `client/` | React + Tailwind PWA | Step 3 done: tenant and landlord screens, offline reporting |
| `ai-service/` | Python + FastAPI priority model | Step 4 done: trained model, /predict service, results for the report |

## Putting it online

See **[DEPLOY.md](DEPLOY.md)**: Aiven (database), Render (AI service, and app + API on one address) and Cloudinary (photos), all on free plans.

## What you need installed

- **Node.js 22.18 or newer** (the current LTS is fine): https://nodejs.org
- **MySQL 8**: MySQL Community Server, or XAMPP (it ships MariaDB, which also works)
- **Git**
- Python 3.11+ (only needed later for the AI service)

## Running the server (step 1)

```bash
cd server
npm install                  # also generates the Prisma client
cp .env.example .env         # then edit DATABASE_URL with your MySQL password
```

Create an empty database called `tms` in MySQL (Workbench, phpMyAdmin or `CREATE DATABASE tms;`), then:

```bash
npx prisma migrate dev --name init   # creates all the tables
npm run db:seed                      # adds demo data
npm run dev                          # starts the API on http://localhost:4000
```

Open http://localhost:4000/api/health. You should see:

```json
{ "status": "ok", "database": "connected", "users": 4, "requests": 4 }
```

`npm run db:studio` opens Prisma Studio in the browser so you can look at the tables.

### Demo accounts (password for all: `Password123`)

| Role | Email |
|---|---|
| Landlord | landlord@tms.test |
| Verifier (third party) | verifier@tms.test |
| Tenant (A1) | brian@tms.test |
| Tenant (A2) | faith@tms.test |
| Tenant (B1) | kevin@tms.test |

## Step 2: login and the request API

All endpoints are under `http://localhost:4000/api`. Except for register, login and health, every request needs the header `Authorization: Bearer <token>`, using the token from login.

| Method | Path | Who | What it does |
|---|---|---|---|
| POST | `/auth/register` | anyone | Create an account (`TENANT` or `LANDLORD`) |
| POST | `/auth/login` | anyone | Returns a token and the user |
| GET | `/auth/me` | logged in | Your account and your unit |
| POST | `/requests` | tenant | Report a problem. Priority is set automatically |
| GET | `/requests` | both | Tenants see their own, landlords see their properties'. Open first, then HIGH, MEDIUM, LOW |
| GET | `/requests/:id` | both | One request with its status timeline and overrides |
| PATCH | `/requests/:id/status` | landlord (tenant can only cancel) | SUBMITTED, ASSIGNED, IN_PROGRESS, RESOLVED, or CANCELLED |
| PATCH | `/requests/:id/priority` | landlord | Override the priority. Logged for retraining |
| GET | `/properties` | landlord | Properties with their units and tenants |
| POST | `/properties` | landlord | Add a property |
| POST | `/properties/:id/units` | landlord | Add a unit |
| PUT | `/units/:id/tenant` | landlord | Link a tenant to a unit by email (or `null` to make it vacant) |
| POST | `/requests/:id/photos` | tenant (own request) | Attach up to 3 photos at once, 5 per request (form field `photos`, JPG/PNG/WebP, 5 MB each) |
| DELETE | `/requests/:id/photos/:photoId` | tenant (own request) | Remove a photo |

**How the priority is set:** the API asks the AI service (see `ai-service/README.md`). If it doesn't answer within 3 seconds, or isn't running, the API uses keyword rules instead (see `server/src/services/priority.js`) and saves `prioritySource: "RULE"`. A request is never blocked because the AI is down.

### Trying it with Postman

Import `docs/TMS-API.postman_collection.json` into Postman. Run **Login as tenant** and **Login as landlord** first; they save the tokens for the other requests.

### Automated tests

```bash
npm test             # priority rules and AI fallback (no database needed)
npm run test:api     # full API test; needs the server running and fresh seed data
npm run db:seed      # run again afterwards to reset the demo data
```

## Step 3: the app (React PWA)

You need **two terminals**: one for the API, one for the app.

```bash
# Terminal 1
cd server
npm run dev

# Terminal 2
cd client
npm install        # first time only
npm run dev
```

Open http://localhost:5173 and use the demo account buttons on the login screen.

**Tenant:** report an issue (type, title, where, description), see open and closed requests, open one to see its priority and a timeline of every status change, cancel it while it is still Submitted.

**Landlord:** queue sorted by priority with counts for High, Medium and Low; filters for Open, New, Closed and All; open a request to assign it, start work, resolve or cancel it (with a note for the tenant) or change its priority; manage properties, units and which tenant lives where.

**Offline reporting:** if the phone has no connection, the report is saved on the phone (IndexedDB) and shown under "Not sent yet". It is sent automatically when the connection returns. Lists refresh every 30 seconds.

**Testing offline and the installable app:** these need the production build, because the service worker only runs there:

```bash
cd client
npm run build
npm run preview    # then open http://localhost:4173
```

In Chrome, open DevTools (F12) → Network → change "No throttling" to **Offline**, then report an issue. Switch back to "No throttling" and watch it send.

**On your phone:** with `npm run dev` running, the terminal shows a `Network:` address like `http://192.168.1.20:5173`. Open it on a phone on the same Wi-Fi (allow Node through the Windows firewall if asked). Installing to the home screen and offline mode need HTTPS, so they only work on the phone once the app is deployed.

Screenshots of every screen are in `docs/screenshots/`.

## Step 4: the AI service

See `ai-service/README.md` for setup (Python on Windows) and results. You now run **three** things, plus MySQL in XAMPP:

| Terminal | Folder | Command |
|---|---|---|
| 1 | `server` | `npm run dev` |
| 2 | `client` | `npm run dev` |
| 3 | `ai-service` | `.venv\Scripts\python -m uvicorn app:app --port 8000` |

The AI service is optional at run time: if it isn't running, the API falls back to keyword rules.

## Photos (objective 3)

Tenants can add up to 3 photos when reporting, and more later from the request page (5 in total). The app shrinks each photo to at most 1600 px before sending it, which usually makes it 10 times smaller, saving mobile data. Photos taken offline are kept on the phone with the report and sent together when the connection returns.

**Where photos are stored:**

- With `CLOUDINARY_URL` in `server/.env`: on Cloudinary (free cloud image hosting). This is what you want once the app is online.
- Without it: in `server/uploads` on your laptop. Fine for testing.

The server prints which one it is using when it starts.

**Setting up Cloudinary:** log in at cloudinary.com, open the **Dashboard** (or **Settings → API Keys**), and copy the **API environment variable**. It looks like `cloudinary://123456789012345:abcDEF...@your-cloud-name`. Add it to `server/.env` as `CLOUDINARY_URL="..."` and restart the server. Never put this value in GitHub or share it: it works like a password.

## Database design

Tables: `User`, `Property`, `Unit`, `MaintenanceRequest`, `RequestPhoto`, `StatusHistory`, `PriorityOverride`, plus the draft 3 tables `Charge`, `FollowUp`, `ConditionNote`, `MoveOut`, `MoveOutCharge`, `PushSubscription` and `AppSetting`. See `server/prisma/schema.prisma` for comments on each field.

`npm run db:setup` (and every start on Render) creates any missing table and upgrades an older database in place, keeping its data. The upgrades are listed in `server/prisma/setup-db.js`.

Design decisions worth explaining in the report:

- **`clientId` on each request** is a UUID created on the phone. If an offline request is synced twice, the unique index rejects the duplicate. This makes offline sync safe.
- **`aiPriority` and `priority` are separate.** `aiPriority` is what the model said and never changes. `priority` is what is actually used, and `prioritySource` says whether it came from the AI, the keyword fallback rule, or the landlord.
- **`reportedAt` vs `createdAt`.** `reportedAt` is when the tenant pressed submit, `createdAt` is when the server received it. The gap shows how long a request sat in the offline queue.
- **`StatusHistory`** keeps every status change, which gives the tenant a timeline (objective 4).
- **`PriorityOverride`** logs every landlord correction. These become labelled data for retraining the model.

## Draft 3: accountability after the presentation

Added after lecturer feedback at the presentation (December 2026):

- **The landlord can't close a request.** The landlord marks the work done; only the tenant's confirmation (with a 1 to 5 rating) or the verifier's decision closes it.
- **Verifier (third party).** A caretaker, agent or tenants' welfare officer signs up as a verifier and the landlord links them to a property. Their follow-up queue fills by itself with disputed quotes, jobs the tenant says aren't fixed, finished work the tenant hasn't answered for 3 days, ratings of 2 or lower, and overdue jobs (24 hours high, 3 days medium, 7 days low priority). They log calls and visits and make final decisions.
- **Quotes and charges.** The landlord pays by default. If the tenant should pay all or part, the landlord quotes first; the tenant accepts, disputes, fixes it themselves (with a photo) or leaves it. High priority problems must be repaired by the landlord. Agreed charges come off the deposit or are added to next month's rent, and are only recorded once the fix is confirmed. Payment itself stays outside the app.
- **Move-out.** Open quotes and disputes are settled first, the unit is inspected against its condition record, damage is charged to the deposit, and a final statement shows the refund due or the balance owed. The tenant's account is closed, not deleted.
- **Summary page** with average rating, reopened and disputed jobs, time to fix by priority, and how often the AI priority was kept.
- **Push notifications** (Web Push). The bell in the top bar turns them on for a device. The server makes its own VAPID keys and keeps them in the `AppSetting` table, so nothing needs configuring; to use your own, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (e.g. `mailto:you@example.com`). On an iPhone, notifications only work after adding the app to the Home Screen.
