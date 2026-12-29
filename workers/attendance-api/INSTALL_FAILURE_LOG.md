# 관리자 앱 설치 실패 기록

## 대상

`empata-match-phase2`

## 확인 내용

- 별도 기존 `empata-match` 개발 작업공간은 `E:/kwangmin/ai` 하위에서 발견되지 않음
- 로컬 사본에는 `node_modules`가 없음
- `npm run build` 실행 결과:

```text
'vite' is not recognized as an internal or external command,
operable program or batch file.
```

- `npm install --ignore-scripts --fetch-timeout=30000 --fetch-retries=0`는 장시간 정체되어 중단함
- 다른 프로젝트의 `node_modules`를 복사하거나 공유하지 않음
- 운영 저장소와 운영 브랜치는 변경하지 않음

## 영향

관리자 앱 로컬 빌드와 브라우저 캡처는 완료하지 못함. 관리자 변경 소스 자체는 검토용 ZIP에 포함함.
