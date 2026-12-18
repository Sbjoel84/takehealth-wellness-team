export interface Visit { checkInAt: string | null; checkOutAt: string | null; minutes: number; inside: boolean }
export interface Board {
  day: string; holiday: string | null;
  staff: (Visit & { userId: string; name: string; role: string; shiftStart: string; lateMinutes: number | null; status: string })[];
  members: (Visit & { patientId: string; name: string; phone: string | null; memberNumber: string | null; expiresAt: string | null; status: string })[];
}
export interface MonthVisits { month: string; joinedOn: string | null; visits: { day: string; checkInAt: string; checkOutAt: string | null }[]; holidays: { day: string; name: string }[] }
export interface Traffic { days: number; heatmap: number[][]; today: { checkIns: number[]; checkOuts: number[] } }
export interface Achievement { code: string; title: string; description: string; earned: boolean }
export interface Progress { streakDays: number; daysVisited: number; daysThisMonth: number; achievements: Achievement[] }
export interface MemberProfile { trainer: string | null;
  id: string; firstName: string; lastName: string; email: string | null; phone: string | null; gender: string; dateOfBirth: string | null; address: string | null;
  bloodType: string | null; emergencyContactName: string | null; emergencyContactPhone: string | null; memberNumber: string | null; createdAt: string;
  fitness: { heightCm: number | null; targetWeightKg: number | null; goal: string | null; allergies: string | null; afitProfileId: string | null } | null;
  membership: { status: string; expiresAt: string | null; remainingDays: number };
  progress: Progress;
}
export interface Wellness { id: string; day: string; weightKg: number | null; muscleMassKg: number | null; bodyFatPercent: number | null; restingHr: number | null; steps: number | null; calories: number | null; notes: string | null }
export interface Session { id: string; patientId: string; day: string; startTime: string; durationMin: number; title: string; focus: string | null; notes: string | null; completed: boolean; member: string; trainer: string }
export interface Announcement { id: string; title: string; message: string; priority: string; audience: string; by: string; at: string }
export interface DeptReport {
  id: string; department: string; type: string; periodLabel: string; highlights: string; challenges: string | null; summary: string | null; status: string;
  submitter: string | null; reviewer: string | null; feedback: string | null; fileName: string | null; createdAt: string; mine: boolean;
}

export const today = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10); // Lagos

/** Spreadsheet programs run cells that start with = + - @ as formulas, so those are quoted. */
export function downloadCsv(name: string, rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
