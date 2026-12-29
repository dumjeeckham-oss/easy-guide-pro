import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const require = createRequire("E:/kwangmin/ai/program/support/easy-guide-pro-main/empata-match-phase2/package.json");
const XLSX = require("xlsx");
const outputDir = "E:/kwangmin/ai/program/support/easy-guide-pro-main/easy-guide-pro-main/outputs/phase4-fix2";
mkdirSync(outputDir, { recursive: true });
const rows = [
  ["날짜", "요일", "서비스 시작", "서비스 종료", "휴게시간(분)", "근무시간(분)", "근무시간", "청구금액", "기본급", "상태"],
  ["2026-12-01", "화", "09:00", "13:00", 30, 210, "=F2/1440", "=G2*Settings!$B$3", "=G2*Settings!$B$4", "참고용"],
  ["2026-12-01", "화", "14:00", "17:00", 0, 180, "=F3/1440", "=G3*Settings!$B$3", "=G3*Settings!$B$4", "참고용"],
  ["2026-12-15", "화", "23:30", "02:00", 15, 135, "=F4/1440", "=G4*Settings!$B$3", "=G4*Settings!$B$4", "참고용"],
];
const workbook = XLSX.utils.book_new();
const settings = XLSX.utils.aoa_to_sheet([["단가 설정", "값", "비고"], ["적용 시작일", "2026-12-01", "관리자 입력"], ["서비스 청구단가(원/시간)", 17270, "관리자 입력"], ["기본시급(원/시간)", 10320, "관리자 입력"], ["주휴수당(원/시간)", "", "관리자 확인 필요"], ["포괄연차(원/시간)", "", "관리자 확인 필요"], ["야간·휴일 가산 기준", "", "관리자 확인 필요"], ["월 서비스 시간 한도(분)", "", "활동지원사별 확인 필요"]]);
const records = XLSX.utils.aoa_to_sheet(rows);
const review = XLSX.utils.aoa_to_sheet([["계산 검토 항목", "상태", "설명"], ["H27/J22 집계 범위", "관리자 확인 필요", "원본 수식의 집계 범위가 일치하지 않음"], ["휴게시간 차감", "관리자 확인 필요", "원본 일부 계산식에서 차감 여부 확인 필요"], ["야간·휴일 가산 중복", "관리자 확인 필요", "법정 기준 확정 전 자동 적용하지 않음"], ["계산 상태", "참고용", "임금 기준 확정 전 금액은 참고용"]]);
settings["!cols"] = [{ wch: 30 }, { wch: 20 }, { wch: 28 }]; records["!cols"] = [{ wch: 14 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 12 }]; review["!cols"] = [{ wch: 24 }, { wch: 20 }, { wch: 60 }];
XLSX.utils.book_append_sheet(workbook, settings, "Settings"); XLSX.utils.book_append_sheet(workbook, records, "근무기록"); XLSX.utils.book_append_sheet(workbook, review, "계산검토");
XLSX.writeFile(workbook, join(outputDir, "근무기록_합성샘플_참고용.xlsx"));
