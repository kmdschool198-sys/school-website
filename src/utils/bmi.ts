/**
 * Thai Department of Health (กรมอนามัย) BMI-for-Age child growth interpretation (ages 4–15)
 * with backward-compatible 1-argument fallback for callers without age/gender.
 *
 * Used by BodyMetricsGrid, BodyMetricsPrint, ClassDashboard, and ExecutiveDashboard so every
 * screen and printed report labels and colors the same student identically.
 */

export type BmiLabel =
  | '-'
  | 'ผอมมาก'
  | 'ค่อนข้างผอม'
  | 'สมส่วน'
  | 'ท้วม'
  | 'เริ่มอ้วน'
  | 'อ้วน';

// [ -2SD, -1.5SD, +1.5SD, +2SD, +3SD ] BMI cut-offs by age (years) based on
// กรมอนามัย กระทรวงสาธารณสุข (Thai Child Growth Reference 2564 / WHO BMI-for-Age).
type AgeCutoffs = readonly [number, number, number, number, number];

const MALE_BMI_BY_AGE: Record<number, AgeCutoffs> = {
  4: [13.1, 13.6, 17.5, 18.2, 19.9],
  5: [13.0, 13.5, 17.5, 18.3, 20.3],
  6: [13.0, 13.6, 17.7, 18.5, 20.7],
  7: [13.1, 13.7, 18.1, 19.0, 21.6],
  8: [13.3, 13.9, 18.7, 19.7, 22.8],
  9: [13.5, 14.2, 19.4, 20.5, 24.0],
  10: [13.7, 14.5, 20.1, 21.4, 25.1],
  11: [14.1, 14.9, 20.9, 22.3, 26.2],
  12: [14.5, 15.3, 21.7, 23.2, 27.3],
  13: [14.9, 15.8, 22.5, 24.1, 28.3],
  14: [15.5, 16.4, 23.3, 24.9, 29.2],
  15: [16.0, 17.0, 24.0, 25.7, 29.9],
};

const FEMALE_BMI_BY_AGE: Record<number, AgeCutoffs> = {
  4: [12.8, 13.3, 17.4, 18.0, 19.7],
  5: [12.7, 13.2, 17.5, 18.2, 20.2],
  6: [12.7, 13.3, 17.8, 18.6, 20.9],
  7: [12.7, 13.4, 18.2, 19.2, 21.9],
  8: [12.9, 13.6, 18.8, 19.9, 23.1],
  9: [13.1, 13.9, 19.6, 20.8, 24.3],
  10: [13.5, 14.3, 20.4, 21.8, 25.5],
  11: [13.9, 14.8, 21.3, 22.8, 26.7],
  12: [14.4, 15.3, 22.2, 23.7, 27.7],
  13: [14.9, 15.9, 23.0, 24.5, 28.5],
  14: [15.4, 16.4, 23.7, 25.2, 29.2],
  15: [15.9, 16.9, 24.2, 25.8, 29.7],
};

function normalizeGender(gender?: string): 'male' | 'female' | null {
  const g = (gender || '').trim().toLowerCase();
  if (!g) return null;
  if (g === 'female' || g === 'f' || g.includes('หญิง') || g.startsWith('ด.ญ')) return 'female';
  if (g === 'male' || g === 'm' || g.includes('ชาย') || g.startsWith('ด.ช')) return 'male';
  return null;
}

function cutoffsForAge(age: number, gender?: string): AgeCutoffs {
  const clamped = Math.max(4, Math.min(15, Math.round(age)));
  const norm = normalizeGender(gender);
  if (norm === 'male') return MALE_BMI_BY_AGE[clamped];
  if (norm === 'female') return FEMALE_BMI_BY_AGE[clamped];
  const m = MALE_BMI_BY_AGE[clamped];
  const f = FEMALE_BMI_BY_AGE[clamped];
  return [
    (m[0] + f[0]) / 2,
    (m[1] + f[1]) / 2,
    (m[2] + f[2]) / 2,
    (m[3] + f[3]) / 2,
    (m[4] + f[4]) / 2,
  ];
}

/**
 * Parse age in years from a Thai/CE birthDate string (`DD/MM/YYYY` or `YYYY-MM-DD`),
 * falling back to an explicit numeric age if provided.
 */
export function resolveStudentAge(
  student?: { age?: number; birthDate?: string },
  fallback?: { age?: number; birthDate?: string },
  refDate: Date = new Date(),
): number | undefined {
  const rawDate = (student?.birthDate || fallback?.birthDate || '').trim();
  if (rawDate) {
    let y = 0;
    let m = 0;
    let d = 0;
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(rawDate);
    const ymd = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(rawDate);
    if (dmy) {
      d = Number(dmy[1]);
      m = Number(dmy[2]);
      y = Number(dmy[3]);
    } else if (ymd) {
      y = Number(ymd[1]);
      m = Number(ymd[2]);
      d = Number(ymd[3]);
    }
    if (y > 2400) y -= 543;
    if (y >= 1995 && y <= refDate.getFullYear() && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      let years = refDate.getFullYear() - y;
      const monthDiff = refDate.getMonth() + 1 - m;
      if (monthDiff < 0 || (monthDiff === 0 && refDate.getDate() < d)) {
        years -= 1;
      }
      if (years >= 2 && years <= 22) return years;
    }
  }
  const directAge = student?.age ?? fallback?.age;
  if (typeof directAge === 'number' && Number.isFinite(directAge) && directAge >= 2 && directAge <= 22) {
    return directAge;
  }
  return undefined;
}

/**
 * Interpret BMI using Thai Department of Health BMI-for-Age cut-offs when `age` is supplied
 * (for students aged 4–15, clamped for 2–18), and Asian/adult fallback when `age` is omitted.
 */
export function bmiInterpretation(bmi?: number, age?: number, gender?: string): BmiLabel {
  if (!bmi || !Number.isFinite(bmi) || bmi <= 0) return '-';

  if (typeof age === 'number' && Number.isFinite(age) && age > 0 && age <= 18) {
    const [sdM2, sdM1_5, sdP1_5, sdP2, sdP3] = cutoffsForAge(age, gender);
    if (bmi < sdM2) return 'ผอมมาก';
    if (bmi < sdM1_5) return 'ค่อนข้างผอม';
    if (bmi <= sdP1_5) return 'สมส่วน';
    if (bmi <= sdP2) return 'ท้วม';
    if (bmi <= sdP3) return 'เริ่มอ้วน';
    return 'อ้วน';
  }

  // Backward-compatible Asian adult fallback when age is unknown
  if (bmi < 16) return 'ผอมมาก';
  if (bmi < 18.5) return 'ค่อนข้างผอม';
  if (bmi < 23) return 'สมส่วน';
  if (bmi < 25) return 'ท้วม';
  if (bmi < 30) return 'เริ่มอ้วน';
  return 'อ้วน';
}

/**
 * Unified color badge helper matching `bmiInterpretation` so `ท้วม` is amber (#F59E0B), never green.
 */
export function bmiColor(bmi?: number, age?: number, gender?: string): string {
  const label = bmiInterpretation(bmi, age, gender);
  switch (label) {
    case 'สมส่วน':
      return '#10B981';
    case 'ค่อนข้างผอม':
    case 'ท้วม':
      return '#F59E0B';
    case 'เริ่มอ้วน':
      return '#EA580C';
    case 'ผอมมาก':
    case 'อ้วน':
      return '#EF4444';
    default:
      return '#94A3B8';
  }
}
