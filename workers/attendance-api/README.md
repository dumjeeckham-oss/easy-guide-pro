# 동백 근무관리 테스트 API

운영 Firebase/Firestore를 변경하지 않고, Firebase ID Token으로 인증한 요청만
Cloudflare Worker와 독립 D1에 기록하는 테스트용 API입니다.

## 원칙

- `service_records.worker_id`에는 기존 활동지원사 고유 ID만 저장합니다.
- 권한은 브라우저가 전달한 이름이나 ID를 신뢰하지 않고 Worker가 Firebase ID Token과 D1의 `workers`를 대조합니다.
- 관리자 권한은 기존 Firebase Custom Claim `role=admin`으로만 판정합니다.
- 활동지원사는 `staffAccess/{uid}` 문서의 활성 상태를 Firebase Admin API가 아닌 검증된 서비스 경계에서 확인할 수 있도록 `workers.firebase_uid`와 `workers.active`를 사전 등록합니다.
- 임금 기준이 확정되지 않은 항목은 계산하지 않고 `yearly_rates`의 관리자 입력값으로 보존합니다.

## 아직 하지 않는 것

- 운영 Worker 배포
- 운영 D1 생성 또는 연결
- 기존 Firebase Rules 변경
- 기존 Firestore 데이터 변경
- 관리자/지원사 운영 화면 연결

이 디렉터리는 1차 테스트 환경의 API 경계와 스키마입니다.
