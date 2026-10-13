#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
# encode-auto.sh – auto-select fastest H.264 encoder and convert WebM → MP4
# Usage: ./encode-auto.sh input.webm [output.mp4]

set -euo pipefail

INPUT="${1:-}"
OUTPUT="${2:-${INPUT%.*}.mp4}"

if [[ -z "$INPUT" || ! -f "$INPUT" ]]; then
  echo "Usage: $0 <input.webm|mp4|mkv> [output.mp4]"
  exit 1
fi

# ── helper: test if an encoder actually works ──────────────────────────────
can_encode() {
  local encoder="$1"
  local extra_args=("${@:2}")
  # Generate 1 frame of test pattern and try to encode it
  ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=black:s=64x64:d=0.1 \
    "${extra_args[@]}" -c:v "$encoder" -f null - 2>/dev/null
}

# ── detection ──────────────────────────────────────────────────────────────
ENCODER=""
EXTRA_INPUT=()
EXTRA_OUTPUT=()
PRESET_OR_QUALITY=""

echo "Detecting available hardware encoders..."

# 1. NVIDIA NVENC
if ffmpeg -hide_banner -encoders 2>/dev/null | grep -q "h264_nvenc" && \
   can_encode h264_nvenc; then
  ENCODER="h264_nvenc"
  PRESET_OR_QUALITY="-preset p4 -cq 23"
  echo "→ Using NVIDIA NVENC (h264_nvenc)"

# 2. Intel Quick Sync
elif ffmpeg -hide_banner -encoders 2>/dev/null | grep -q "h264_qsv" && \
     can_encode h264_qsv; then
  ENCODER="h264_qsv"
  PRESET_OR_QUALITY="-global_quality 23"
  echo "→ Using Intel Quick Sync (h264_qsv)"

# 3. VA-API (Intel / AMD)
elif ffmpeg -hide_banner -encoders 2>/dev/null | grep -q "h264_vaapi" && \
     [[ -e /dev/dri/renderD128 ]] && \
     can_encode h264_vaapi -vaapi_device /dev/dri/renderD128 -vf "format=nv12,hwupload"; then
  ENCODER="h264_vaapi"
  EXTRA_INPUT=(-vaapi_device /dev/dri/renderD128)
  EXTRA_OUTPUT=(-vf "format=nv12,hwupload")
  PRESET_OR_QUALITY="-qp 23"
  echo "→ Using VA-API (h264_vaapi)"

# 4. Fallback – pure CPU
else
  ENCODER="libx264"
  PRESET_OR_QUALITY="-preset veryfast -crf 23"
  echo "→ No usable hardware encoder found – falling back to libx264 (CPU)"
fi

# ── encode ────────────────────────────────────────────────────────────────
echo "Encoding: $INPUT → $OUTPUT"
echo "Command: ffmpeg ... -c:v $ENCODER $PRESET_OR_QUALITY ..."

ffmpeg -y -hide_banner -loglevel warning -stats \
  "${EXTRA_INPUT[@]}" \
  -i "$INPUT" \
  "${EXTRA_OUTPUT[@]}" \
  -c:v "$ENCODER" $PRESET_OR_QUALITY \
  -c:a aac -b:a 128k \
  -movflags +faststart \
  -threads 0 \
  "$OUTPUT"

echo "Done → $OUTPUT"
