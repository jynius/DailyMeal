# 운영 관리 가이드 (배포 · 서버 운영 · 앱 배포)

이 저장소에서 웹/서버 배포, 운영 서버 관리, 모바일 앱 배포를 함께 관리합니다.
이 문서는 **무엇을 git에 두고 무엇을 로컬에만 두는지**, 그리고 영역별 관리 포인트를 정리합니다.

> 원칙: git에는 **재현 가능한 절차와 설정 템플릿**만 둡니다. 실제 값(호스트 IP, 계정, 비밀번호, 키, 서명 파일, 데이터)은 로컬 `.local/` 또는 외부 비밀 저장소(GitHub Secrets, AWS Secrets Manager, EAS credentials)에만 둡니다.

## 1. git vs 로컬 분리 기준

| 구분 | git (공유, 공개 가능) | 로컬 `.local/` 또는 외부 저장소 (비공개) |
|---|---|---|
| 웹/서버 배포 | `.github/workflows/`, `bin/*.sh`, `ecosystem*.config.js`, `Caddyfile.simple`, 배포 문서 | SSH 키 (`~/.ssh/`), 서버 접속 정보 (`.local/servers.md`), GitHub Secrets 실제 값 |
| 환경 변수 | `backend/.env.example`, `frontend/.env*.example` (키 이름과 설명만) | `backend/.env`, `frontend/.env.local`, `frontend/.env.production`, 운영 값 백업 (`.local/env/`), 운영 비밀은 AWS Secrets Manager |
| 운영 서버 | 운영 절차 (런북), 프록시 설정 템플릿, 서버 초기화 스크립트 | 실제 IP/도메인 매핑, 계정 ID, DB 덤프 (`.local/backups/`), 장애 메모 |
| 앱 배포 | `app/app.json`, `app/eas.json`, 스토어 설명 문서 (`docs/app-store/`), 스크린샷 | Android keystore, Play Console 서비스 계정 JSON, Apple 인증 정보 (`.local/app-signing/` 또는 EAS 원격 credentials), 릴리스 초안 (`.local/release-notes/`) |
| Claude Code | `CLAUDE.md` (공유 지침), `.claude/settings.json` (공유 권한, 필요 시) | `CLAUDE.local.md` (개인/서버 정보 포인터), `.claude/settings.local.json` |

`.gitignore`에 `/.local/`, `CLAUDE.local.md`, `.claude/settings.local.json`, `*.keystore`, `credentials.json`, `*service-account*.json`, `*.dump`, `*.sql.gz` 가 등록되어 있습니다.

**문서 작성 규칙**: `docs/`에는 실제 IP, 비밀번호, API 키, AWS 계정 ID를 쓰지 않고 `<EC2_HOST>`, `<DB_PASSWORD>` 같은 플레이스홀더를 씁니다. 실제 값은 `.local/servers.md` 에 둡니다.

## 2. 웹/서버 배포 관리 포인트

### 흐름
```
PR (main/dev/prod)  → test 잡: backend npm test + build, frontend build
push dev            → test → deploy-staging   (vars.STAGING_EC2_HOST 가 있을 때만)
push prod           → test → deploy-production (Environment "production")
수동 실행            → Actions › DailyMeal CI/CD › Run workflow (환경, 마이그레이션 여부 선택)
```
배포 잡은 소스를 서버로 rsync 한 뒤 서버에서 `bin/deploy.sh` 를 실행합니다.

### `bin/deploy.sh` (서버에서 실행)
1. 사전 점검: `backend/.env`, `frontend/.env.production`, `JWT_SECRET`/`ENCRYPTION_KEY` (Secrets Manager 미사용 시)
2. 백엔드: lockfile 이 바뀐 경우만 `npm ci` → `npm run build` (이전 `dist` 는 `dist.prev` 로 보관)
3. 마이그레이션: 대기 목록 출력. **`--migrate` 를 줄 때만 실행**
4. 프론트엔드: `.next-build` 에 빌드 → `.next` 와 교체 (빌드 중에도 기존 프로세스가 서비스)
5. `pm2 startOrReload ecosystem.config.js` (DailyMeal 앱만 reload, `pm2 delete all` 사용 안 함)
6. 헬스 체크 `GET /api/health` (DB 포함), `GET /` → 실패 시 `dist.prev`/`.next.prev` 로 롤백

수동 배포: 서버에서 `cd <DEPLOY_PATH> && bash bin/deploy.sh [--migrate]`

### GitHub 설정 (Settings, git 에는 이름만)
| 범위 | Variables | Secrets |
|---|---|---|
| production | `EC2_HOST`, `EC2_USERNAME`, (선택) `DEPLOY_PATH` | `EC2_PRIVATE_KEY` |
| staging | `STAGING_EC2_HOST`, (선택) `STAGING_EC2_USERNAME`, `STAGING_DEPLOY_PATH` | `STAGING_EC2_PRIVATE_KEY` |

- 스테이징은 운영과 **다른 이름의 변수**를 쓰므로 설정하지 않으면 스테이징 배포는 건너뜁니다 (운영 서버로 잘못 배포되지 않음).
- Environment `production` 에 Required reviewers 를 지정하면 운영 배포 전에 승인 단계가 생깁니다.

### 환경 변수 / 비밀
- 백엔드는 `JWT_SECRET`, `ENCRYPTION_KEY` 를 **기본값 없이 필수**로 요구합니다 (없으면 기동 실패).
- `USE_SECRETS_MANAGER=true` + `NODE_ENV=production` 이면 기동 직전에 Secrets Manager 값을 `process.env` 로 주입합니다 (`backend/src/config/load-secrets.ts`).
- 키 추가 절차: `.env.example`(git)에 키와 설명 추가 → 서버 `.env` / Secrets Manager 에 실제 값 반영 → 재배포.
- `ENCRYPTION_KEY` 를 바꾸면 기존 공유 링크 ID 가 무효화됩니다.

### DB 스키마
운영은 `synchronize: false` 입니다. 엔티티 변경 시 `cd backend && npm run migration:generate -- src/db/migrations/<Name>` 으로 마이그레이션을 만들고, 배포 시 `--migrate` (또는 workflow 수동 실행의 migrate 체크)로 적용합니다.

## 3. 운영 서버 관리 포인트

- **프로세스**: PM2 (`dailymeal-backend`, `dailymeal-frontend`), 로그 `/data/logs/dailymeal/`.
- **리버스 프록시**: Nginx 또는 Caddy. `/api`, `/uploads`, `/socket.io` → 백엔드(8000), 그 외 → 프론트엔드(3000).
- **비밀 정보**: AWS Secrets Manager (`USE_SECRETS_MANAGER=true`, 이름은 `ecosystem.config.js` 참고), IAM 정책 예시는 `docs/infrastructure/`.
- **정기 점검 항목**: 디스크 (업로드 디렉토리), DB 백업, SSL 인증서 갱신, PM2 재시작 횟수, 보안 업데이트.
- **백업**: DB 덤프와 업로드 파일은 git에 넣지 않습니다. 로컬 사본은 `.local/backups/`.

## 4. 앱 배포 관리 포인트

- **빌드**: `cd app && npm run build:android:preview | build:android:production | build:ios:production` (EAS).
- **버전**: `eas.json`의 `appVersionSource: remote` + `autoIncrement` → 빌드 번호는 EAS가 관리, 사용자 표시 버전은 `app.json`의 `version`.
- **서명 키**: EAS 원격 credentials 사용 권장. 로컬 사본을 둘 경우 `.local/app-signing/`.
- **딥링크/앱 링크**: `app/app.json`의 `associatedDomains`/`intentFilters` 도메인과 웹의 `frontend/public/.well-known/` (assetlinks.json, apple-app-site-association) 내용이 일치해야 합니다.
- **스토어 자료**: `docs/app-store/`, `app/screenshots/`, `app/features/`.

## 5. 로컬 `.local/` 구조 (git 미포함)

```
.local/
├── README.md          # 이 폴더 안내
├── servers.md         # 서버/도메인/계정 인벤토리 (실제 값)
├── secrets-map.md     # 각 비밀이 어디에 저장되어 있는지 (값 없이 위치만)
├── env/               # 운영 env 백업
├── app-signing/       # keystore, 스토어 서비스 계정 등
├── backups/           # DB 덤프
└── release-notes/     # 릴리스 노트 초안
```

새 환경(PC)에서 작업할 때는 이 구조를 다시 만들고, 값은 비밀 저장소에서 가져옵니다.
