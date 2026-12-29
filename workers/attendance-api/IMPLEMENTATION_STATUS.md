# 근무관리 시스템 구현 상태

## 완료한 1차 작업

- `empata-match` 저장소를 별도 임시 복제하여 운영 구조 조사
- 기존 Firebase 프로젝트와 인증 방식 확인
- 기존 `firestore.rules` 확인
- 독립 D1 스키마 초안 작성
- Firebase ID Token의 issuer, audience, 만료, RS256 서명 검증 경계 작성
- 활동지원사 고유 ID를 기준으로 한 `workers` 테이블 설계
- 근무기록·휴게시간·연도별 단가·월 마감·감사 로그 테이블 설계

## 확인된 기존 인증 계약

- Firebase project: `dong100-51735`
- 관리자 권한: ID Token `role == "admin"`
- 기존 활동지원사 권한: `staffAccess/{uid}`의 활성 상태, 역할, 이메일 일치 검증
- 기존 Firestore Rules는 수정하지 않음

## 아직 구현하지 않은 항목

- Cloudflare 계정 연결 및 테스트 D1 생성
- Worker 배포
- Firebase ID Token 검증용 테스트키/환경변수 설정
- 관리자 앱 메뉴 및 초대 UI
- 지원사 앱 로그인·근무기록 UI
- 출근·퇴근 트랜잭션 API
- 월별 집계 API
- 첨부 엑셀 파일 생성기

## 중단된 이유

현재 실행 환경에는 Cloudflare `cf` 또는 `wrangler` CLI 인증이 없고, `empata-match`는 현재 support 저장소와 별도 저장소입니다. 두 저장소에 실제 변경을 반영하고 테스트 D1을 생성하려면 해당 저장소 작업 디렉터리와 Cloudflare 테스트 계정 인증이 필요합니다.

임금 기준은 첨부 엑셀의 수식만으로 법정 지급 기준을 확정할 수 없으므로 구현하지 않았습니다. 관리자가 입력하는 단가 구조로만 설계했습니다.
