/** The 12 sections of the TakeHealth Fitness Test. The server checks every value again. */
export type Field =
  | { key: string; label: string; type: "text" | "long"; hint?: string }
  | { key: string; label: string; type: "number"; unit?: string; step?: string }
  | { key: string; label: string; type: "date" }
  | { key: string; label: string; type: "select"; options: [string, string][] }
  | { key: string; label: string; type: "bool" };

export interface SectionSpec {
  name: string;
  title: string;
  hint?: string;
  fields: Field[];
}

const score = (key: string, label: string): Field => ({ key, label: `${label} (0–3)`, type: "number", step: "1" });

export const SECTION_SPECS: SectionSpec[] = [
  { name: "session", title: "1. Client and session details", fields: [
    { key: "sessionDate", label: "Session date", type: "date" },
    { key: "sessionType", label: "Type", type: "select", options: [["INITIAL", "Initial"], ["REVIEW", "Review"], ["PROGRESS", "Progress check"]] },
    { key: "nin", label: "National Identification Number (NIN, 11 digits)", type: "text" },
    { key: "maritalStatus", label: "Marital status", type: "select", options: [["SINGLE", "Single"], ["MARRIED", "Married"], ["DIVORCED", "Divorced"], ["WIDOWED", "Widowed"], ["OTHER", "Other"]] },
    { key: "notes", label: "Notes", type: "long" },
  ] },
  { name: "parq", title: "2. PAR-Q medical readiness", hint: "A screening aid. It does not clear anyone to exercise.", fields: [] },
  { name: "goals", title: "3. Goals and training background", fields: [
    { key: "primaryGoal", label: "Main goal", type: "text" },
    { key: "secondaryGoals", label: "Other goals", type: "text" },
    { key: "background", label: "Training background", type: "long" },
    { key: "injuries", label: "Injuries and limits", type: "long" },
    { key: "daysPerWeek", label: "Days a week they can train", type: "number", step: "1" },
  ] },
  { name: "vitals", title: "4. Vitals and measurements", fields: [
    { key: "heightCm", label: "Height", type: "number", unit: "cm" }, { key: "weightKg", label: "Weight", type: "number", unit: "kg" },
    { key: "restingHr", label: "Resting heart rate", type: "number", unit: "bpm" },
    { key: "bpSystolic", label: "Blood pressure (top)", type: "number", unit: "mmHg" }, { key: "bpDiastolic", label: "Blood pressure (bottom)", type: "number", unit: "mmHg" },
    { key: "waistCm", label: "Waist", type: "number", unit: "cm" }, { key: "hipCm", label: "Hip", type: "number", unit: "cm" },
    { key: "spo2Percent", label: "Oxygen saturation (SpO₂)", type: "number", unit: "%" }, { key: "temperatureC", label: "Temperature", type: "number", unit: "°C" },
  ] },
  { name: "composition", title: "5. Body composition", hint: "Only enter what was actually measured.", fields: [
    { key: "bodyFatPercent", label: "Body fat", type: "number", unit: "%" }, { key: "muscleMassKg", label: "Muscle mass", type: "number", unit: "kg" },
    { key: "visceralFat", label: "Visceral fat level", type: "number" }, { key: "bodyWaterPercent", label: "Body water", type: "number", unit: "%" },
    { key: "boneMassKg", label: "Bone mass", type: "number", unit: "kg" }, { key: "bmrKcal", label: "Resting energy (BMR)", type: "number", unit: "kcal" },
    { key: "source", label: "Measured with", type: "select", options: [["MANUAL", "Manual measurement"], ["DEVICE", "Body composition device"]] },
  ] },
  { name: "posture", title: "6. Posture and functional movement", fields: [
    { key: "head", label: "Head", type: "text" }, { key: "shoulders", label: "Shoulders", type: "text" }, { key: "spine", label: "Spine", type: "text" },
    { key: "hips", label: "Hips", type: "text" }, { key: "knees", label: "Knees", type: "text" }, { key: "feet", label: "Feet", type: "text" },
    score("overheadSquat", "Overhead squat"), score("hurdleStep", "Hurdle step"), score("lunge", "In-line lunge"), score("shoulderMobility", "Shoulder mobility"),
    score("activeLegRaise", "Active leg raise"), score("pushUpStability", "Push-up stability"), score("rotaryStability", "Rotary stability"),
    { key: "notes", label: "Notes", type: "long" },
  ] },
  { name: "flexibility", title: "7. Flexibility and mobility", fields: [
    { key: "sitAndReachCm", label: "Sit and reach", type: "number", unit: "cm" },
    { key: "shoulderMobility", label: "Shoulder mobility", type: "text" }, { key: "hipMobility", label: "Hip mobility", type: "text" },
    { key: "notes", label: "Notes", type: "long" },
  ] },
  { name: "strength", title: "8. Strength and muscular endurance", fields: [
    { key: "pushUps", label: "Push-ups", type: "number", step: "1" }, { key: "plankSeconds", label: "Plank hold", type: "number", unit: "sec", step: "1" },
    { key: "gripKg", label: "Grip strength", type: "number", unit: "kg" }, { key: "squatReps", label: "Squats in a minute", type: "number", step: "1" },
    { key: "notes", label: "Notes", type: "long" },
  ] },
  { name: "cardio", title: "9. Cardiovascular endurance", fields: [
    { key: "test", label: "Test used", type: "select", options: [["STEP_TEST", "3-minute step test"], ["ROCKPORT_WALK", "Rockport walk test"], ["SIX_MIN_WALK", "6-minute walk"], ["TWELVE_MIN_RUN", "Cooper 12-minute run"], ["ONE_POINT_FIVE_MILE", "1.5 mile run"], ["SUBMAX", "Submaximal test"], ["OTHER", "Other"]] },
    { key: "result", label: "Result", type: "number" }, { key: "unit", label: "Unit of result", type: "text" },
    { key: "recoveryHr", label: "Heart rate after 1 minute", type: "number", unit: "bpm" }, { key: "notes", label: "Notes", type: "long" },
  ] },
  { name: "power", title: "10. Power, speed and agility", fields: [
    { key: "verticalJumpCm", label: "Vertical jump", type: "number", unit: "cm" }, { key: "broadJumpCm", label: "Broad jump", type: "number", unit: "cm" },
    { key: "sprintSeconds", label: "Sprint time", type: "number", unit: "sec" }, { key: "agilitySeconds", label: "Agility drill time", type: "number", unit: "sec" },
    { key: "notes", label: "Notes", type: "long" },
  ] },
  { name: "summary", title: "11. Summary and risk notes", fields: [
    { key: "summary", label: "Assessment summary", type: "long" },
    { key: "riskNotes", label: "Risk notes", type: "long", hint: "Needed when the PAR-Q has a yes: record that the client was advised to see a doctor." },
    { key: "recommendations", label: "Recommendations", type: "long" },
    { key: "retestDate", label: "Retest date", type: "date" },
  ] },
  { name: "consent", title: "12. Consent and signatures", hint: "The time of signing is recorded by the server.", fields: [
    { key: "consentGiven", label: "The client understands the tests, agrees to take part and agrees to TakeHealth storing these results", type: "bool" },
    { key: "clientSignature", label: "Client signature (full name)", type: "text" },
    { key: "assessorSignature", label: "Assessor signature (full name)", type: "text" },
  ] },
];
