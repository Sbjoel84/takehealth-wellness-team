# Deploying FitDesk

FitDesk is part of the existing TakeHealth app: the same backend, database, logins and website. There is nothing extra to host.

## 1. Before you deploy

| Setting | Where | What it does |
|---|---|---|
| `FITDESK_DATA_KEY` | backend env | Encrypts fitness assessments. **Back it up. If it is lost or changed, saved assessments cannot be read.** |
| `FITDESK_SIGNING_KEY` | backend env | Signs gate QR codes and keys PIN hashes. Changing it means every PIN must be reissued. |
| `BETTER_AUTH_SECRET` | backend env | Existing. Both FitDesk keys fall back to it when unset, which ties them to it: set both keys so rotating it is safe. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | backend env | Existing. Creates the first super admin at start-up. Remove the password once signed in. |

`render.yaml` generates both FitDesk keys on first deploy. Copy them from the Render dashboard into your password manager straight away.

If you already store assessments (you do not yet, as nothing is live), do not set `FITDESK_DATA_KEY` to a new value: that would orphan them.

## 2. Database

The new tables are additive: `render.yaml` runs `prisma db push` at start, and `db push` refuses changes that would lose data instead of applying them. It adds tables and two nullable columns on `Patient` (`memberNumber`, `pinHash`). Nothing existing is dropped or renamed.

- Take a database backup/snapshot first.
- The SQL equivalent and the rollback for each module are in `backend/prisma/sql/fitdesk.sql`. Rolling back drops only FitDesk tables.
- The first start also installs a trigger that makes the AFit sync log append-only, and seeds the eight departments. Both are safe to run repeatedly.

## 3. First sign-in and staff

1. Sign in with `ADMIN_EMAIL`. That account is the super admin; nobody becomes one any other way.
2. Open **Admin → Staff access → Add staff**. Create logins for staff (12+ character password) or give an existing account a role. A PIN is shown once.
3. Open **Admin → Gym memberships → Plans** and add your plans, then sell memberships.
4. For each member, use **Issue number & PIN** on their row. The PIN is shown once.
5. On the reception tablet, sign in as a staff member with the kiosk permission (receptionist by default) and open `/fitdesk`.

Existing members cannot clock in until they have a paid, running membership.

## 4. Website

The website is static. `vercel.json` and `render.website.yaml` now send `Permissions-Policy: camera=(self)` so the kiosk can scan QR codes. Camera scanning uses the browser's `BarcodeDetector`; Safari on iPhone does not have it, so those devices use the PIN, member number or staff code fields instead.

## 5. Check the deployment

```
node scripts/smoke.mjs https://<your-backend>
SMOKE_TOKEN=<staff bearer token> node scripts/smoke.mjs https://<your-backend>
```

It checks the server and database are up and that FitDesk routes refuse anonymous callers. It only reads.

Then, by hand: sign in as a receptionist, issue a member PIN, sell a membership, clock the member in at `/fitdesk`, and see them in the live count.

## 6. Tests

`docker compose -f docker-compose.test.yml up -d`, then follow the comments at the top of that file. CI (`.github/workflows/ci.yml`) runs the same against a Postgres service on every push, including the database tests.

## 7. Known limits

- AFit: file import only. Live HealthKit / Health Connect needs the mobile apps. The AFit CSV layout has not been checked against a real export.
- Notifications appear in the bell (checked each minute); nothing is emailed or texted.
- No staff rota or leave records, so the absence alert assumes everyone works every day.
- Online payments for gym memberships are not connected to Paystack; staff record payments.
- Signed-off assessments cannot be edited; there is no retention or deletion tool.
