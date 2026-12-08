#!/usr/bin/env bash
# DailyMeal 서버 배포 스크립트 (운영/스테이징 서버에서 실행)
#
# 사용법:
#   bin/deploy.sh              # 빌드 → 무중단 reload → 헬스 체크 (실패 시 이전 빌드로 롤백)
#   bin/deploy.sh --migrate    # 위 과정 + 대기 중인 DB 마이그레이션 실행
#
# 동작 원칙
#   - 빌드는 서버에서 한 번만 수행 (frontend/.env.production 의 NEXT_PUBLIC_* 값이 빌드에 포함되기 때문)
#   - 기존 프로세스는 빌드가 끝날 때까지 계속 서비스한다 (pm2 delete all 사용 안 함)
#   - 프론트엔드는 .next-build 에 빌드한 뒤 .next 와 교체
#   - 헬스 체크 실패 시 dist.prev / .next.prev 로 되돌리고 reload
#
# 환경 변수: BACKEND_PORT(기본 8000), FRONTEND_PORT(기본 3000)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_PORT="${BACKEND_PORT:-8000}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"
ECOSYSTEM="$ROOT/ecosystem.config.js"
RUN_MIGRATIONS=false

for arg in "$@"; do
  case "$arg" in
    --migrate) RUN_MIGRATIONS=true ;;
    -h|--help) sed -n 2,15p "$0"; exit 0 ;;
    *) echo "알 수 없는 옵션: $arg" >&2; exit 2 ;;
  esac
done

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }
fail() { log "❌ $*"; exit 1; }

# lockfile 이 바뀐 경우에만 npm ci (실행 중인 프로세스의 node_modules 교체 최소화)
install_if_changed() {
  local dir="$1" stamp="$1/node_modules/.deploy-lock-hash" hash
  hash="$(sha256sum "$dir/package-lock.json" | cut -d' ' -f1)"
  if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$hash" ]; then
    log "  ✅ $(basename "$dir") 의존성 변경 없음"
  else
    log "  📦 $(basename "$dir") npm ci"
    (cd "$dir" && npm ci --no-audit --no-fund)
    echo "$hash" > "$stamp"
  fi
}

wait_for() {
  local name="$1" url="$2" tries="${3:-12}"
  for i in $(seq 1 "$tries"); do
    if curl -fsS --max-time 5 -o /dev/null "$url"; then
      log "  ✅ $name 정상 ($url)"
      return 0
    fi
    sleep 5
  done
  log "  ❌ $name 응답 없음 ($url)"
  return 1
}

rollback() {
  log "🔄 이전 빌드로 롤백"
  if [ -d "$ROOT/backend/dist.prev" ]; then
    rm -rf "$ROOT/backend/dist" && mv "$ROOT/backend/dist.prev" "$ROOT/backend/dist"
  fi
  if [ -d "$ROOT/frontend/.next.prev" ]; then
    rm -rf "$ROOT/frontend/.next" && mv "$ROOT/frontend/.next.prev" "$ROOT/frontend/.next"
  fi
  pm2 startOrReload "$ECOSYSTEM" --update-env
}

cd "$ROOT"
log "🚀 DailyMeal 배포 시작 ($ROOT)"

# 0. 사전 점검
command -v pm2 >/dev/null || fail "pm2 가 설치되어 있지 않습니다"
[ -f backend/.env ] || fail "backend/.env 가 없습니다 (backend/.env.example 참고)"
[ -f frontend/.env.production ] || fail "frontend/.env.production 이 없습니다 (frontend/.env.production.example 참고)"
if ! grep -qE '^USE_SECRETS_MANAGER=true' backend/.env; then
  for key in JWT_SECRET ENCRYPTION_KEY; do
    grep -qE "^${key}=.+" backend/.env || fail "backend/.env 에 ${key} 가 없습니다 (기본값 없이 기동 실패합니다)"
  done
fi
mkdir -p /data/logs/dailymeal 2>/dev/null || log "⚠️  /data/logs/dailymeal 생성 실패 (pm2 로그 경로 권한 확인)"
# 이전 배포의 백업은 이번 배포의 롤백 대상이 아니므로 제거
rm -rf backend/dist.prev frontend/.next.prev frontend/.next-build

# 1. 백엔드 빌드 (이전 dist 보관)
log "🔧 백엔드 빌드"
install_if_changed backend
rm -rf backend/dist.prev
[ -d backend/dist ] && cp -a backend/dist backend/dist.prev
(cd backend && npm run build) || { rollback; fail "백엔드 빌드 실패 — 이전 빌드로 계속 서비스합니다"; }

# 2. DB 마이그레이션
log "🗄️  마이그레이션 상태"
PENDING="$(cd backend && npx typeorm migration:show -d dist/data-source.js 2>/dev/null | grep -E '^\s*\[ \]' || true)"
if [ -n "$PENDING" ]; then
  echo "$PENDING"
  if [ "$RUN_MIGRATIONS" = true ]; then
    log "  ▶ migration:run"
    (cd backend && npx typeorm migration:run -d dist/data-source.js) || { rollback; fail "마이그레이션 실패"; }
  else
    log "  ⚠️  대기 중인 마이그레이션이 있습니다. 확인 후 'bin/deploy.sh --migrate' 로 실행하세요."
  fi
else
  log "  ✅ 대기 중인 마이그레이션 없음"
fi

# 3. 프론트엔드 빌드 (.next-build 에 빌드 후 교체)
log "🎨 프론트엔드 빌드"
install_if_changed frontend
rm -rf frontend/.next-build
(cd frontend && NEXT_BUILD_DIR=.next-build npm run build) || { rm -rf frontend/.next-build; rollback; fail "프론트엔드 빌드 실패 — 이전 빌드로 계속 서비스합니다"; }
rm -rf frontend/.next.prev
[ -d frontend/.next ] && mv frontend/.next frontend/.next.prev
mv frontend/.next-build frontend/.next

# 4. 프로세스 reload (ecosystem 에 정의된 앱만)
log "♻️  PM2 reload"
pm2 startOrReload "$ECOSYSTEM" --update-env

# 5. 헬스 체크
log "🏥 헬스 체크"
if wait_for backend "http://localhost:${BACKEND_PORT}/api/health" && wait_for frontend "http://localhost:${FRONTEND_PORT}/"; then
  pm2 save >/dev/null
  log "✅ 배포 완료"
  pm2 list
else
  rollback
  wait_for backend "http://localhost:${BACKEND_PORT}/api/health" 6 || true
  fail "헬스 체크 실패 — 이전 빌드로 롤백했습니다. 'pm2 logs' 로 원인을 확인하세요."
fi
