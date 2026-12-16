import { prisma } from "../db.js";

/**
 * Starting lists, added once to an empty database. Admins can change all of it afterwards.
 * Plans start without prices, so none can be bought until an administrator sets one.
 */

const CATEGORIES: [code: string, name: string, group: "HEALTHCARE" | "WELLNESS", types: string[]][] = [
  ["HOSPITAL", "Hospital", "HEALTHCARE", ["General hospital", "Specialist hospital", "Teaching hospital"]],
  ["CLINIC", "Clinic", "HEALTHCARE", ["Primary care clinic", "Specialist clinic", "Eye clinic"]],
  ["MATERNITY", "Maternity home", "HEALTHCARE", ["Maternity home", "Birthing centre"]],
  ["DENTAL", "Dental clinic", "HEALTHCARE", ["General dentistry", "Specialist dentistry"]],
  ["DIAGNOSTIC", "Diagnostic centre", "HEALTHCARE", ["Medical laboratory", "Imaging centre", "Laboratory and imaging"]],
  ["PHARMACY", "Pharmacy", "HEALTHCARE", ["Community pharmacy", "Hospital pharmacy"]],
  ["REHAB", "Rehabilitation and physiotherapy", "HEALTHCARE", ["Physiotherapy clinic", "Rehabilitation centre"]],
  ["MENTAL_HEALTH", "Mental health and counselling", "HEALTHCARE", ["Counselling practice", "Psychiatric clinic"]],
  ["GYM", "Gym and fitness", "WELLNESS", ["Gym", "Fitness studio", "Sports centre"]],
  ["SPA", "Spa and massage", "WELLNESS", ["Spa", "Massage studio"]],
  ["SKINCARE", "Skin care", "WELLNESS", ["Skin care studio", "Aesthetics clinic"]],
  ["NUTRITION", "Nutrition", "WELLNESS", ["Dietitian practice", "Nutrition consultancy"]],
];

interface Requirement {
  subject?: string;
  kind: "DOCUMENT" | "LICENCE" | "FIELD";
  key: string;
  label: string;
  help?: string;
  categoryCode?: string;
  state?: string;
  required?: boolean;
}

const clinical = CATEGORIES.filter(([, , group]) => group === "HEALTHCARE").map(([code]) => code);
const inspected = clinical.filter((c) => c !== "PHARMACY");

const REQUIREMENTS: Requirement[] = [
  { kind: "DOCUMENT", key: "cac_certificate", label: "CAC registration certificate" },
  { kind: "DOCUMENT", key: "contact_id", label: "Identity document of the contact person" },
  ...inspected.flatMap((categoryCode): Requirement[] => [
    {
      kind: "LICENCE",
      key: "operating_licence",
      label: "State operating licence",
      help: "The current licence from the health authority in your state.",
      categoryCode,
    },
    {
      kind: "LICENCE",
      key: "operating_licence",
      label: "HEFAMAA registration",
      help: "Your current registration with Lagos State's facility monitoring agency.",
      categoryCode,
      state: "Lagos",
    },
    { kind: "FIELD", key: "lead_practitioner", label: "Name of the practitioner in charge", categoryCode },
    {
      kind: "LICENCE",
      key: "practitioner_licence",
      label: "Practising licence of the practitioner in charge",
      categoryCode,
    },
  ]),
  { kind: "LICENCE", key: "pcn_licence", label: "Pharmacists Council premises licence", categoryCode: "PHARMACY" },
  { kind: "FIELD", key: "lead_practitioner", label: "Name of the superintendent pharmacist", categoryCode: "PHARMACY" },
  { kind: "LICENCE", key: "practitioner_licence", label: "Superintendent pharmacist's annual licence", categoryCode: "PHARMACY" },
  {
    kind: "LICENCE",
    key: "laboratory_licence",
    label: "Medical Laboratory Science Council accreditation",
    help: "Needed if you run laboratory tests.",
    categoryCode: "DIAGNOSTIC",
    required: false,
  },
  {
    kind: "LICENCE",
    key: "radiation_licence",
    label: "Nuclear Regulatory Authority licence",
    help: "Needed if you use X-ray, CT or other radiation.",
    categoryCode: "DIAGNOSTIC",
    required: false,
  },
  { kind: "DOCUMENT", key: "insurance_accreditation", label: "Insurance or HMO accreditation letter", required: false },
  ...["INSURER", "HMO", "MERCHANT"].map(
    (subject): Requirement => ({ subject, kind: "DOCUMENT", key: "cac_certificate", label: "CAC registration certificate" }),
  ),
  { subject: "INSURER", kind: "LICENCE", key: "insurer_licence", label: "NAICOM operating licence" },
  { subject: "HMO", kind: "LICENCE", key: "insurer_licence", label: "NHIA accreditation certificate" },
  {
    subject: "MERCHANT",
    kind: "LICENCE",
    key: "product_registration",
    label: "NAFDAC registration for regulated products",
    help: "Needed if you sell regulated medical products.",
    required: false,
  },
];

const PLANS = [
  ["BASIC", "Basic"],
  ["PREMIUM", "Premium"],
  ["ELITE", "Elite"],
  ["ENTERPRISE", "Enterprise"],
] as const;

export async function ensureReferenceData(): Promise<void> {
  if (!(await prisma.facilityCategory.count())) {
    await prisma.facilityCategory.createMany({
      data: CATEGORIES.map(([code, name, group, types], sortOrder) => ({ code, name, group, types, sortOrder })),
      skipDuplicates: true,
    });
  }
  if (!(await prisma.onboardingRequirement.count())) {
    await prisma.onboardingRequirement.createMany({
      data: REQUIREMENTS.map((r, sortOrder) => ({ ...r, sortOrder })),
    });
  }
  await prisma.plan.createMany({
    data: ["CLIENT", "FACILITY"].flatMap((audience) =>
      PLANS.map(([code, name], i) => ({ audience, code, name, rank: i + 1 })),
    ),
    skipDuplicates: true,
  });
}
