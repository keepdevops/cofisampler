#!/usr/bin/env bash
# Kokoro narration on an NVIDIA GPU, for x86_64 Linux.
#
#   sudo ./scripts/install-kokoro-gpu-x86_64.sh        # venv in /opt/cofisample
#   COFISAMPLE_VENV=~/.cofisample/venv ./scripts/install-kokoro-gpu-x86_64.sh
#
# Then narrate on the GPU with:
#   export COFISAMPLE_PYTHON=<venv>/bin/python
#   export ONNX_PROVIDER=CUDAExecutionProvider
#
# kokoro-onnx depends on the CPU `onnxruntime`, and `onnxruntime-gpu` installs
# into the same `onnxruntime` package directory. With both present, whichever
# was written last wins — so any later reinstall of the CPU one silently takes
# the GPU away. The CPU package is removed and the GPU one reinstalled clean.
#
# The CUDA and cuDNN libraries come from pip ([cuda,cudnn]) and stay inside the
# venv; tools/kokoro_tts.py loads them with onnxruntime.preload_dlls(). Nothing
# here touches the system CUDA install.
set -euo pipefail

VENV="${COFISAMPLE_VENV:-/opt/cofisample/venv}"
MODELS="${COFISAMPLE_MODELS:-/opt/cofisample/models}"
PIP="$VENV/bin/pip"
PY="$VENV/bin/python"

[[ "$(uname -m)" == "x86_64" ]] || { echo "this script is for x86_64 Linux (got $(uname -m))" >&2; exit 1; }
command -v nvidia-smi >/dev/null || { echo "nvidia-smi not found — install the NVIDIA driver first" >&2; exit 1; }

python3 -m venv "$VENV"
mkdir -p "$MODELS"
"$PIP" install -U pip

"$PIP" install \
  'kokoro-onnx==0.4.7' 'soundfile~=0.14.0' 'numpy~=2.5.2' \
  'phonemizer-fork~=3.3.1' 'espeakng-loader~=0.2.4'

# One onnxruntime, the GPU one. Uninstalling either package deletes files the
# other shares, so both go first and the GPU wheel goes back on its own.
"$PIP" uninstall -y onnxruntime onnxruntime-gpu || true
"$PIP" install 'onnxruntime-gpu[cuda,cudnn]==1.29.0'

# Prove it rather than hope: the session must come up on CUDA.
"$PY" - <<'EOF'
import onnxruntime as ort
ort.preload_dlls()
if "CUDAExecutionProvider" not in ort.get_available_providers():
    raise SystemExit("onnxruntime-gpu installed but CUDA is not available: "
                     f"{ort.get_available_providers()}")
print(f"onnxruntime {ort.__version__} ({ort.get_device()}): CUDA available")
EOF

cat <<EOF

Models are not pip packages. Put kokoro-v1.0.onnx and voices-v1.0.bin in
  $MODELS
from https://github.com/thewh1teagle/kokoro-onnx/releases, then:
  export COFISAMPLE_PYTHON=$PY
  export COFISAMPLE_KOKORO_MODEL=$MODELS/kokoro-v1.0.onnx
  export COFISAMPLE_KOKORO_VOICES=$MODELS/voices-v1.0.bin
  export ONNX_PROVIDER=CUDAExecutionProvider
EOF
