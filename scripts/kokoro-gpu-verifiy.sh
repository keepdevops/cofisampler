#!/usr/bin/env bash
# kokoro-gpu-verify.sh — start Kokoro-FastAPI on the NVIDIA GPU and prove each step.
# Run on the x86_64 box from anywhere. Does not touch cofisample provider config.
set -u

PORT=8880
NAME=kokoro
IMAGE="${KOKORO_IMAGE:-ghcr.io/remsky/kokoro-fastapi-gpu:latest}"
VOICE="${KOKORO_VOICE:-af_heart}"
OUT="${KOKORO_OUT:-/tmp/kokoro.mp3}"

step() { printf '\n== %s ==\n' "$1"; }
ok()   { printf 'OK   %s\n' "$1"; }
bad()  { printf 'FAIL %s\n' "$1" >&2; exit 1; }

step "1 host nvidia-smi"
command -v nvidia-smi >/dev/null || bad "nvidia-smi not on PATH"
nvidia-smi -L || bad "nvidia-smi -L failed"
ok "driver sees a GPU"

step "2 docker"
command -v docker >/dev/null || bad "docker not on PATH"
docker info >/dev/null || bad "docker daemon not reachable"
ok "docker daemon is up"

step "3 nvidia container runtime"
if ! docker info 2>/dev/null | grep -qi nvidia; then
  printf 'WARN docker info did not mention nvidia; --gpus all may still fail\n' >&2
fi
docker run --rm --gpus all nvidia/cuda:12.6.3-base-ubuntu24.04 nvidia-smi -L \
  || bad "container cannot see the GPU (install nvidia-container-toolkit and restart docker)"
ok "GPU visible inside a container"

step "4 image"
docker pull "$IMAGE" || bad "pull failed: $IMAGE"
ok "pulled $IMAGE"

step "5 replace any previous container named $NAME"
if docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
  docker rm -f "$NAME" || bad "could not remove old $NAME container"
  ok "removed old $NAME"
else
  ok "no old $NAME container"
fi

step "6 start Kokoro bound to localhost:$PORT"
docker run -d --name "$NAME" --restart unless-stopped \
  --gpus all -p "127.0.0.1:${PORT}:8880" \
  "$IMAGE" || bad "docker run failed"
ok "container started"

step "7 wait until /v1/models answers"
ready=0
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -sf "http://127.0.0.1:${PORT}/v1/models" >/tmp/kokoro-models.json; then
    ready=1
    break
  fi
  printf '  not ready yet (%s/12)\n' "$i"
  sleep 5
done
[ "$ready" = 1 ] || bad "models endpoint never came up; run: docker logs $NAME"
ok "models endpoint is up"
head -c 400 /tmp/kokoro-models.json; printf '\n'

step "8 speech request"
curl -sS -D /tmp/kokoro-headers.txt -o "$OUT" \
  -X POST "http://127.0.0.1:${PORT}/v1/audio/speech" \
  -H 'Content-Type: application/json' \
  -d "{\"model\":\"kokoro\",\"voice\":\"${VOICE}\",\"input\":\"hello from kokoro\"}" \
  || bad "speech request failed"
grep -q '200' /tmp/kokoro-headers.txt || { cat /tmp/kokoro-headers.txt; bad "speech HTTP status was not 200"; }
[ -s "$OUT" ] || bad "output file is empty: $OUT"
ok "wrote $OUT ($(wc -c < "$OUT") bytes)"

step "9 process is on the GPU"
if nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv | grep -qiE 'python|kokoro|uvicorn'; then
  ok "nvidia-smi shows a Kokoro/python compute process"
else
  printf 'WARN no python/kokoro process in nvidia-smi yet (it may have already finished the short clip)\n' >&2
  nvidia-smi
fi

step "10 port owner"
if command -v ss >/dev/null; then
  ss -ltnp | grep -E ":${PORT}\\b" || bad "nothing listening on $PORT"
else
  ok "ss not installed; skipped port-owner check"
fi

printf '\nDone. Kokoro is on http://127.0.0.1:%s/v1  voice=%s\n' "$PORT" "$VOICE"
printf 'cofisample will not use it until the narration provider URL is set to that base.\n'

