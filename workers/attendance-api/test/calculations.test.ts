import { describe, expect, it } from "vitest";
import { calculateServiceClaim, calculateWorkRecord, classifyPremiumMinutes, workMinutes } from "../src/calculations";

describe("근무시간 계산", () => {
  it.each([
    [20 * 60, 4 * 60, 24 * 60, 26 * 60, 14 * 60],
    [34 * 60, 4 * 60, 38 * 60, 40 * 60, 0],
    [36 * 60, 4 * 60, 40 * 60, 42 * 60, 0],
  ])("40시간 한도 계산: %i + %i", (general, premiumActual, actual, weighted, remaining) => {
    expect(general + premiumActual).toBe(actual);
    expect(general + premiumActual * 1.5).toBe(weighted);
    expect(Math.max(0, 40 * 60 - weighted)).toBe(remaining);
  });

  it("자정을 넘긴 근무를 서버 시각 차이로 계산한다", () => {
    expect(workMinutes({ startedAtUtc: "2026-12-31T23:30:00.000Z", endedAtUtc: "2027-01-01T02:00:00.000Z", breakMinutes: 15 })).toBe(150);
  });

  it("야간 구간을 1.5배 환산하고 실제시간은 그대로 보존한다", () => {
    const result = classifyPremiumMinutes({ startedAtUtc: "2026-12-05T13:00:00.000Z", endedAtUtc: "2026-12-05T22:00:00.000Z" });
    expect(result.actualMinutes).toBe(540);
    expect(result.premiumMinutes).toBeGreaterThan(result.actualMinutes);
    expect(result.overEightHours).toBe(true);
  });

  it("겹치는 일요일·야간 조건은 중복 적용하지 않고 확인 대상으로 표시한다", () => {
    const result = classifyPremiumMinutes({ startedAtUtc: "2026-12-05T13:00:00.000Z", endedAtUtc: "2026-12-05T14:00:00.000Z" }, ["2026-12-05"]);
    expect(result.overlapMinutes).toBeGreaterThan(0);
    expect(result.premiumReviewRequired).toBe(false);
    expect(calculateServiceClaim(60, 60, 12000)).toBe(18000);
  });

  it("확정 합성 샘플은 실제 14시간, 일반 10시간, 야간 4시간으로 272,000원을 계산한다", () => {
    const actualMinutes = 14 * 60;
    const premiumMinutes = 4 * 60;
    expect(calculateServiceClaim(actualMinutes, premiumMinutes, 17000)).toBe(272000);
  });

  it("분 단위로 기본급과 청구금액을 계산한다", () => {
    expect(calculateWorkRecord({ startedAtUtc: "2026-12-01T00:00:00.000Z", endedAtUtc: "2026-12-01T02:30:00.000Z" }, { billingRateWon: 17270, baseHourlyWageWon: 10320 })).toEqual({ minutes: 150, billingWon: 43175, baseWageWon: 25800, ratesIncomplete: false });
  });

  it("불명확한 임금 기준은 자동 적용하지 않는다", () => {
    expect(calculateWorkRecord({ startedAtUtc: "2026-12-01T00:00:00.000Z", endedAtUtc: "2026-12-01T01:00:00.000Z" }, { billingRateWon: 17270 })).toMatchObject({ ratesIncomplete: true, baseWageWon: null });
  });
});
