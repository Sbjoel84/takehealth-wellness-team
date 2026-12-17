# Data protection (Nigeria Data Protection Act 2023)

A working document for your lawyer or data protection officer. It is **not** legal advice and not a statement that TakeHealth complies.

## What we hold

| Data | Examples | Sensitive? |
|---|---|---|
| Identity and contact | Name, email, phone, date of birth, address, emergency contact | |
| Health | Allergies, medical history, blood type, PAR-Q and fitness assessments, body composition, wellness entries | Yes |
| Visits | Appointments, gym attendance | Can reveal health |
| Money | Payments, payment receipts, memberships | |
| Messages and files | Messages with staff, uploaded documents | Can contain health data |
| Staff | Roles, clock-ins, expenses | |

Held by: the database (Neon or the provider in `DATABASE_URL`), the server host (Render), the website host (Vercel), Formspree (registration form notifications), Paystack and Google if switched on, and Sentry if switched on. Confirm each one's storage country and sign its data processing agreement.

## What the software does

- Each request is checked on the server against the person's role; FitDesk denies by default.
- Fitness assessments are encrypted in the database. **Other health fields, such as allergies and medical history, are not encrypted by the application.**
- Passwords and PINs are stored hashed.
- Sensitive actions are recorded in an audit log.
- Request logs hold no bodies or query strings.
- A person can download their data and ask for deletion under **Security & privacy**. Deletion requests appear in the admin App Inbox.
- Two-step sign-in for staff is available, and enforced once `REQUIRE_STAFF_MFA=true`.

## Needs a decision now

When `VITE_FORMSPREE_URL` is set, the website also sends each registration, **including allergies and medical history**, to Formspree as an email notification. The admin area already receives the registration, so consider removing the health fields from that notification or switching it off.

## To do before a large launch

- [ ] Appoint a data protection officer, and check whether TakeHealth must register with the Nigeria Data Protection Commission as a controller of major importance.
- [ ] Record the lawful basis for each kind of data, and get explicit consent for health data everywhere it is collected.
- [ ] Carry out a data protection impact assessment.
- [ ] Check the privacy policy matches this page, including who receives data and where it is stored.
- [ ] Check the rules for sending data outside Nigeria.
- [ ] Decide how long each kind of data is kept. Nothing is deleted automatically today.
- [ ] Write the deletion procedure: what is erased, what law requires you to keep, and who does it by when.
- [ ] Decide how to handle access requests that the download does not cover, such as staff notes and uploaded files.
- [ ] Set rules for children's data, if anyone under 18 can register.
- [ ] Give each staff member the least access they need, and remove it when they leave.
- [ ] Commission a penetration test.

## If data is exposed

1. Contain it: revoke sessions, rotate keys and passwords, take the affected part offline.
2. Record what happened, when, whose data, and what was done.
3. Tell the lawyer or data protection officer the same day. The Act gives 72 hours to notify the Commission of a breach likely to risk people's rights, and affected people must be told when the risk is high.

| Role | Name | Phone |
|---|---|---|
| Decides and notifies | | |
| Technical lead | | |
| Lawyer / data protection officer | | |

## Penetration test brief

Give the tester a staging copy with made-up data, and one account for each role. Ask them to focus on:

- reaching another person's records by changing an id;
- a lower role doing what a higher one can;
- sign-in, password reset, two-step sign-in and the gate PIN;
- file uploads and the AFit import;
- payments: amounts, repeats and forged callbacks;
- the public forms under heavy or abusive use.

Fix serious findings and have them retested before launch.
