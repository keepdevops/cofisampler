#!/usr/bin/env bash
# cofisampler public installer — fetches release binaries only (no source).
# Packaging contract (private keepdevops/cofisampler release):
#   asset  cofisampler-<version>.tar.gz   tag  v<version>
#   SHA256SUMS line: <sha256>  cofisampler-<version>.tar.gz
#   tarball top-level dir: cofisampler-<version>/
#   unpack --strip-components=1 into ~/.cofisampler/<version>/
#   entry  ~/.cofisampler/<version>/scripts/cofisample
#   current  ~/.cofisampler/current -> ~/.cofisampler/<version>
#   PATH     ~/.local/bin/cofisample -> ~/.cofisampler/current/scripts/cofisample
#   never symlink cli.mjs
set -euo pipefail

# ---------------------------------------------------------------------------
# Configurable release layout
# ---------------------------------------------------------------------------
INSTALLER_VERSION="0.2.0"
PRODUCT_NAME="cofisampler"
CLI_NAME="cofisample"                          # symlink / binary entry name
RELEASE_ASSET_PREFIX="cofisampler"             # asset: ${PREFIX}-${VERSION}.tar.gz
RELEASE_TOP_DIR_PREFIX="cofisampler"           # tarball top-level: ${PREFIX}-${VERSION}/
RELEASE_ENTRY="scripts/cofisample"             # path after strip-components=1
CHECKSUMS_FILE="SHA256SUMS"
INSTALL_ROOT="${COFISAMPLER_HOME:-${HOME}/.cofisampler}"
BIN_DIR="${COFISAMPLER_BIN:-${HOME}/.local/bin}"
COFISAMPLE_DATA="${COFISAMPLE_HOME:-${HOME}/.cofisample}"  # venv + models (note spelling)
KOKORO_VENV="${COFISAMPLE_DATA}/venv"          # short path required
KOKORO_MODELS="${COFISAMPLE_DATA}/models"
KOKORO_MODEL_BASE_URL="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
KOKORO_ONNX="kokoro-v1.0.onnx"
KOKORO_VOICES="voices-v1.0.bin"
DEFAULT_REPO="keepdevops/cofisampler"
REPO="${COFISAMPLER_REPO:-${DEFAULT_REPO}}"
GITHUB_API="${GITHUB_API:-https://api.github.com}"
GITHUB_HOST="${GITHUB_HOST:-https://github.com}"
NODE_MIN_MAJOR=22
PYTHON_MIN_MINOR=10                            # python3 >= 3.10; python3.12 preferred

# ---------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------
DRY_RUN=0
WITH_KOKORO=0
SKIP_PLAYWRIGHT=0
DO_UNINSTALL=0
SHOW_VERSION=0
REQUESTED_VERSION=""
PYTHON_BIN=""

usage() {
  cat <<EOF
${PRODUCT_NAME} installer ${INSTALLER_VERSION}

Usage: $(basename "$0") [options]

Options:
  --version [X.Y.Z]   Print installer version, or install release X.Y.Z
  --with-kokoro       Create ~/.cofisample/venv and download Kokoro TTS models
  --skip-playwright   Skip: npx playwright install chromium
  --uninstall         Remove installed versions, current, and the ${CLI_NAME} symlink
  --dry-run           Print actions without changing the system
  -h, --help          Show this help

Chromium is installed by default (npm install --omit=dev, then
npx playwright install chromium) inside the install dir.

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
    --skip-playwright)
      SKIP_PLAYWRIGHT=1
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

sha256_check() {
  local sums="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "${sums}"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c "${sums}"
  else
    die "need sha256sum or shasum (SHA-256) to verify ${CHECKSUMS_FILE}"
  fi
}

node_major() {
  local raw ver
  raw="$(node -v 2>/dev/null || true)"
  ver="${raw#v}"
  printf '%s\n' "${ver%%.*}"
}

python_version_ok() {
  local bin="$1"
  local major minor
  major="$("${bin}" -c 'import sys; print(sys.version_info[0])' 2>/dev/null || true)"
  minor="$("${bin}" -c 'import sys; print(sys.version_info[1])' 2>/dev/null || true)"
  [[ "${major}" == "3" && "${minor}" -ge "${PYTHON_MIN_MINOR}" ]]
}

find_python() {
  if command -v python3.12 >/dev/null 2>&1 && python_version_ok python3.12; then
    PYTHON_BIN="python3.12"
    return 0
  fi
  if command -v python3 >/dev/null 2>&1 && python_version_ok python3; then
    PYTHON_BIN="python3"
    return 0
  fi
  die "Python 3.12 or python3 >= 3.10 is required for --with-kokoro"
}

ffmpeg_has_libx264() {
  ffmpeg -hide_banner -encoders 2>/dev/null | grep -E '[[:space:]]libx264([[:space:]]|$)' >/dev/null
}

check_prereqs() {
  local major
  info "Checking prerequisites"
  need_cmd curl
  need_cmd tar
  need_cmd node
  need_cmd npm
  need_cmd ffmpeg
  need_cmd ffprobe
  if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
    die "need sha256sum or shasum (SHA-256) on PATH"
  fi

  major="$(node_major)"
  if [[ -z "${major}" || ! "${major}" =~ ^[0-9]+$ || "${major}" -lt "${NODE_MIN_MAJOR}" ]]; then
    die "Node.js >= ${NODE_MIN_MAJOR} is required (found $(node -v 2>/dev/null || echo none))"
  fi

  if ! ffmpeg_has_libx264; then
    die "ffmpeg must include the libx264 encoder"
  fi

  if [[ "${WITH_KOKORO}" -eq 1 ]]; then
    find_python
  fi

  log "  node:    $(command -v node) ($(node -v 2>/dev/null || true))"
  log "  ffmpeg:  $(command -v ffmpeg) (libx264 ok)"
  log "  ffprobe: $(command -v ffprobe)"
  if [[ "${WITH_KOKORO}" -eq 1 ]]; then
    log "  python:  ${PYTHON_BIN} ($("${PYTHON_BIN}" -V 2>/dev/null || true))"
  fi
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
  local filtered
  local escaped
  escaped="$(printf '%s' "${archive}" | sed 's/\./\\./g')"
  (
    cd "${dir}"
    filtered="$(mktemp)"
    # Contract: SHA256SUMS lines read "<sha256>  <archive>"
    if ! grep -E "[[:space:]](\\./)?${escaped}\$" "${sums}" >"${filtered}"; then
      rm -f "${filtered}"
      die "${sums} has no line for ${archive}"
    fi
    sha256_check "${filtered}"
    rm -f "${filtered}"
  )
}

post_install() {
  local dest="$1"
  info "Installing npm dependencies in ${dest}"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] (cd ${dest} && npm install --omit=dev)"
  else
    if [[ ! -f "${dest}/package.json" ]]; then
      die "install dir ${dest} has no package.json (release layout mismatch)"
    fi
    (
      cd "${dest}"
      npm install --omit=dev
    )
  fi

  if [[ "${SKIP_PLAYWRIGHT}" -eq 1 ]]; then
    info "Skipping Playwright Chromium (--skip-playwright)"
    return 0
  fi

  info "Installing Playwright Chromium"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] (cd ${dest} && npx playwright install chromium)"
    return 0
  fi
  (
    cd "${dest}"
    npx playwright install chromium
  )
}

install_release() {
  local version="$1"
  local archive sums_name tmp dest current_link entry bin_link
  archive="${RELEASE_ASSET_PREFIX}-${version}.tar.gz"
  sums_name="${CHECKSUMS_FILE}"
  dest="${INSTALL_ROOT}/${version}"
  current_link="${INSTALL_ROOT}/current"
  entry="${dest}/${RELEASE_ENTRY}"
  bin_link="${BIN_DIR}/${CLI_NAME}"

  info "Installing ${PRODUCT_NAME} v${version} from ${REPO}"

  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] download $(asset_url "${version}" "${archive}")"
    log "[dry-run] download $(asset_url "${version}" "${sums_name}")"
    log "[dry-run] verify sha256 of ${archive} via ${sums_name}"
    log "[dry-run] mkdir -p ${dest}"
    log "[dry-run] tar -xzf ${archive} -C ${dest} --strip-components=1"
    log "[dry-run] expect ${RELEASE_TOP_DIR_PREFIX}-${version}/ in the archive; entry ${entry}"
    log "[dry-run] ln -sfn ${dest} ${current_link}"
    log "[dry-run] ln -sfn ${current_link}/${RELEASE_ENTRY} ${bin_link}"
    post_install "${dest}"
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

  info "Unpacking to ${dest} (strip ${RELEASE_TOP_DIR_PREFIX}-${version}/)"
  mkdir -p "${INSTALL_ROOT}"
  rm -rf "${dest}"
  mkdir -p "${dest}"
  tar -xzf "${tmp}/${archive}" -C "${dest}" --strip-components=1

  if [[ ! -e "${entry}" ]]; then
    die "unpacked archive has no '${RELEASE_ENTRY}' (expected ~/.cofisampler/${version}/${RELEASE_ENTRY})"
  fi
  if [[ "${entry}" == *cli.mjs ]]; then
    die "refusing to install cli.mjs as the CLI entry"
  fi
  chmod +x "${entry}" || true

  info "Linking ${current_link} -> ${dest}"
  ln -sfn "${dest}" "${current_link}"

  info "Linking ${bin_link}"
  mkdir -p "${BIN_DIR}"
  ln -sfn "${current_link}/${RELEASE_ENTRY}" "${bin_link}"

  if [[ ":${PATH}:" != *":${BIN_DIR}:"* ]]; then
    warn "${BIN_DIR} is not on PATH — add it, e.g. export PATH=\"${BIN_DIR}:\$PATH\""
  fi

  log "Installed ${CLI_NAME} -> ${current_link}/${RELEASE_ENTRY}"
  post_install "${dest}"
}

setup_kokoro() {
  local dest="$1"
  local req
  info "Setting up Kokoro TTS (${KOKORO_VENV}, ${KOKORO_MODELS})"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] ${PYTHON_BIN:-python3.12} -m venv ${KOKORO_VENV}"
    log "[dry-run] ${KOKORO_VENV}/bin/pip install -r ${dest}/requirements.txt"
    log "[dry-run] download ${KOKORO_MODEL_BASE_URL}/${KOKORO_ONNX}"
    log "[dry-run] download ${KOKORO_MODEL_BASE_URL}/${KOKORO_VOICES}"
    return 0
  fi

  req="${dest}/requirements.txt"
  if [[ ! -f "${req}" ]]; then
    die "Kokoro setup needs ${req} from the release tarball"
  fi

  mkdir -p "${COFISAMPLE_DATA}" "${KOKORO_MODELS}"
  if [[ ! -x "${KOKORO_VENV}/bin/python" ]]; then
    "${PYTHON_BIN}" -m venv "${KOKORO_VENV}"
  fi
  "${KOKORO_VENV}/bin/pip" install -U pip
  "${KOKORO_VENV}/bin/pip" install -r "${req}"

  if [[ ! -f "${KOKORO_MODELS}/${KOKORO_ONNX}" ]]; then
    curl -fsSL "${KOKORO_MODEL_BASE_URL}/${KOKORO_ONNX}" -o "${KOKORO_MODELS}/${KOKORO_ONNX}"
  fi
  if [[ ! -f "${KOKORO_MODELS}/${KOKORO_VOICES}" ]]; then
    curl -fsSL "${KOKORO_MODEL_BASE_URL}/${KOKORO_VOICES}" -o "${KOKORO_MODELS}/${KOKORO_VOICES}"
  fi
  log "Kokoro ready: models in ${KOKORO_MODELS}"
}

do_uninstall() {
  info "Uninstalling ${PRODUCT_NAME}"
  local link="${BIN_DIR}/${CLI_NAME}"
  local current_link="${INSTALL_ROOT}/current"
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    log "[dry-run] remove symlink ${link}"
    log "[dry-run] remove symlink ${current_link}"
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
  if [[ -L "${current_link}" || -e "${current_link}" ]]; then
    rm -f "${current_link}"
    log "Removed ${current_link}"
  fi
  if [[ -d "${INSTALL_ROOT}" ]]; then
    rm -rf "${INSTALL_ROOT}"
    log "Removed ${INSTALL_ROOT}"
  fi
  log "Left ${COFISAMPLE_DATA} untouched (venv/models). Remove it manually if you want a full cleanup."
}

dry_run_without_release() {
  local placeholder="${INSTALL_ROOT}/<version>"
  warn "no GitHub Release found on ${REPO} yet — a real install would fail here"
  log "[dry-run] would download ${RELEASE_ASSET_PREFIX}-<version>.tar.gz and ${CHECKSUMS_FILE}"
  log "[dry-run] tar --strip-components=1 into ${placeholder}"
  log "[dry-run] ln -sfn ${placeholder} ${INSTALL_ROOT}/current"
  log "[dry-run] ln -sfn ${INSTALL_ROOT}/current/${RELEASE_ENTRY} ${BIN_DIR}/${CLI_NAME}"
  post_install "${placeholder}"
  if [[ "${WITH_KOKORO}" -eq 1 ]]; then
    setup_kokoro "${placeholder}"
  fi
  info "Dry-run complete (no release published yet)"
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
    dry_run_without_release
    exit 0
  fi
  die "no GitHub Release found on ${REPO}. Publish ${RELEASE_ASSET_PREFIX}-<version>.tar.gz and ${CHECKSUMS_FILE}, then re-run."
fi

install_release "${VERSION}"

if [[ "${WITH_KOKORO}" -eq 1 ]]; then
  setup_kokoro "${INSTALL_ROOT}/${VERSION}"
fi

if [[ "${DRY_RUN}" -eq 1 ]]; then
  info "Dry-run complete"
else
  info "Done. Try: ${CLI_NAME} doctor"
fi
