# HIPO Android Firebase 연결 · 2026-12-30

기존 Firebase 프로젝트 `hipo-98f62`에 Android 앱 `com.hipo.app`을 등록했다. EAS 프로젝트는 `hipo`이며 ID는 `2c28cb41-a586-46b8-b295-55347477f96d`다. 등록 전 이 프로젝트의 Firebase 앱과 Cloud Functions는 0개였다. 기본 호스팅 주소는 404였고 데이터베이스 API 조회가 제한돼 기존 데이터 유무는 확인하지 못했다.

## 연결 재검사

프로젝트의 `frontend`에서 다음 명령을 실행한다.

1. `node scripts/check-native-config.cjs`로 Firebase 프로젝트, Android 패키지, EAS ID 형식과 백업 설정을 확인한다.
2. `node scripts/check-mobile-access.cjs`로 Firebase 앱 등록과 EAS 프로젝트 접근을 확인한다. 이 PC의 도구 경로는 `%LOCALAPPDATA%/hipo/mobile-cli`다. 다른 환경에서는 두 CLI를 설치한 디렉터리를 `HIPO_CLI_DIR`로 지정할 수 있다.
3. `node scripts/test-session.cjs`로 세션과 알림 회귀 검사를 실행한다.

로컬에서는 Git에서 제외된 `.env.local`의 `GOOGLE_SERVICES_JSON`이 프로젝트 외부의 Android 클라이언트 설정 파일을 가리킨다. EAS에서는 프로젝트의 preview와 production 환경에 같은 이름의 파일 변수를 secret으로 등록했다. 이 파일에 서비스 계정 개인 키를 넣지 않는다.

## 푸시 검증 범위

앱 등록과 푸시 발송 권한을 분리해 확인한다. 연결 시점에 EAS에서 이 패키지의 FCM v1 발송 계정 연결은 확인되지 않았다. 실기기에서 알림 권한 요청, 토큰 등록, 발송과 수신, 탭 이동, 로그아웃 후 이전 계정에 대한 알림 차단을 검증해야 한다.
