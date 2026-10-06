#!/usr/bin/env bash
# Install cofisample on an x86_64 Debian/Ubuntu machine (Ubuntu 24.04+ or
# Debian 13+, for Python 3.12). Node 22 must already be installed.
#   ./scripts/install-x86_64.sh          # CPU narration
#   ./scripts/install-x86_64.sh --gpu    # Kokoro on an NVIDIA GPU (driver installed)
set -euo pipefail
cd "$(dirname "$0")/.."

# Short on purpose: espeak-ng holds its data path in 160 bytes, and a venv
# buried deeper than that cannot speak a single line.
VENV="$HOME/.cofisample/venv"
MODELS="$HOME/.cofisample/models"
URL="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"

command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] \
  || { echo "Node 22 or newer is required (https://nodejs.org)"; exit 1; }

sudo apt-get install -y ffmpeg curl python3-venv
python3 -c 'import sys; sys.exit(sys.version_info < (3, 12))' \
  || { echo "Python 3.12 or newer is required (python3 is $(python3 -V))"; exit 1; }

npm install
npx playwright install chromium

python3 -m venv "$VENV"
"$VENV/bin/pip" install -r requirements.txt

if [ "${1:-}" = "--gpu" ]; then
  "$VENV/bin/pip" uninstall -y onnxruntime onnxruntime-gpu
  "$VENV/bin/pip" install -r requirements-gpu.txt
fi

mkdir -p "$MODELS"
for f in kokoro-v1.0.onnx voices-v1.0.bin; do
  [ -f "$MODELS/$f" ] || curl -fL -o "$MODELS/$f" "$URL/$f"
done

echo "Done. Check a profile with: ./scripts/cofisample doctor --profile P"
if [ "${1:-}" = "--gpu" ]; then
  echo "Narrate on the GPU with: export ONNX_PROVIDER=CUDAExecutionProvider"
fi
