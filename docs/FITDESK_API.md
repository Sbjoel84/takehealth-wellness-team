# TakeHealth FitDesk API

How to connect a FitDesk front end to the TakeHealth backend. One backend, one database, one set of logins.

**Status:** this API is on the `faster-loading` branch and is **not deployed yet**. The live server answers 404 for `/api/fitdesk/*`. It has also not yet been run successfully against a real database.

## Connect

| | |
|---|---|
| Base URL (after deployment) | `https://takehealth-wellness-team-backend.onrender.com` |
| Local | `http://localhost:5000` |
| Request and response schemas | `<base>/api/docs` |
| Format | JSON |

**Browser apps on another address:** add that exact address (for example `https://fitdesk.example.com`) to the backend's `FRONTEND_URL` setting, or the browser will block the calls. `localhost:3000`, `5173` and `8080` are already allowed.

## Sign in

```js
const BASE = "https://takehealth-wellness-team-backend.onrender.com";

const res = await fetch(`${BASE}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email, password }),
});
if (!res.ok) throw new Error("Sign-in failed");
const token = res.headers.get("set-auth-token") ?? (await res.json()).token;

const api = async (path, options = {}) => {
  const r = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...options.headers },
  });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.message), { status: r.status, code: data.code });
  return data;
};

const me = await api("/api/fitdesk/me"); // { role, pages, staffCode, memberNumber }
```

Show or hide screens from `me.pages`. The server checks permission on every request regardless.

Open sign-up is closed. Staff logins come from `POST /api/fitdesk/staff/accounts`; members register through the website or app.

## Rules

- Errors look like `{ "message": "...", "code": "..." }`. 401 means not signed in, 403 not allowed, 404 not found, 409 conflict, 429 too many failed attempts.
- Money is in **kobo** (₦1 = 100 kobo).
- Dates of the gym day and lateness use Lagos time.
- Selling, renewing, paying and stock movements take a unique key: send the same key when retrying, so nothing is charged or counted twice.
- Store no passwords or PINs in your app. A PIN is returned once, when issued.

## Endpoints

All paths start with `/api/fitdesk` and need the bearer token.

### Access, gate and staff

| Method | Path | What it does |
|---|---|---|
| GET | `/me` | My FitDesk role, pages and codes |
| GET | `/staff` | FitDesk staff, for picking people when assigning roles, departments and work |
| GET | `/gate` | The current gate QR code. Needs the terminal permission |
| GET | `/me/pass` | My personal pass for the gate scanner. Valid for one minute, one scan |
| POST | `/gate/scan` | Scan the gate QR with my own phone to clock in or out |
| POST | `/kiosk/punch` | At the gate terminal: clock someone in or out with a pass QR, PIN, member number or staff code |
| GET | `/attendance/live` | Who is in the gym now |
| GET | `/attendance` | Attendance records for a day |
| PUT | `/members/:patientId/credentials` | Give a member a member number and PIN. The PIN is shown once |
| PUT | `/staff/:userId` | Set a staff member's FitDesk role, pages, shift, staff code and PIN |
| GET | `/staff/all` | Everyone with a FitDesk role, with their pages, shift and staff code |
| GET | `/staff/options` | The roles and pages that can be assigned, with each role's default pages |
| GET | `/users` | Find an existing account by name or email, to give it a FitDesk role |
| POST | `/staff/accounts` | Create a login for a new staff member and give it a FitDesk role. The PIN is shown once |

### Members, profiles and wellness

| Method | Path | What it does |
|---|---|---|
| GET | `/members/search` | Find a member by name, email, phone or member number. Trainers see their own |
| POST | `/members` | Register a walk-in member at the desk |
| GET | `/members/:patientId/profile` | A member's gym profile, membership state, streak and badges |
| PUT | `/members/:patientId/profile` | Update a member's gym and contact details |
| GET | `/me/progress` | My streak, visit counts and badges |
| GET | `/me/wellness` | My own daily entries, newest first |
| POST | `/me/wellness` | Log today's weight, steps and the like. Saving again the same day updates it |
| GET | `/members/:patientId/wellness` | A member's own daily entries |

### Gym floor, holidays and sessions

| Method | Path | What it does |
|---|---|---|
| POST | `/attendance/punch` | Front desk: clock a chosen member or staff person in or out |
| GET | `/attendance/board` | Staff on time, late and absent, and members present or not, for a day |
| GET | `/me/calendar` | My attendance for a month |
| GET | `/members/:patientId/calendar` | A member's attendance for a month |
| GET | `/me/shifts` | My own staff clock-in and clock-out history |
| GET | `/holidays` | Holidays on which nobody is marked absent |
| PUT | `/holidays/:day` | Add or rename a holiday |
| DELETE | `/holidays/:day` | Remove a holiday |
| POST | `/attendance/audit` | Run today's absence check and tell managers who is late or absent |
| GET | `/attendance/traffic` | Busy hours: check-ins by weekday and hour, and today's arrivals against departures |
| GET | `/sessions` | Training sessions for a day: mine, or everyone's for managers |
| GET | `/members/:patientId/sessions` | A member's training sessions |
| GET | `/me/sessions` | My training sessions |
| POST | `/members/:patientId/sessions` | Book or log a training session |
| PATCH | `/sessions/:id` | Mark a session done or add notes |

### Memberships and payments

| Method | Path | What it does |
|---|---|---|
| GET | `/plans` | Gym membership plans |
| POST | `/plans` | Create a membership plan |
| PATCH | `/plans/:id` | Change a plan. People who already paid keep what they paid for |
| POST | `/members/:patientId/membership/cycles` | Start a membership, or renew it. Safe to send twice: the same key returns the same result |
| POST | `/membership-cycles/:id/payments` | Record a payment towards an unpaid purchase. Safe to send twice |
| POST | `/members/:patientId/membership/freeze` | Freeze a running membership. Its remaining days are held |
| POST | `/members/:patientId/membership/reactivate` | Reactivate a frozen membership. The frozen days are added back |
| GET | `/me/membership` | My own membership: status, expiry and days left |
| GET | `/members/:patientId/membership` | A member's membership, renewals and payments |
| GET | `/memberships` | Memberships, filterable |
| GET | `/memberships/expiring` | Running memberships that end soon |

### Member portal

| Method | Path | What it does |
|---|---|---|
| GET | `/me/overview` | My member portal: profile, membership, trainer and visit totals |
| GET | `/me/attendance` | My own visit history |

### Dashboard

| Method | Path | What it does |
|---|---|---|
| GET | `/dashboard` | Gym overview: members, attendance, revenue, renewals and staff alerts |

### Fitness assessments

| Method | Path | What it does |
|---|---|---|
| GET | `/assessment-form` | The PAR-Q questions and the 12 section names |
| POST | `/members/:patientId/assessments` | Start an assessment for a member (a draft) |
| PUT | `/assessments/:id/sections/:section` | Save one section of a draft assessment |
| POST | `/assessments/:id/complete` | Sign off an assessment. After this it cannot change |
| GET | `/members/:patientId/assessments` | A member's assessment history |
| GET | `/assessments/:id` | One full assessment. Every read is recorded |
| GET | `/members/:patientId/body-composition` | Weight, BMI and body composition over time, from completed assessments |
| GET | `/me/assessments` | My own completed assessments |

### Trainers

| Method | Path | What it does |
|---|---|---|
| GET | `/trainers` | Trainers with their profiles and client counts |
| PUT | `/trainers/:userId/profile` | Write a trainer's profile. Trainers can edit their own |
| POST | `/members/:patientId/trainer` | Assign a trainer to a member, replacing the current one |
| DELETE | `/members/:patientId/trainer` | End a member's trainer assignment |
| GET | `/trainers/me/clients` | The members assigned to me |
| GET | `/trainers/:userId/clients` | The members assigned to a trainer |
| GET | `/trainers/report` | Trainer performance over the last N days, counted from records |

### Workouts and check-ins

| Method | Path | What it does |
|---|---|---|
| GET | `/exercises` | The exercise library |
| POST | `/exercises` | Add an exercise |
| PATCH | `/exercises/:id` | Change or retire an exercise |
| POST | `/members/:patientId/programs` | Write a workout program for a member |
| GET | `/members/:patientId/programs` | A member's workout programs |
| PATCH | `/programs/:id` | Rename, re-date or finish a program |
| POST | `/programs/:id/items` | Add an exercise to a program |
| DELETE | `/programs/:id/items/:itemId` | Take an exercise out of a program. Past completions are kept |
| POST | `/members/:patientId/checkins` | Record a progress check-in |
| GET | `/members/:patientId/checkins` | A member's progress check-ins |
| GET | `/me/trainer` | My trainer's profile |
| GET | `/me/workouts` | My active programs, with today's exercises and what I have ticked off |
| POST | `/me/workouts/items/:itemId/complete` | Tick off an exercise for today. Sending it again updates it |
| GET | `/me/checkins` | My progress check-ins |

### AFit imports

| Method | Path | What it does |
|---|---|---|
| GET | `/afit/capabilities` | What the AFit integration can and cannot do: verified, partial or unsupported |
| POST | `/me/afit/import` | Import my own body-composition file |
| POST | `/members/:patientId/afit/import` | Import a body-composition file for a member |
| GET | `/me/afit/records` | My imported readings |
| GET | `/me/afit/imports` | My import history (the sync log) |
| GET | `/members/:patientId/afit/records` | A member's imported readings |
| GET | `/members/:patientId/afit/imports` | A member's import history (the sync log) |
| POST | `/afit/records/:id/review` | Confirm that a reading is the member's, or reject it |
| POST | `/afit/imports/:id/review` | Confirm or reject every waiting reading from one import |

### Announcements, organisation and department reports

| Method | Path | What it does |
|---|---|---|
| GET | `/announcements` | Official announcements meant for me |
| POST | `/announcements` | Publish an official announcement to staff, members or both |
| DELETE | `/announcements/:id` | Withdraw an announcement |
| GET | `/organisation` | Organisation profile and health-data boundary policy |
| PUT | `/organisation` | Edit the organisation profile |
| POST | `/department-reports` | Send a daily, weekly or monthly report for review, with an optional PDF or image |
| GET | `/department-reports` | Department reports: mine, or all for reviewers |
| GET | `/department-reports/:id/file` | Download a report's attachment |
| POST | `/department-reports/:id/review` | Approve a report or return it with feedback |

### Departments and deliverables

| Method | Path | What it does |
|---|---|---|
| GET | `/departments` | Departments with their leads and headcount |
| PATCH | `/departments/:id` | Set a department's description and monthly budget |
| GET | `/departments/:id/members` | People in a department |
| PUT | `/departments/:id/members/:userId` | Put someone in a department, as a lead or as staff |
| DELETE | `/departments/:id/members/:userId` | Take someone out of a department |
| POST | `/deliverables` | Give someone a deliverable to track |
| GET | `/deliverables` | Deliverables: mine, or a department's if you lead it |
| POST | `/deliverables/:id/status` | Move a deliverable: start, block or finish it |
| POST | `/deliverables/:id/progress` | Record how far along a deliverable is |

### Requests and approvals

| Method | Path | What it does |
|---|---|---|
| POST | `/requests` | Raise a request: a service ticket, purchase, facilities or HR request |
| GET | `/requests` | Requests: mine, waiting for my decision, or all |
| GET | `/requests/:id` | One request with its history |
| POST | `/requests/:id/transition` | Move a request along: approve, reject, ask for information, start, complete or cancel |
| POST | `/requests/:id/comments` | Add a note to a request's history |

### Expenses

| Method | Path | What it does |
|---|---|---|
| POST | `/expenses` | Claim an expense, with one receipt (add more afterwards) |
| POST | `/expenses/:id/receipts` | Attach another receipt to my claim while it is waiting for review |
| GET | `/expenses` | Expense claims: mine, waiting for review, or all |
| GET | `/expenses/:id/receipts/:receiptId` | Download a receipt |
| GET | `/expenses/:id` | One expense claim |
| POST | `/expenses/:id/review` | Approve or reject a claim. Never your own |
| POST | `/expenses/:id/pay` | Record that an approved claim was paid out. Never your own |
| POST | `/expenses/:id/cancel` | Withdraw my claim while it is waiting for review |

### Inventory

| Method | Path | What it does |
|---|---|---|
| GET | `/inventory` | Stock items |
| POST | `/inventory` | Add a stock item. It starts at zero; receive stock to fill it |
| PATCH | `/inventory/:id` | Change an item's details. Stock changes go through movements |
| POST | `/inventory/:id/movements` | Receive, issue or adjust stock. Safe to send twice with the same key |
| GET | `/inventory/:id/movements` | An item's stock ledger |

### Notifications

| Method | Path | What it does |
|---|---|---|
| GET | `/notifications` | My notifications and how many are unread |
| POST | `/notifications/read-all` | Mark all my notifications read |
| POST | `/notifications/:id/read` | Mark one notification read |

### Reports

| Method | Path | What it does |
|---|---|---|
| GET | `/ops/reports` | Daily, weekly or monthly operations report with department performance |
