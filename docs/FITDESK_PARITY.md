# FitDesk OS to TakeHealth: where each feature went

FitDesk OS (`Sbjoel84/TakeHealth-FitDesk`) is being retired in favour of the screens inside TakeHealth. This list was drawn from its source code.

**"Built" means written, type-checked and compiling. None of it has been clicked through or run against a real database yet.**

## Built

| FitDesk OS | In TakeHealth |
|---|---|
| Front gate: QR, camera (with flip), PIN, member and staff codes, low-days alert with beep, dark mode | `/fitdesk`, `/gate-checkin` |
| Executive dashboard: members, revenue (today, month, last month, year), plan split, renewals, late and absent staff, activity | `/admin/fitdesk` |
| Traffic heatmap, arrivals against departures | `/admin/fitdesk`, `/admin/attendance` |
| Attendance calendar, staff punctuality, absent clients, CSV export, holidays, daily absence audit | `/admin/attendance` |
| Reception desk: check in and out, who is inside, walk-in registration | `/admin/attendance`, `/admin/gym` |
| Client directory, profile, emergency contact, goals, AFit ID, edit | `/admin/gym`, `/admin/gym/members/:id` |
| Plans with features, sell, renew, discount, payments, freeze | `/admin/gym` |
| 12-section fitness assessment with PAR-Q and consent | `/admin/assessments` |
| Coach profiles (title, experience, philosophy, location, hours, languages, certifications) | `/admin/trainers` |
| Client assignment, workout programs with weights, session logger, progress check-ins, trainer performance | `/admin/trainers` |
| Trainer and department report upload, approve or return | `/admin/operations` (My reports), `/admin/approvals` |
| Client portal: membership, pass, coach, workouts, calendar, achievements, daily wellness log, assessments, AFit, announcements | `/portal/gym` |
| Staff QR pass and shift history | `/admin/my-pass` |
| Departments with leads and monthly budgets, service requests with notes, expenses with receipts and supplier, inventory with location, custodian, transfer and wastage, deliverables with priority, progress and definition of done | `/admin/operations` |
| Approval centre | `/admin/approvals` |
| Official circulars and notifications | `/admin/announcements`, bell, `/portal/gym` |
| Staff registration, roles and per-page access, organisation profile and health-data policy | `/admin/staff` |
| Quick actions, member search, light and dark theme | Admin header |

## Deliberately different

| FitDesk OS | TakeHealth | Why |
|---|---|---|
| Printable or downloadable static member QR badge | A pass that changes every minute and works once | A printed code can be photographed and reused by someone else. |
| Admin e-mail addresses written into the code | Super admin set up on the server | Your brief ruled out hard-coded privileged access. |
| PINs readable by staff | PINs shown once, stored only as a keyed hash | Protects members if the database leaks. |
| Business rules run in the browser | Rules run on the server | The browser can be edited by whoever holds it. |
| Report attachments of CSV, XLSX or DOCX | PDF, JPG, PNG or WEBP | Only file types whose contents can be checked are accepted. |

## Needs something from you

| Item | What is needed |
|---|---|
| Google sign-in | A Google OAuth client. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the backend and `VITE_GOOGLE_SIGNIN=true` on the website. It signs in existing accounts only, and has not been tried. |
| Live Apple HealthKit and Health Connect | Native mobile apps. A website cannot read them. File import works from `/admin/afit` and the portal. |
| Membership plans | Add your plans in `/admin/gym`. The eight departments are created automatically. |
| Existing data in FitDesk OS's Firebase | **Not migrated.** If it holds real members or payments, export it before switching the app off. |

## Retiring FitDesk OS

Do this only after TakeHealth is deployed and checked, and any Firebase data is exported:

1. In the FitDesk OS repository, turn off GitHub Pages (Settings, Pages).
2. In the Firebase console, set the Firestore rules to deny all reads and writes.
3. Archive the repository (Settings, Archive). Archiving keeps the code and can be undone.
