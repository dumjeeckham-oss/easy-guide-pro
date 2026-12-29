export type RateInputs = {
  billingRateWon?: number | null;
  baseHourlyWageWon?: number | null;
  weeklyHolidayAllowanceWon?: number | null;
  annualLeaveAllowanceWon?: number | null;
  nightHolidayRateWon?: number | null;
};

export type WorkRecordInput = { startedAtUtc: string; endedAtUtc: string; breakMinutes?: number | null };

export function workMinutes(record: WorkRecordInput): number {
  const elapsed = Math.floor((Date.parse(record.endedAtUtc) - Date.parse(record.startedAtUtc)) / 60000);
  return Math.max(0, elapsed);
}

export type PremiumClassification = { actualMinutes: number; premiumMinutes: number; premiumActualMinutes: number; generalMinutes: number; extensionMinutes: number; nightMinutes: number; sundayMinutes: number; holidayMinutes: number; overlapMinutes: number; overEightHours: boolean; premiumReviewRequired: boolean };

export function classifyPremiumMinutes(record: WorkRecordInput, holidays: string[] = [], timeZone = "Asia/Seoul"): PremiumClassification {
  const start = Date.parse(record.startedAtUtc); const end = Date.parse(record.endedAtUtc); const holidaySet = new Set(holidays);
  let actualMinutes = 0; let premiumMinutes = 0; let nightMinutes = 0; let sundayMinutes = 0; let holidayMinutes = 0; let overlapMinutes = 0;
  for (let cursor = start; cursor < end; cursor += 60000) {
    const local = new Date(cursor).toLocaleString("en-US", { timeZone }); const localDate = new Date(local); const hour = localDate.getHours();
    const date = `${localDate.getFullYear()}-${String(localDate.getMonth() + 1).padStart(2, "0")}-${String(localDate.getDate()).padStart(2, "0")}`;
    const night = hour >= 22 || hour < 6; const sunday = localDate.getDay() === 0; const holiday = holidaySet.has(date); const conditions = [night, sunday, holiday].filter(Boolean).length;
    actualMinutes += 1; if (conditions > 0) premiumMinutes += 1.5; if (night) nightMinutes += 1; if (sunday) sundayMinutes += 1; if (holiday) holidayMinutes += 1; if (conditions > 1) overlapMinutes += 1;
  }
  const premiumActualMinutes = Math.min(actualMinutes, Math.round(premiumMinutes / 1.5));
  return {
    actualMinutes,
    premiumMinutes,
    premiumActualMinutes,
    generalMinutes: actualMinutes - premiumActualMinutes,
    extensionMinutes: Math.max(0, actualMinutes - 480),
    nightMinutes,
    sundayMinutes,
    holidayMinutes,
    overlapMinutes,
    overEightHours: actualMinutes > 480,
    premiumReviewRequired: false,
  };
}

export function calculateServiceClaim(minutes: number, premiumMinutes: number, billingRateWon: number): number {
  const premium = Math.max(0, Math.min(minutes, premiumMinutes));
  return Math.round(((minutes - premium) * billingRateWon) / 60 + (premium * billingRateWon * 1.5) / 60);
}

export function wonForMinutes(minutes: number, hourlyWon: number | null | undefined): number | null {
  if (hourlyWon == null) return null;
  return Math.round((minutes * hourlyWon) / 60);
}

export function calculateWorkRecord(record: WorkRecordInput, rates: RateInputs) {
  const minutes = workMinutes(record);
  return {
    minutes,
    billingWon: wonForMinutes(minutes, rates.billingRateWon),
    baseWageWon: wonForMinutes(minutes, rates.baseHourlyWageWon),
    ratesIncomplete: rates.billingRateWon == null || rates.baseHourlyWageWon == null,
  };
}

// 주휴·연차·야간/휴일 적용 조건은 관리자 확정 전까지 자동 적용하지 않습니다.
export const UNRESOLVED_WAGE_RULES = ["weeklyHolidayAllowance", "annualLeaveAllowance", "nightHolidayRate"] as const;
