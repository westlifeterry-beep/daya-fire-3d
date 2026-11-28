#!/usr/bin/env bash
# 半年更新大雅區 3D 建物：下載最新國土測繪中心轉檔、裁切、重算統計。
# 不會自動部署。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT="$ROOT/research/update-buildings.py"
if [[ -n "${DAYA_PYTHON:-}" && -x "${DAYA_PYTHON}" ]]; then
  PY="$DAYA_PYTHON"
elif [[ -x /tmp/daya-3d-venv/bin/python ]]; then
  PY=/tmp/daya-3d-venv/bin/python
elif [[ -x "$ROOT/.venv/bin/python" ]]; then
  PY="$ROOT/.venv/bin/python"
else
  PY="${PYTHON:-python3}"
fi
exec "$PY" "$SCRIPT" "$@"
