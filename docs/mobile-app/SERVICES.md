# TakeHealth services for the mobile app

The app should load services from `GET /api/services`, so price changes reach users without an app update. This guide and [services.json](services.json) are a copy taken on 12 December 2026. Prices are in Naira (NGN) and come from the website's Services page.

## All services and plans

| Service | `id` | Plan (`planId`) | Price | Billing |
|---|---|---|---|---|
| Gym Services | `gym` | BASIC PACKAGE - Move Better (`basic`) | ₦20,000 | Month |
|  |  | PREMIUM PACKAGE - Feel Stronger (`premium`) | ₦30,000 | Month |
|  |  | ELITE PACKAGE - Live Fully (`elite`) | ₦40,000 | Month |
| Spa and Wellness | `spa` | BASIC MEMBERSHIP (`basic`) | ₦80,000 | Month |
|  |  | PREMIUM MEMBERSHIP (`premium`) | ₦150,000 | Month |
|  |  | ELITE MEMBERSHIP (`elite`) | ₦250,000 | Month |
| Skin Care Services | `skincare` | BASIC GLOW MEMBERSHIP (`basic`) | ₦30,000 | Month |
|  |  | PREMIUM RADIANCE MEMBERSHIP (`premium`) | ₦75,000 | Month |
|  |  | ELITE LUMINANCE MEMBERSHIP (`elite`) | ₦150,000 | Month |
| Dental Care Services | `dental` | BASIC DENTAL PLAN (`basic`) | ₦120,000 | Year |
|  |  | PREMIUM DENTAL PLAN (`premium`) | ₦250,000 | Year |
|  |  | ELITE DENTAL PLAN (`elite`) | ₦600,000 | Year |
| Elite Sport Care | `elite` | ELITE BASIC (`basic`) | ₦55,000 | Month |
|  |  | ELITE PREMIUM (`premium`) | ₦110,000 | Month |
|  |  | ELITE ELITE (`elite`) | ₦195,000 | Month |
| Rehabilitative Care | `rehab` | BASIC REHAB (`basic`) | ₦380,000 | 1 Month |
|  |  | PREMIUM REHAB (`premium`) | ₦420,000 | 2 Months |
|  |  | ELITE REHAB (`elite`) | ₦540,000 | 3 Months |
| Nutritional Care Services | `nutrition` | FIT START BUNDLE (`basic`) | From ₦50,000 | Per bundle |
|  |  | HEALTH BOOST BUNDLE (`premium`) | From ₦120,000 | Per bundle |
|  |  | NEW YOU BUNDLE (`elite`) | From ₦150,000 | Per bundle |
| Counselling Services | `counselling` | BASIC (`basic`) | ₦75,000 | Month |
|  |  | PREMIUM (`premium`) | ₦150,000 | Month |
|  |  | ELITE (`elite`) | ₦295,000 | Month |
| Health360+ Program | `health360` | HEALTH360+ BASIC (`basic`) | ₦260,000 | Month |
|  |  | HEALTH360+ PREMIUM (`premium`) | ₦470,000 | Month |
|  |  | HEALTH360+ ELITE (`elite`) | ₦795,000 | Month |
| Corporate / Enterprise Plan | `corporate` | CORPORATE STARTER (20 STAFF) (`starter`) | ₦500,000 | Month |
|  |  | CORPORATE GROWTH (50 STAFF) (`growth`) | ₦1,200,000 | Month |
|  |  | ENTERPRISE (100+ STAFF) (`enterprise`) | ₦2,000,000 | Month |

## Connecting the app

Base URL: `https://takehealth-wellness-team-backend.onrender.com`

| Purpose | Request | Notes |
|---|---|---|
| List services | `GET /api/services` | No sign-in needed. Returns `services`, `payment` (bank details) and `contact`. |
| Create an account | `POST /api/app/register` | Body: `fullName`, `email`, `phone`, `password` (8 to 128 characters), `consent: true`. Returns `token` and `user`. |
| Sign in | `POST /api/auth/sign-in/email` | Body: `email`, `password`. Returns `token` and `user`. |
| Send data | `POST /api/app/sync` | Needs the token. Body: `{ "items": [...] }`, up to 100 items. Each has `kind`, `ref`, `capturedAt` and `data`. |
| Buy a plan | `POST /api/app/plan-orders` | Needs the token. See "Buying a plan" below. |
| Load the user's data | `GET /api/app/state` | Needs the token. Returns registration status, sent items, visit status and activity. Also `visits` (arranged by the team on the website), `record` (details given to the website) and `unreadMessages`. |
| Messages with the team | `GET` and `POST /api/me/messages` | Needs the token. Send `{ "content" }`. Reading marks the team's messages as read. |
| Documents | `GET` and `POST /api/me/documents` | Needs the token. Send `title`, `type`, `fileName`, `mimeType` and `data` (base64). Open one at `/api/me/documents/{id}/file`. |
| Facilities, bookings and payments | `/api/directory` and `/api/client` | Every endpoint is described at `/api/docs` on the API. |

Send the token as `Authorization: Bearer <token>`. Also send `Origin: takehealth://` on every request, because sign-in can be refused without it. The exact shape of each item is in `backend/src/lib/submissions.ts` on the `main` branch.

### Choosing a service in the app

- **Interest in a service:** send a `PROFILE` item with the service titles in `data.profile.preferences.services`. The item must contain the whole profile, not only this field.
- **Booking a treatment:** send an `APPOINTMENT_REQUEST` item and put the treatment name in `data.reason`. An admin confirms or declines it, and the result appears in `GET /api/app/state`.

### Buying a plan

1. **Create the order:** `POST /api/app/plan-orders` with `{ "serviceId": "gym", "planId": "premium" }`. Nutrition plans also need `"option": "Regular"`, `"Premium"` or `"Classic"`. The response has the `order` and the bank details in `payment`. The backend sets the price.
2. **Show the bank details** and `order.amount`, and ask the user to make a transfer.
3. **Upload the receipt:** `POST /api/app/plan-orders/{id}/receipt` with `{ "fileName", "mimeType", "data" }`, where `data` is the file in base64. JPG, PNG, WEBP or PDF, up to 5 MB.
4. **Show progress:** `GET /api/app/plan-orders` lists the user's orders, newest first.

| Order `status` | What to show |
|---|---|
| `AWAITING_PAYMENT` | Bank details and the upload button |
| `PAYMENT_SUBMITTED` | "We're checking your payment" |
| `ACTIVE` | The plan is active |
| `DECLINED` | `clientMessage`, which says why, and the upload button again |
| `CANCELLED` | Cancelled by the user |

To cancel an order that is awaiting payment or declined, use `POST /api/app/plan-orders/{id}/cancel`. Errors return a `message` you can show to the user.

Admins check payments on the website under **Plan orders**. They must approve the person's registration before they can activate a plan.

### Changing a price

Edit `backend/src/data/services.json` and push to `main`. The website keeps its own copy of the prices in `src/pages/Services.tsx` and `src/pages/Register.tsx`, so change those too.

### Service fields

- `priceText` is for display. `priceMin` and `priceMax` are numbers for sorting and calculations, and are `null` when there is no fixed price.
- `isFrom: true` means "starting from".
- `billing` is the period the price covers. Rehab plans cover 1, 2 or 3 months in total, not per month.
- Nutrition plans have `options` (Regular, Premium, Classic), each with its own price, instead of `features`.
- `unlisted` is only in the copy in this folder, not in the API. It holds content the website does not currently show. See the end of this guide.

### Images

Each service's `image` from the API is a full web address to a photo sized for phones (67 to 150 KB).

## Service details

### Gym Services

*Move Better. Feel Stronger Live Fully.*

At takehealth Global Ltd, our gym is more than a workout space; it is a results-driven wellness environment designed to help you build strength, flexibility, endurance, and confidence at every stage of your fitness journey.

**Highlights:** State-of-the-art equipment, Certified fitness professionals, Personalized programs, Supportive atmosphere

**BASIC PACKAGE - Move Better: ₦20,000 / Month**

Perfect for individuals who prefer self-guided workouts with professional facilities.

- Full gym access (strength, cardio and functional zones)
- Use of all standard gym equipment
- Clean, safe, and supportive workout environment
- Access to member-only fitness tips and updates

**PREMIUM PACKAGE - Feel Stronger: ₦30,000 / Month**

For members who want structure, guidance, and consistent progress.

- Full gym access
- Personal fitness coaching
- Customised workout plan
- Monthly progress check-ins
- Basic fitness assessment

**ELITE PACKAGE - Live Fully: ₦40,000 / Month**

Our most comprehensive gym experience for maximum results and performance.

- Full gym access
- Personal fitness coaching
- Comprehensive fitness testing and body assessment
- Performance tracking and goal reviews
- Priority booking and trainer support
- Integrated wellness referrals

### Spa and Wellness

*Relax. Refresh. Rejuvenate.*

At takehealth Global Ltd, our Spa and Massage Therapy services are designed to rejuvenate your body, calm your mind, and elevate your confidence.

**Highlights:** Professional therapists, Premium products, Tranquil environment, Customised treatments

**BASIC MEMBERSHIP: ₦80,000 / Month**

Ideal for light wellness maintenance.

- 2 Swedish or Aromatherapy Massages (60 mins each)
- 10% discount on additional spa services
- Complimentary wellness consultation (quarterly)

**PREMIUM MEMBERSHIP: ₦150,000 / Month**

Perfect for active individuals and professionals.

- 4 Massage Sessions (Swedish, Deep Tissue, or Sports)
- 1 Body Scrub or Body Wrap
- Priority booking and flexible scheduling
- 15% discount on all spa services
- Complimentary wellness consultation (monthly)

**ELITE MEMBERSHIP: ₦250,000 / Month**

Designed for high-performance lifestyles and total rejuvenation.

- Weekly Massage Therapy (any massage type)
- 2 Spa Treatments (body scrub or wrap)
- 1 Signature Relaxation Package monthly
- VIP treatment room access
- Priority and same-day booking
- 20% discount on all spa services
- Dedicated wellness advisor

**Treatments: Spa & Massage Therapy** (price confirmed on consultation)

Individual treatments you can book on their own or as part of a membership.

- **Swedish Massage:** A gentle, full-body massage focused on relaxation and stress relief. Benefits: Improves circulation, reduces stress, enhances sleep
- **Deep Tissue Massage:** Targets deeper muscle layers to relieve chronic pain and tension. Benefits: Eases muscle stiffness, improves mobility, supports injury prevention
- **Sports Massage:** Designed for active individuals and athletes before or after training. Benefits: Faster recovery, reduced muscle soreness, improved performance
- **Hot Stone Massage:** Uses heated stones to relax muscles and improve energy flow. Benefits: Deep relaxation, stress relief, improved circulation
- **Aromatherapy Massage:** Combines essential oils with massage techniques for emotional and physical balance. Benefits: Reduces anxiety, improves mood, boosts immunity

**Treatments: Spa & Body Care** (price confirmed on consultation)

- **Body Scrub & Polish:** Exfoliating treatment to remove dead skin and restore smoothness. Benefits: Improves skin texture, enhances circulation
- **Body Wrap (Detox / Hydrating):** Nourishing wrap to detoxify or deeply moisturise the skin. Benefits: Skin rejuvenation, relaxation, detox support
- **Signature Relaxation Package:** A combination of massage, body scrub, and aromatherapy. Benefits: Full-body rejuvenation, stress reset

### Skin Care Services

*Healthy Skin. Confident You.*

At takehealth Global Ltd, our Skin Care services are designed to do more than improve appearance; they support overall health, confidence, and well-being.

**Highlights:** Advanced treatments, Expert estheticians, Personalised care, Medical-grade products

**BASIC GLOW MEMBERSHIP: ₦30,000 / Month**

Ideal for maintenance and first-time clients.

- 1 professional facial per month
- Quarterly skin assessment
- Personalised home-care routine guidance
- Member-only treatment discounts

**PREMIUM RADIANCE MEMBERSHIP: ₦75,000 / Month**

For visible transformation and corrective care.

- 2 professional treatments per month (facials or peels)
- Bi-monthly skin analysis
- Dermatology consultation (quarterly)
- Lifestyle and skincare coaching
- Priority booking and exclusive discounts

**ELITE LUMINANCE MEMBERSHIP: ₦150,000 / Month**

Our most comprehensive skin wellness experience.

- Unlimited monthly treatments (within care plan)
- Monthly dermatology consultations
- Advanced corrective and rejuvenation treatments
- Full lifestyle, nutrition, and skin health integration
- VIP priority access and concierge booking

**Treatments: Skin Care Treatments** (price confirmed on consultation)

Recreated as bookable treatments, tailored to your skin type and goals.

- **Professional Facials:** Customised facials designed to cleanse, hydrate, repair, and protect the skin.
  - Express Facials
  - Signature Facials
  - Advanced / Anti-Ageing Facials
  - Acne and congestion
- **Chemical Peels:** Advanced exfoliation treatments to renew skin texture and tone.
  - Mild to medical-grade peels
  - Treatment for hyperpigmentation, acne scars, fine lines, and dull skin
- **Corrective & Advanced Treatments:** Targeted solutions for long-term skin health.
  - Anti-ageing therapies
  - Scar and pigmentation management
  - Skin tightening and rejuvenation protocols
- **Lifestyle & Skin Health Coaching:** Because great skin is built daily.
  - Skincare routines tailored to your lifestyle
  - Nutrition and hydration guidance for skin health
  - Stress management and sleep optimisation tips

### Dental Care Services

*Smile Better with Us. Lasting Confidence.*

At takehealth Global Ltd, we believe oral health is a vital part of whole-body wellness. A healthy mouth supports proper nutrition, boosts confidence, and reduces the risk of systemic health issues.

**Highlights:** Family-friendly care, Modern technology, Comprehensive services, Comfortable environment

**BASIC DENTAL PLAN: ₦120,000 / Year**

Ideal for individuals seeking routine care.

- 1 Dental Consultation
- 1 Scaling and Polishing
- Oral Hygiene Instruction
- 10% Discount on Fillings and X-Rays

**PREMIUM DENTAL PLAN: ₦250,000 / Year**

For individuals and families prioritising consistent care.

- 2 Dental Consultations
- 2 Scaling and Polishing Sessions
- 1 Deep Cleaning (Curettage)
- 1 Dental X-Ray
- 15% Discount on Fillings, Whitening and Dentures

**ELITE DENTAL PLAN: ₦600,000 / Year**

Comprehensive dental wellness and cosmetic support.

- Unlimited Dental Consultations
- 2 Scaling and Polishing
- 1 Deep Cleaning (Curettage)
- Teeth Whitening (1 Session)
- Priority Booking
- 20% Discount on Crowns, Braces and Veneers

### Elite Sport Care

*Peak Performance. No Limits.*

Achieve peak performance with Elite Sport Care, designed for athletes and serious fitness enthusiasts.

**Highlights:** Sports scientists, Elite coaches, Physiotherapy, Recovery specialists

**ELITE BASIC: ₦55,000 / Month**

Foundational performance support for emerging athletes.

- Athlete Intake + Goal Mapping (Month 1)
- Movement and Injury-Risk Screen (Quarterly)
- Performance Testing (1 per Quarter)
- 2 x 1:1 Coaching Sessions per month
- 1 x Physio Treatment per month
- Personalised Training Plan
- 10% discount on add-ons

**ELITE PREMIUM: ₦110,000 / Month**

Comprehensive performance package.

- Movement and Injury-Risk Screen (Bi-monthly)
- Performance Testing (1 per Month)
- 4 x 1:1 Coaching Sessions per month
- 4 x Group Performance Sessions per month
- 2 x Physio Treatment per month
- Detailed Training Plan
- 15% discount on add-ons

**ELITE ELITE: ₦195,000 / Month**

Maximum performance support for serious athletes.

- Movement and Injury-Risk Screen (Monthly)
- Performance Testing (2 per Month)
- 8 x 1:1 Coaching Sessions per month
- 8 x Group Performance Sessions per month
- 4 x Physio Treatment per month
- High-performance periodisation plan
- 20% discount on add-ons

### Rehabilitative Care

*Recover Stronger.*

Recover stronger with our specialised Rehabilitative Care. Our physical therapists and rehab specialists provide personalised programs to help you heal from injuries.

**Highlights:** Customised Therapy Plans, Expert Techniques, Integrated Approach, Supportive Environment

**BASIC REHAB: ₦380,000 / 1 Month**

Essential rehabilitation support.

- Initial assessment and personalised therapy plan
- 2 rehab sessions per week
- Access to group rehab classes

**PREMIUM REHAB: ₦420,000 / 2 Months**

Enhanced recovery with progress tracking.

- All Basic features
- 3 rehab sessions per week
- Progress tracking and weekly review with therapist
- Access to rehabilitation resources and home exercise plan

**ELITE REHAB: ₦540,000 / 3 Months**

Comprehensive daily rehabilitation.

- All Premium features
- Daily therapy sessions (6 per week)
- One-on-one coaching with a senior rehab specialist
- Priority booking and ongoing lifestyle support

### Nutritional Care Services

*Nourish Your Body. Fuel Your Life.*

At takehealth Global Ltd, Nutritional Care is more than food plans; it is a lifestyle strategy.

**Highlights:** Personalized Meal Plans, Weight Management, Sports Nutrition, Therapeutic Nutrition

**FIT START BUNDLE: From ₦50,000**

Ideal for beginners starting their wellness journey.

- Regular: 1 month gym + 1 nutrition session (₦50,000)
- Premium: 2 months gym + 2 nutrition sessions (₦100,000)
- Classic: 3 months gym + 3 nutrition sessions (₦150,000)

**HEALTH BOOST BUNDLE: From ₦120,000**

For consistency, accountability, and steady progress.

- Regular: 1 month gym + weekly nutrition check-ins (₦120,000)
- Premium: 2 months gym + weekly nutrition check-ins (₦150,000)
- Classic: 3 months gym + weekly nutrition check-ins (₦180,000)

**NEW YOU BUNDLE: From ₦150,000**

Total lifestyle reset with personalised nutrition support.

- Regular: 1 month gym + personalised meal plan + weekly check-ins (₦150,000)
- Premium: 2 months gym + personalised meal plan + weekly check-ins (₦180,000)
- Classic: 3 months gym + personalised meal plan + weekly check-ins (₦200,000)

### Counselling Services

*Your Mental Health Matters.*

Your mental health matters. Our Counselling services provide a confidential, caring space to work through stress, anxiety, relationship challenges, grief, burnout, and life transitions.

**Highlights:** Individual Therapy, Group Sessions, Wellness Coaching, Online Sessions

**BASIC: ₦75,000 / Month**

Best for maintenance and mild to moderate stress support.

- 1x Intake/Review session (Month 1 only)
- 2x 1:1 therapy sessions (50 mins)
- 1x group session (any available group)
- 1x mindfulness mini-session (20-30 mins)
- 10% discount on extra sessions

**PREMIUM: ₦150,000 / Month**

Best for active goals, anxiety/stress management, and consistent coaching.

- 1x intake/review (Month 1) + monthly progress review
- 4x 1:1 therapy sessions
- 2x group sessions
- 2x mindfulness/coaching sessions
- Between-session support (business hours) via check-in messages
- 15% discount on add-ons

**ELITE: ₦295,000 / Month**

Best for high-pressure professionals, athletes, founders, or complex life transitions.

- 1x intake + monthly structured care plan
- 8x 1:1 therapy sessions
- 4x group sessions
- 4x mindfulness/coaching sessions
- Priority booking + faster rescheduling options
- 20% discount on add-ons
- Quarterly wellbeing review report

### Health360+ Program

*Where Fitness Meets Function and Feelings*

Health360+ is your all-in-one, adaptive wellness plan, built around monthly body assessments and progress reviews.

**Highlights:** Monthly Assessments, Customised Plans, Mental Health Check-ins, Nutrition Guidance

**HEALTH360+ BASIC: ₦260,000 / Month**

Best for busy professionals, wellness starters, weight loss + stress control.

- Gym (Premium): coaching + progress check-ins
- Nutrition (Health Boost style): weekly nutrition check-ins
- Mental wellness (Counselling Basic): 2x 1:1 therapy
- Recovery (Spa Basic): 2x massages
- Monthly Health360+ review
- Community access

**HEALTH360+ PREMIUM: ₦470,000 / Month**

Best for transformation goals, high-pressure lifestyles, consistent results.

- Gym (Elite): comprehensive fitness testing + tracking
- Nutrition (New You style): personalised meal plan + weekly check-ins
- Mental wellness (Counselling Premium): 4x 1:1 therapy
- Recovery (Spa Premium): 4x massage sessions + 1x body scrub
- Skin (Basic Glow): 1 professional facial/month
- Community access

**HEALTH360+ ELITE: ₦795,000 / Month**

Best for executives, athletes, post-op clients wanting full integration.

- Gym (Elite): testing + performance tracking + goal reviews
- Nutrition (New You + clinical flexibility): meal plan + therapeutic diets
- Mental wellness (Counselling Elite): 8x 1:1 therapy
- Recovery (Spa Elite): weekly massage + 2 spa treatments
- Skin (Elite Luminance): advanced corrective care
- Community access

### Corporate / Enterprise Plan

*Comprehensive Wellness Solutions for Your Organization*

Takehealth Corporate/Enterprise Plan provides tailored wellness programs for organizations. We help businesses invest in their most valuable asset - their people. Our corporate solutions include fitness facilities, health screenings, nutrition workshops, mental wellness programs, and dedicated support staff.

**Highlights:** Dedicated Account Manager, Customized Wellness Programs, Regular Health Assessments, Staff Training Sessions, On-site Facilities, 24/7 Support

**CORPORATE STARTER (20 STAFF): ₦500,000 / Month**

Perfect for small teams starting their wellness journey. Ideal for organizations with 20 employees.

- Wellness program for 20 staff members
- Weekly fitness sessions (group)
- Monthly health screenings
- Nutrition workshops (quarterly)
- Mental wellness awareness
- Dedicated account manager
- Monthly progress reports

**CORPORATE GROWTH (50 STAFF): ₦1,200,000 / Month**

Expanded wellness solution for growing companies. Perfect for organizations with up to 50 employees.

- Wellness program for 50 staff members
- On-site gym access
- Monthly individual health assessments
- Monthly nutrition workshops
- Mental wellness program (group sessions)
- Stress management workshops
- Bi-weekly progress reviews
- Priority booking for services

**ENTERPRISE (100+ STAFF): ₦2,000,000 / Month**

Full enterprise wellness solution for large organizations. Comprehensive coverage for 100+ employees.

- Wellness program for 100+ staff members
- Dedicated on-site fitness facilities
- Full-time wellness coordinator
- Comprehensive health assessments (monthly)
- Personalized nutrition plans
- Full mental wellness program
- 24/7 priority support
- Customized corporate wellness events
- Quarterly executive health summaries
- Family add-on packages available

## Content the website does not currently show

These session fees and offers are in the website code, but its Services page does not show them. Confirm each price before using it in the app.

### Gym Services

**Core Services**

- Monthly Gym Access Fee: ₦20,000 per month
- Fitness Coaching Fee: ₦10,000 per month
- Fitness Test Sessions: Varies by package

**Optional Add-Ons**

Members can enhance any package with:

- Massage therapy & recovery sessions
- Nutrition counselling and meal planning
- Rehabilitative care programs
- Elite sport performance training

**Your Fitness, Fully Supported**

Our gym services integrate seamlessly with nutrition counselling, rehabilitative care, massage therapy and recovery services, and elite sport care programs. This ensures your fitness routine supports your total health, not just appearance.

### Spa and Wellness

**Massage Therapy Services**

- Swedish Massage (60 minutes): ₦25,000
- Deep Tissue Massage (60 minutes): ₦30,000
- Sports Massage (60 minutes): ₦35,000
- Hot Stone Massage (75 minutes): ₦40,000
- Aromatherapy Massage (60 minutes): ₦30,000

**Spa & Body Care Services**

- Body Scrub & Polish (45 minutes): ₦20,000
- Body Wrap (Detox / Hydrating) (60 minutes): ₦30,000
- Signature Relaxation Package (2 hours): ₦55,000

### Skin Care Services

**Professional Facials**

- Express Facial (30 mins): ₦20,000
- Signature Facial (60 mins): ₦35,000
- Advanced / Anti-Ageing Facial (75 mins): ₦50,000

**Chemical Peels**

- Light Peel: ₦40,000
- Medium Peel: ₦65,000
- Advanced / Medical-Grade Peel: ₦90,000

**Dermatology Consultations**

- Initial Consultation: ₦30,000
- Follow-up Consultation: ₦20,000

**Corrective & Advanced Treatments**

- Corrective Treatment Session: ₦60,000 – ₦120,000

**Lifestyle & Skin Health Coaching**

- One-on-One Skin Health Coaching Session: ₦25,000

**6-Month Packages**

Save more with our 6-month membership options:

- Basic Glow: ₦160,000 for 6 months
- Premium Radiance: ₦400,000 for 6 months
- Elite Luminance: ₦800,000 for 6 months

### Dental Care Services

**Preventive & General Dentistry**

- Consultation & Oral Examination: ₦15,000
- Scaling & Polishing (Routine Cleaning): ₦40,000
- Curettage (Deep Cleaning / Periodontal Care): ₦60,000 – ₦80,000
- Oral Hygiene Instructions & Preventive Education: Included with consultation
- Dental X-Ray (Per view): ₦20,000

**Restorative Dentistry**

- Permanent Filling: ₦35,000
- Temporary Filling: ₦25,000
- Crown & Bridge: ₦100,000 – ₦180,000
- Dentures (Removable Teeth): ₦50,000

**Cosmetic Dentistry**

- Teeth Whitening (Professional): ₦150,000 – ₦200,000
- Veneers (Per Case): ₦8,000,000 – ₦12,000,000
- Smile Design Consultation: ₦30,000

**Orthodontics (Braces)**

- Fashion Braces: ₦1,200,000
- Corrective/Functional Braces: ₦1,500,000 – ₦1,800,000

**Tooth Extraction**

- Simple Tooth Extraction: ₦30,000 – ₦40,000
- Surgical Tooth Extraction: ₦60,000 – ₦120,000

**Gum Disease Management**

- Gum Disease Assessment & Treatment Plan: ₦25,000
- Non-Surgical Periodontal Therapy: ₦50,000 – ₦80,000
- Maintenance & Follow-up Visits (per session): ₦20,000

**Tooth Sensitivity Treatment**

- Sensitivity Assessment & Diagnosis: ₦15,000
- Desensitising Treatment (per session): ₦25,000 – ₦40,000
- Protective Sealant Application: ₦30,000

**Bad Breath (Halitosis) Management**

- Halitosis Assessment & Oral Health Screening: ₦20,000
- Professional Cleaning & Treatment Protocol: ₦40,000 – ₦60,000
- Lifestyle & Oral Hygiene Coaching: Included

**Dental Referrals & Specialist Coordination**

- Referral Consultation & Documentation: ₦20,000
- Specialist Appointment Coordination & Follow-up: ₦30,000

**Pricing Notes**

- All fees are subject to clinical assessment
- Payment plans available for advanced procedures
- Members enjoy discounted rates under Dental Care Membership Packages

### Elite Sport Care

**Assessments & Testing**

- Athlete Intake + Goal Mapping (45–60 mins): ₦20,000
- Movement & Injury-Risk Screen: ₦30,000
- Body Composition Scan: ₦15,000
- Speed Test (timing + report): ₦25,000
- Agility / Change-of-Direction Test: ₦25,000
- Strength & Power Profile (jump tests/field profile): ₦35,000
- Endurance Field Test + HR Zones: ₦25,000
- Full Performance Baseline Pack: ₦95,000

**Training & Coaching**

- 1:1 Elite Coaching (60 mins): ₦25,000
- 1:1 Elite Coaching (90 mins): ₦35,000
- Small Group Performance Training: ₦12,000/session
- Monthly Remote Coaching: ₦60,000
- Competition Prep Session: ₦30,000

**Sports Medicine & Physiotherapy**

- Physio Assessment (45–60 mins): ₦25,000
- Physio Treatment Session: ₦30,000
- Return-to-Play Testing Session: ₦40,000
- Sports Doctor Consult (Online): ₦35,000
- Sports Doctor Consult (On-site): ₦50,000

**Recovery**

- Sports Massage (45 mins): ₦20,000
- Sports Massage (60 mins): ₦25,000
- Assisted Stretch / Mobility (30 mins): ₦15,000
- Recovery Boots / Compression (20–30 mins): ₦10,000
- Recovery Combo (boots + stretch) (45 mins): ₦20,000

**Multi-month Savings**

- Quarterly: 5% off
- Bi-annual: 8% off
- Annual: 12% off

**Team / Club Packages**

Great for football academies, basketball teams, track clubs, and corporate teams.

- Team Baseline Day (up to 15 athletes): ₦450,000
- Monthly Team Performance Support (10–20 athletes): from ₦900,000/month

**Client Journey**

1. Baseline Assessment → 2. Personalized Plan → 3. Training + Recovery + Physio → 4. Monthly Testing & Review → 5. Competition Readiness

### Rehabilitative Care

### Nutritional Care Services

**Sports Fit Bundle**

Designed for athletes and high-performance individuals. Includes gym access, sports nutrition counselling, and fitness and performance tracking.

**Manage & Thrive Bundle**

Support for clients managing chronic health conditions. Includes gym access and therapeutic diet plans for medical conditions. From ₦50,000.

**Group & Family Deals**

Wellness is better together. Special discounts for friends, families, and group sign-ups. Ideal for accountability and shared lifestyle change.

### Counselling Services

**Intake & Planning**

- Initial Psychological Intake (60 mins): ₦30,000
- Follow-up Therapy Session (50 mins): ₦30,000
- Extended Therapy Session (80 mins): ₦40,000

**Specialised 1:1 Therapy Tracks (50 mins each)**

- Stress & Anxiety Management (CBT skills): ₦30,000
- Depression Support & Motivation Coaching: ₦30,000
- Trauma-Informed Counselling: ₦35,000
- Grief & Loss Counselling: ₦30,000
- Life Transitions (career, relocation, motherhood/fatherhood): ₦30,000
- Faith-Based Counselling (optional prayer/scripture integration): ₦30,000

**Relationship & Family**

- Couples/Marriage Counselling (60 mins): ₦50,000
- Family Therapy (75 mins): ₦50,000
- Pre-marital Counselling Programme: ₦150,000

**Group Therapy & Support Circles (per person)**

- Stress Reset Group (weekly): ₦15,000/session
- Grief Support Circle: ₦15,000/session
- Mindfulness & Emotional Regulation Group: ₦15,000/session

**Wellness Coaching & Mindfulness**

- Wellness Coaching (50 mins): ₦30,000
- Mindfulness Coaching (30 mins): ₦15,000
- Breathing & Grounding Skills Session (20 mins): ₦10,000

**Mental Health Check-ups & Screening**

- Stress/Burnout Screening + Brief Report: ₦25,000
- Sleep & Fatigue Review + Plan: ₦125,000
- Goal & Values Mapping (clarity session): ₦25,000

**Session Bundles (Save More)**

- 4 Therapy Sessions (50 mins): ₦92,000
- 8 Therapy Sessions: ₦176,000
- 12 Therapy Sessions: ₦252,000
- Couples Bundle (4 sessions): ₦148,000

**Member Add-Ons (Top-ups)**

- Extra 1:1 Therapy (50 mins): ₦23,000 / ₦21,000 / ₦19,000 (Basic/Premium/Elite)
- Extra Couples Session (60 mins): ₦38,000 / ₦35,000 / ₦32,000
- Extra Group Session: ₦9,000 / ₦8,500 / ₦8,000

**Online Counselling & Logistics**

- Virtual sessions available via Zoom/WhatsApp/takehealth Wellness App
- Clients book time slots online
- Payment via transfer/bank payment
- Session summaries/resources shared via email/WhatsApp

**Important Note (Safety)**

Counselling supports wellbeing but is not an emergency service. If you or someone is in immediate danger, seek urgent help immediately (go to the nearest emergency facility or call your local emergency services).

### Health360+ Program

**Optional Track Add-ons**

- Athlete / Performance Track (Elite Sport Care): Basic ₦55,000 | Premium ₦110,000 | Elite ₦195,000 per month
- Post-op / Rehab Track (Rehabilitative Care): Basic ₦380,000 (1 month) | Premium ₦420,000 (2 months) | Elite ₦540,000 (3 months)
- Dental Care Add-on (Annual): Basic ₦120,000/year | Premium ₦250,000/year | Elite ₦600,000/year

**Multi-month Savings**

- Basic (₦260k/month): Quarterly ₦741,000 | 6 months ₦1,435,200 | Annual ₦2,745,600
- Premium (₦470k/month): Quarterly ₦1,339,500 | 6 months ₦2,594,400 | Annual ₦4,963,200
- Elite (₦795k/month): Quarterly ₦2,265,750 | 6 months ₦4,388,400 | Annual ₦8,395,200

**Pricing Disclaimer**

All prices listed are indicative and subject to professional assessment. Final plans and fees may vary based on individual condition, treatment goals, and clinical recommendations. Prices are subject to changes without prior notice. A consultation is required before the commencement of advanced or corrective therapy.

## Contact details

- Phone and WhatsApp: +2349135893755
- Email: info@takehealthglobal.com
- Address: B02 - B09 Premium Plaza, Plot 759 Akpabuyo Street, Off Dutse Bwari Expressway, Kubwa, FCT Nigeria 901101
- Hours: Monday to Friday 8:00 AM to 8:00 PM, Saturday 9:00 AM to 5:00 PM, closed Sunday
