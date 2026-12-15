# TakeHealth Wellness

The TakeHealth website, client portal and admin area, and the API they share with the mobile app.

| Part | Folder | Hosted on | Address |
|------|--------|-----------|---------|
| Website | `/` | Vercel | https://www.takehealthglobal.com |
| API | `backend/` | Render | https://takehealth-wellness-team-backend.onrender.com |

Built with React, Vite, Tailwind CSS and shadcn/ui; Express, Prisma, PostgreSQL and Better Auth.

## Run it locally

Needs Node.js 20.19 or newer.

```sh
npm install
npm run dev        # http://localhost:8080
```

**The local website uses the live API by default, so anything you submit is real.** To use a
local API instead, copy `backend/.env.example` to `backend/.env`, fill it in, then:

```sh
cd backend
npm install
npm run db:generate
npm run db:push
npm run dev        # http://localhost:5000
```

Start the website with `VITE_BACKEND_PROXY=http://localhost:5000` set in the terminal.

## Before you deploy

```sh
npm run check                   # types, lint, tests and build
cd backend && npm run build
```

Commit `package-lock.json` whenever it changes. The hosts install from it.

## Deploy the website (Vercel)

[vercel.json](vercel.json) holds the build settings. To connect a new Vercel project:

1. In Vercel, choose **Add New > Project** and import this repository. Keep the root directory as `/`.
2. Deploy. No environment variables are required.
3. Under **Settings > Domains**, add `www.takehealthglobal.com` and `takehealthglobal.com`,
   and make the second redirect to the first.

Any other address that needs to use the API must be added to `FRONTEND_URL` on Render.
Without that, pages load but logging in and registering fail.

| Variable | Needed | Purpose |
|----------|--------|---------|
| `VITE_FORMSPREE_URL` | No | Also emails each registration, **including medical history**, through Formspree |

The API address is set in [src/services/api.ts](src/services/api.ts), not in a variable.

## Deploy the API (Render)

[render.yaml](render.yaml) describes the service. Set these in the Render dashboard:

| Variable | Needed | Purpose |
|----------|--------|---------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `BETTER_AUTH_SECRET` | Yes | Signs sessions. Generate with `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | Yes | Public address of the API |
| `FRONTEND_URL` | No | Extra website addresses allowed to use the API, separated by commas |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First time | Creates the admin login at start-up. Remove the password after signing in |

The database structure is updated from `backend/prisma/schema.prisma` at each start.

## After you deploy

- The home page loads, and so does `/about` when opened directly.
- `/health/database` on the API answers `"database":"connected"`.
- An admin can sign in at `/login`.
