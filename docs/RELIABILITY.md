# Running TakeHealth reliably

## What is built, and what still needs you

| Item | In the code | You still need to |
|---|---|---|
| Tests on a real database | CI runs them on PostgreSQL 16 on every push | Check the run is green before releasing |
| Staging | `render.staging.yaml` | Create the service, a second database and the `staging` branch |
| Backups | `scripts/backup.mjs`, `scripts/restore-drill.mjs`, drill in CI | Turn on your database's backups and run a drill on real backups |
| Error tracking | Ready, off | Create a Sentry project and set the keys |
| Uptime alerts | `.github/workflows/uptime.yml` | Merge to `main`, add an outside monitor |
| Logs | One JSON line per request, with an id | Read them in Render, or forward them to a log service |
| API versioning | `/api/v1`, contract test | Use `/api/v1` in the next app release |
| Bad networks | Safe retries, saved copies, offline page | Try it on a real phone with the connection switched off |
| Heavy load | Load shedding, `scripts/load-test.mjs` | Pay for instances and load-test on staging |
| Staff two-step sign-in | Ready, not enforced | Have staff set it up, then set `REQUIRE_STAFF_MFA=true` |

## Releasing

1. Push to a branch, and wait for CI to pass.
2. Merge it into `staging`. Render deploys the staging server.
3. For the website, point a Vercel preview of `staging` at it: set `VITE_STAGING_API_URL` for the **Preview** environment only. **A preview without it talks to the live server and live data.**
4. Try the change on staging, then merge into `main`.

Database changes are applied at start with `prisma db push`, which refuses changes that would lose data. Keep changes additive: add a column or table, move to it, and remove the old one in a later release.

To undo a release, use **Rollback** on the earlier deploy in Render and in Vercel.

## Backups

1. Turn on point-in-time restore for the database. On Neon, check how far back your plan keeps history; the free plan keeps very little.
2. Also take your own encrypted copy, kept somewhere else, at least daily:

   ```
   DATABASE_URL=... BACKUP_PASSPHRASE=... node scripts/backup.mjs
   ```

3. Practise once a month, into an empty database with `restore` in its name:

   ```
   BACKUP_PASSPHRASE=... RESTORE_DATABASE_URL=... node scripts/restore-drill.mjs backups/<file>
   ```

4. Keep `BACKUP_PASSPHRASE`, `BETTER_AUTH_SECRET`, `FITDESK_DATA_KEY` and `FITDESK_SIGNING_KEY` in a password manager. A restored database is unreadable in places without them.

Both scripts need the PostgreSQL client tools, version 16 or the same as your database. Uploaded files are stored in the database, so one backup covers them.

| Drill date | Backup used | Time taken | Who |
|---|---|---|---|
| | | | |

## Hearing of faults first

- Set `SENTRY_DSN` on the server and `VITE_SENTRY_DSN` on the website. Request contents and user details are removed before sending. Error messages can still quote a value, so limit who can see the project.
- Add an outside monitor (for example UptimeRobot or Better Stack) on `https://<server>/health/ready` and on the website, alerting by email and SMS. GitHub's schedule is a backstop only.
- Every answer carries `X-Request-Id`. Search the logs for it to find one request.

## API versioning

`/api/v1/...` and `/api/...` are the same version 1. Old app copies keep working if, within version 1, you:

- only add endpoints, optional request fields and response fields;
- never remove, rename or change the type of a field, and never make an optional field required.

`backend/test/contract.test.ts` fails if an endpoint disappears. It does not check fields, so review those by eye. A breaking change goes under `/api/v2`, with version 1 left running.

## Bad networks

- Changes are sent with an `Idempotency-Key`. A repeat of the same action gets the first answer back instead of acting again. Answers are kept, encrypted, for one day.
- Reads and keyed changes are retried up to four times with growing waits.
- Saved offline copies cover the service list, directory, announcements, membership, workouts and attendance calendar. Health readings, messages and appointments are never saved. Signing out clears the copies.
- Nothing is queued to send later: a change made offline is refused, so nobody believes a payment went through when it did not.
- Other clients, such as the mobile app, get the same protection only if they send the header.

**Release the server before the website** the first time, or the website could retry against a server that does not yet check keys.

## Load

Before 5,000 people register together:

1. Move to paid instances, at least two. The free plan sleeps and cannot take this load.
2. Use Neon's pooled address with `connection_limit` set (see `backend/.env.example`). Instances times limit must stay within what the database allows.
3. On staging, using the same instance size and number as production:

   ```
   node scripts/load-test.mjs https://<staging> --total 5000 --at-once 500
   ```

4. Raise `REGISTRATION_LIMIT_PER_IP` for a planned event. Mobile networks put many phones behind one address.

When one server is full it answers "busy" at once and the website tries again. Password hashing is the slow part of registration, so more CPU is what helps. No capacity figure is claimed here until you have run the test on the real setup.

## Later, when measurements call for it

| Step | When | Note |
|---|---|---|
| Redis for rate limits | More than one instance and abuse seen | Today each instance counts its own, so limits multiply by the number of instances |
| Separate worker | Hourly checks slow the web servers | Ready: run `npm run worker`, and set `RUN_JOBS=false` on the web servers |
| Object storage | The database grows mostly from files | Receipts and documents are in the database now |
| Read replicas | Database CPU stays high from reading | |

## Staff two-step sign-in

1. Each member of staff opens **Security & privacy** (shield icon), sets it up with an authenticator app, and saves the backup codes.
2. Then set `REQUIRE_STAFF_MFA=true`. Staff without it can do nothing else until they set it up.

With it on, an account cannot use Google sign-in. The mobile app has no code screen, so someone with it on cannot sign in there. If staff lose both phone and backup codes, someone with database access must delete their `two_factor` row and set `twoFactorEnabled` to false.
