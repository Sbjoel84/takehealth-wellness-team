# Facility ecosystem: plan

Written after inspecting this repository and the mobile app (`takehealth-app/mobile`).

## What was found

| The brief says | What exists | What we do |
| --- | --- | --- |
| NestJS API | Express 4 + Prisma 5 + Better Auth, in `backend/` | Extend it. A second backend would split the data. |
| Swagger documentation | None | Generated from the route definitions, at `/api/docs` and `/api-json` |
| An approved payment provider | None. Clients pay by bank transfer and upload a receipt | The same bank transfer: the client sends a receipt and an administrator confirms the money. A Paystack adapter takes over if its key is set |
| Prisma migrations | None. Production runs `prisma db push` at start | Additive changes only; SQL for review in `backend/prisma/sql/` |

## Reused

- **Accounts and sessions**: Better Auth, `requireAuth`, `requireAdmin`. No second login.
- **`Appointment`**: facility bookings are appointments, so they appear in the admin list, client portal and app.
- **`HealthServiceProvider`**: every approved facility gets one. It is the provider on its appointments.
- **`Patient`**, **`ActivityLog`** (client notifications on web and mobile), files stored in Postgres (as receipts are).
- **Website**: `Layout`, `AdminLayout`, shadcn components, `apiRequest`. **App**: `Screen`, `Card`, `Field`, `Sheet`, session token.

## New tables

`FacilityCategory`, `OnboardingRequirement`, `Facility`, `FacilityStaff`, `FacilityService`, `PartnerOrganisation`,
`OnboardingDocument`, `AuditLog`, `PlatformSetting`, `Plan`, `PlanPrice`, `Discount`, `Subscription`, `CommissionRule`,
`Transaction`, `PaymentEvent`, `Refund`, `LedgerEntry`, `Settlement`, `InsurancePlan`, `NetworkMembership`,
`ClientInsurance`, `EligibilityCheck`, `InsuranceClaim`, `Product`, `ProductOrder`, `ProductOrderItem`, `PaymentProof`.

New optional columns on `Appointment`. Nothing is dropped, renamed or made required.

## Rules the server enforces

- Public endpoints return only approved facilities whose verified licences are in date.
- A facility, its documents and its bookings are visible only to its own staff and to admins. Every document view is logged.
- Money is in kobo. Prices, commission and grace periods live in the database and start empty.
- A bank transfer counts only after an administrator records the amount and bank reference. A receipt alone never does.
- A card payment counts only after the server confirms reference, amount and currency with the gateway.
- What a provider is owed is the sum of ledger entries, never a stored balance.

## API groups

| Path | Who |
| --- | --- |
| `/api/directory` | Anyone: facilities, free times, plans, insurers, products |
| `/api/partner` | Facility, insurer and merchant staff |
| `/api/client` | Signed-in clients: bookings, payments, subscription, insurance, orders |
| `/api/admin` | TakeHealth staff. Money settings need the `ADMIN` role |
| `/api/webhooks/paystack` | The gateway, by signature |
