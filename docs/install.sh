#!/usr/bin/env bash
# cofisampler public installer — fetches release binaries only (no source).
# Artifact layout / entry name are configurable below; reconcile with the
# private keepdevops/cofisampler release packaging when the first release ships.
set -euo pipefail

# ---------------------------------------------------------------------------
# Configurable release layout (reconcile with private-repo packaging)
# ---------------------------------------------------------------------------
INSTALLER_VERSION="0.1.0"
PRODUCT_NAME="cofisampler"
CLI_NAME="cofisample"                          # symlink / binary entry name
RELEASE_ASSET_PREFIX="cofisampler"             # asset: ${PREFIX}-${VERSION}.tar.gz
RELEASE_TARBALL_ENTRY="${CLI_NAME}"            # path inside the tarball to symlink
CHECKSUMS_FILE="SHA256SUMS"
INSTALL_ROOT="${COFISAMPLER_HOME:-${HOME}/.cofisampler}"
BIN_DIR="${COFISAMPLER_BIN:-${HOME}/.local/bin}"
COFISAMPLE_DATA="${COFISAMPLE_HOME:-${HOME}/.cofisample}"  # venv + models (note spelling)
KOKORO_VENV="${COFISAMPLE_DATA}/venv"
KOKORO_MODELS="${COFISAMPLE_DATA}/models"
KOKORO_MODEL_BASE_URL="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
KOKORO_ONNX="kokoro-v1.0.onnx"
KOKORO_VOICES="voices-v1.0.bin"
DEFAULT_REPO="keepdevops/cofisampler"
REPO="${COFISAMPLER_REPO:-${DEFAULT_REPO}}"
GITHUB_API="${GITHUB_API:-https://api.github.com}"
GITHUB_HOST="${GITHUB_HOST:-https://github.com}"

# ---------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------
DRY_RUN=0
WITH_KOKORO=0
WITH_PLAYWRIGHT=0
DO_UNINSTALL=0
SHOW_VERSION=0
REQUESTED_VERSION=""

usage() {
  cat <<EOF
${PRODUCT_NAME} installer ${INSTALLER_VERSION}

Usage: $(basename "$0") [options]

Options:
  --version [X.Y.Z]   Print installer version, or install release X.Y.Z
  --with-kokoro       Create Python 3.12 venv and download Kokoro TTS models
  --with-playwright   Run: npx playwright install chromium
  --uninstall         Remove installed versions and the ${CLI_NAME} symlink
  --dry-run           Print actions without changing the system
  -h, --help          Show this help

Environment:
  COFISAMPLER_REPO    GitHub owner/repo for releases (default: ${DEFAULT_REPO})
  COFISAMPLER_HOME    Install root (default: ~/.cofisampler)
  COFISAMPLER_BIN     Symlink directory (default: ~/.local/bin)
  COFISAMPLE_HOME     Data dir for Kokoro venv/models (default: ~/.cofisample)
EOF
}

log()  { printf '%s\n' "$*"; }
info() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

run() {
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    printf '[dry-run] %s\n' "$*"
    return 0
  fi
  "$@"
}

# ---------------------------------------------------------------------------
# Args
# ---------------------------------------------------------------------------
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --with-kokoro)
      WITH_KOKORO=1
      shift
      ;;
    --with-playwright)
      WITH_PLAYWRIGHT=1
      shift
      ;;
    --uninstall)
      DO_UNINSTALL=1
      shift
      ;;
    --version|-V)
      if [[ $# -ge 2 && "$2" != -* ]]; then
        REQUESTED_VERSION="$2"
        shift 2
      else
        SHOW_VERSION=1
        shift
      fi
      ;;
    --version=*)
      REQUESTED_VERSION="${1#--version=}"
      shift
      ;;
    *)
      die "unknown option: $1 (try --help)"
      ;;
  esac
done

if [[ "${SHOW_VERSION}" -eq 1 ]]; then
  printf '%s\n' "${INSTALLER_VERSION}"
  exit 0
fi

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
need_cmd() {
  local cmd="$1"
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    die "'${cmd}' is required but was not found on PATH. Install it, then re-run."
  fi
}

check_prereqs() {
  info "Checking prerequisites"
  need_cmd curl
  need_cmd tar
  need_cmd sha256sum
  need_cmd node
  need_cmd ffmpeg
  if ! command -v ffprobe >/dev/null 2>&1; then
    warn "ffprobe not found; ffmpeg installs usually include it — caption/render steps may fail"
  fi
  if [[ "${WITH_KOKORO}" -eq 1 ]]; then
    need_cmd python3.12
  fi
  log "  node:   $(command -v node) ($(node -v 2>/dev/null || true))"
  log "  ffmpeg: $(command -v ffmpeg)"
}

resolve_version() {
  if [[ -n "${REQUESTED_VERSION}" ]]; then
    printf '%s\n' "${REQUESTED_VERSION#v}"
    return 0
  fi

  local url json tag
  url="${GITHUB_API}/repos/${REPO}/releases/latest"
  if ! json="$(curl -fsSL "${url}" 2>/dev/null)"; then
    return 1
  fi
  tag="$(printf '%s' "${json}" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
  if [[ -z "${tag}" ]]; then
    return 1
  fi
  printf '%s\n' "${tag#v}"
}

asset_url() {
  local version="$1"
  local name="$2"
  printf '%s/%s/releases/download/v%s/%s\n' "${GITHUB_HOST}" "${REPO}" "${version}" "${name}"
}

verify_checksum() {
  local dir="$1"
  local archive="$2"
  local sums="$3"
  (
    cd "${dir}"
    # Match the archive basename in SHA256SUMS (GNU coreutils)
    grep -E "[ /]${archive}\$" "${sums}" | sha256sum -c -
  )
}

install_release() {
  local version="$1"
  local archive sums_name tmp dest link_src link_dst
  archive="${RELEASE_ASSET_PREFIX}-${version}.tar.gz"
  sums_name="${CHECKSUMS_FILE}"
  dest="${INSTALL_ROOT}/${version}"
  link_dst="${BIN_DIR}/${CLI_NAME}"

  info "Installing ${PRODUCT_NAME} v${version} from ${REPO}"

  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] download $(asset_url "${version}" "${archive}")"
    log "[dry-run] download $(asset_url "${version}" "${sums_name}")"
    log "[dry-run] verify sha256 of ${archive} via ${sums_name}"
    log "[dry-run] unpack into ${dest}"
    log "[dry-run] symlink ${link_dst} -> ${dest}/${RELEASE_TARBALL_ENTRY}"
    return 0
  fi

  tmp="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '${tmp}'" RETURN

  info "Downloading ${archive}"
  if ! curl -fsSL "$(asset_url "${version}" "${archive}")" -o "${tmp}/${archive}"; then
    die "failed to download ${archive}. Is v${version} published on ${REPO}?"
  fi
  info "Downloading ${sums_name}"
  if ! curl -fsSL "$(asset_url "${version}" "${sums_name}")" -o "${tmp}/${sums_name}"; then
    die "failed to download ${sums_name} for v${version}"
  fi

  info "Verifying checksum"
  verify_checksum "${tmp}" "${archive}" "${sums_name}"

  info "Unpacking to ${dest}"
  mkdir -p "${INSTALL_ROOT}"
  rm -rf "${dest}"
  mkdir -p "${dest}"
  tar -xzf "${tmp}/${archive}" -C "${dest}"

  link_src="${dest}/${RELEASE_TARBALL_ENTRY}"
  if [[ ! -e "${link_src}" ]]; then
    # Common packaging variants: nested top-level dir or bin/
    if [[ -e "${dest}/bin/${CLI_NAME}" ]]; then
      link_src="${dest}/bin/${CLI_NAME}"
    else
      local nested
      nested="$(find "${dest}" -maxdepth 2 -type f -name "${CLI_NAME}" 2>/dev/null | head -n1 || true)"
      if [[ -n "${nested}" ]]; then
        link_src="${nested}"
      else
        die "unpacked archive has no '${RELEASE_TARBALL_ENTRY}' entry (set RELEASE_TARBALL_ENTRY to match the private release layout)"
      fi
    fi
  fi
  chmod +x "${link_src}" || true

  info "Linking ${link_dst}"
  mkdir -p "${BIN_DIR}"
  ln -sfn "${link_src}" "${link_dst}"

  if [[ ":${PATH}:" != *":${BIN_DIR}:"* ]]; then
    warn "${BIN_DIR} is not on PATH — add it, e.g. export PATH=\"${BIN_DIR}:\$PATH\""
  fi

  log "Installed ${CLI_NAME} -> ${link_src}"
}

setup_kokoro() {
  info "Setting up Kokoro TTS (${KOKORO_VENV}, ${KOKORO_MODELS})"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] python3.12 -m venv ${KOKORO_VENV}"
    log "[dry-run] ${KOKORO_VENV}/bin/pip install -U pip kokoro-onnx"
    log "[dry-run] download ${KOKORO_MODEL_BASE_URL}/${KOKORO_ONNX}"
    log "[dry-run] download ${KOKORO_MODEL_BASE_URL}/${KOKORO_VOICES}"
    return 0
  fi

  mkdir -p "${COFISAMPLE_DATA}" "${KOKORO_MODELS}"
  if [[ ! -x "${KOKORO_VENV}/bin/python" ]]; then
    python3.12 -m venv "${KOKORO_VENV}"
  fi
  # shellcheck disable=SC1091
  "${KOKORO_VENV}/bin/pip" install -U pip
  "${KOKORO_VENV}/bin/pip" install -U kokoro-onnx

  if [[ ! -f "${KOKORO_MODELS}/${KOKORO_ONNX}" ]]; then
    curl -fsSL "${KOKORO_MODEL_BASE_URL}/${KOKORO_ONNX}" -o "${KOKORO_MODELS}/${KOKORO_ONNX}"
  fi
  if [[ ! -f "${KOKORO_MODELS}/${KOKORO_VOICES}" ]]; then
    curl -fsSL "${KOKORO_MODEL_BASE_URL}/${KOKORO_VOICES}" -o "${KOKORO_MODELS}/${KOKORO_VOICES}"
  fi
  log "Kokoro ready: models in ${KOKORO_MODELS}"
}

setup_playwright() {
  info "Installing Playwright Chromium"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] npx --yes playwright install chromium"
    return 0
  fi
  npx --yes playwright install chromium
}

do_uninstall() {
  info "Uninstalling ${PRODUCT_NAME}"
  local link="${BIN_DIR}/${CLI_NAME}"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] remove symlink ${link}"
    log "[dry-run] remove install root ${INSTALL_ROOT}"
    log "[dry-run] leave ${COFISAMPLE_DATA} (Kokoro venv/models) in place — delete manually if desired"
    return 0
  fi
  if [[ -L "${link}" || -e "${link}" ]]; then
    rm -f "${link}"
    log "Removed ${link}"
  else
    log "No symlink at ${link}"
  fi
  if [[ -d "${INSTALL_ROOT}" ]]; then
    rm -rf "${INSTALL_ROOT}"
    log "Removed ${INSTALL_ROOT}"
  fi
  log "Left ${COFISAMPLE_DATA} untouched (venv/models). Remove it manually if you want a full cleanup."
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
if [[ "${DO_UNINSTALL}" -eq 1 ]]; then
  do_uninstall
  exit 0
fi

check_prereqs

VERSION=""
if ! VERSION="$(resolve_version)"; then
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    warn "no GitHub Release found on ${REPO} yet — a real install would fail here"
    log "[dry-run] would download ${RELEASE_ASSET_PREFIX}-<version>.tar.gz and ${CHECKSUMS_FILE}"
    log "[dry-run] would unpack to ${INSTALL_ROOT}/<version> and symlink ${BIN_DIR}/${CLI_NAME}"
    if [[ "${WITH_PLAYWRIGHT}" -eq 1 ]]; then
      setup_playwright
    fi
    if [[ "${WITH_KOKORO}" -eq 1 ]]; then
      setup_kokoro
    fi
    info "Dry-run complete (no release published yet)"
    exit 0
  fi
  die "no GitHub Release found on ${REPO}. Publish ${RELEASE_ASSET_PREFIX}-<version>.tar.gz and ${CHECKSUMS_FILE}, then re-run."
fi

install_release "${VERSION}"

if [[ "${WITH_PLAYWRIGHT}" -eq 1 ]]; then
  setup_playwright
fi

if [[ "${WITH_KOKORO}" -eq 1 ]]; then
  setup_kokoro
fi

if [[ "${DRY_RUN}" -eq 1 ]]; then
  info "Dry-run complete"
else
  info "Done. Try: ${CLI_NAME} doctor"
fi
