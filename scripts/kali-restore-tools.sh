#!/bin/bash
# Bruce Lab — no-sudo Kali toolset restore (ADDITIVE ONLY)
# Extracts missing packages into ~/.local/opt/kali-tools/root (merged, never wiped).
# Also installs: zsteg (gem --user). Python tools via apt debs (pip breaks on PEP 668/Python 3.14).
# Never runs: apt install, dpkg -P, rm on existing tool trees.
set -u

PREFIX="$HOME/.local/opt/kali-tools"
ROOT="$PREFIX/root"
DEBS="$PREFIX/debs"
PROFILE="$HOME/.profile"
MARKER="# bruce-lab forensics tools"
GEM_MARKER="# bruce-lab gem tools"
PD_MARKER="# bruce-lab pdtools"
PY_MARKER="# bruce-lab python packages"
LOG="$HOME/bruce-lab-restore.log"
APT_USER="$HOME/.local/opt/kali-apt"
APT_OPTS=(-o "Dir::State::Lists=$APT_USER/lists" -o "Dir::Cache=$APT_USER/cache")

mkdir -p "$ROOT" "$DEBS" "$APT_USER/lists/partial" "$APT_USER/cache/archives/partial"
exec > >(tee -a "$LOG") 2>&1

echo "=== Bruce Lab toolset restore: $(date -Iseconds) ==="
echo "PREFIX=$PREFIX (existing trees are merged into, never deleted)"

# --- helpers ---
fetch() {
  local pkg="$1"
  cd "$DEBS" || return 1
  if apt-get "${APT_OPTS[@]}" download "$pkg" 2>&1 | tail -1; then
    local deb
    for deb in ${pkg}_*.deb; do
      [ -e "$deb" ] || continue
      dpkg-deb -x "$deb" "$ROOT" && echo "extracted $deb" && return 0
    done
  fi
  echo "WARN: $pkg unavailable"
  return 1
}

# --- 0. refresh user-scope apt lists (fixes stale-pool 404s, no sudo) ---
echo "--- refreshing apt lists..."
apt-get "${APT_OPTS[@]}" update -qq 2>&1 | tail -2 || echo "WARN: apt update had warnings"

# --- 1. packages: only if verifying command missing ---
declare -A CHECK=(
  [binwalk]=binwalk [foremost]=foremost [scalpel]=scalpel
  [steghide]=steghide [libimage-exiftool-perl]=exiftool
  [imagemagick-7.q16]=magick-im7.q16 [dnsutils]=dig
  [python3-binwalk]=x-binwalk-pkg [python3-pwntools]=x-pwn-pkg
  [ropper]=ropper [gdb]=gdb [radare2]=radare2
  [libradare2-6.0.0t64]=x-r2-libs
  [libsource-highlight4t64]=x-sh-libs [libdebuginfod1t64]=x-di-libs
  [libmcrypt4]=x-mcrypt [libmhash2]=x-mhash
  [libzip5]=x-zip [libcapstone5]=x-capstone
  [libfftw3-double3]=x-fftw [liblqr-1-0]=x-lqr [libltdl7]=x-ltdl
  [libmagickcore-7.q16-10]=x-magickcore [libmagickwand-7.q16-10]=x-magickwand
  [python3-socks]=x-socks [python3-paramiko]=x-paramiko [python3-mako]=x-mako
  [python3-sortedcontainers]=x-sorted [python3-capstone]=x-cap-py
  [python3-unicorn]=x-unicorn [python3-filebytes]=x-filebytes
  [python3-ropgadget]=x-ropgadget [python3-psutil]=x-psutil
  [python3-pyelftools]=x-pyelftools [python3-serial]=x-serial
  [python3-intervaltree]=x-intervaltree
  [imagemagick-7-common]=x-im-common
)
# x-* markers mean "always fetch if not already extracted this session" — check file presence instead
for pkg in \
  binwalk foremost scalpel steghide libimage-exiftool-perl \
  imagemagick-7.q16 imagemagick-7-common dnsutils \
  python3-binwalk python3-pwntools ropper gdb radare2 \
  libradare2-6.0.0t64 libradare2-common \
  libsource-highlight4t64 libdebuginfod1t64 \
  libmcrypt4 libmhash2 libzip5 libcapstone5 \
  libfftw3-double3 liblqr-1-0 libltdl7 \
  libmagickcore-7.q16-10 libmagickwand-7.q16-10 libipt2 \
  python3-socks python3-paramiko python3-mako \
  python3-sortedcontainers python3-capstone python3-unicorn \
  python3-filebytes python3-ropgadget python3-psutil \
  python3-pyelftools python3-serial python3-intervaltree
do
  # skip if binary already on default PATH (system install)
  case "$pkg" in
    dnsutils) command -v dig >/dev/null 2>&1 && { echo "SKIP $pkg (system dig)"; continue; } ;;
    gdb) command -v gdb >/dev/null 2>&1 && [ "$(command -v gdb)" != "$ROOT/usr/bin/gdb" ] && { echo "SKIP $pkg (system gdb)"; continue; } ;;
  esac
  # skip if already extracted (deb present AND target exists for main payload)
  if ls "$DEBS/${pkg}"_*.deb >/dev/null 2>&1; then
    echo "SKIP $pkg (deb cached)"
    continue
  fi
  fetch "$pkg"
done

# always ensure critical ones even if deb cached (first run after wipe of ROOT)
for pkg in binwalk foremost scalpel steghide python3-binwalk python3-pwntools ropper; do
  if ls "$DEBS/${pkg}"_*.deb >/dev/null 2>&1; then
    for deb in "$DEBS/${pkg}"_*.deb; do
      dpkg-deb -x "$deb" "$ROOT" 2>/dev/null
    done
  fi
done

# --- 2. .profile hooks (idempotent) ---
if ! grep -qF "$MARKER" "$PROFILE" 2>/dev/null; then
  cat >> "$PROFILE" <<'EOF'

# bruce-lab forensics tools
export PATH="$HOME/.local/opt/kali-tools/root/usr/bin:$PATH"
export LD_LIBRARY_PATH="$HOME/.local/opt/kali-tools/root/usr/lib/x86_64-linux-gnu:$HOME/.local/opt/kali-tools/root/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export PERL5LIB="$HOME/.local/opt/kali-tools/root/usr/share/perl5${PERL5LIB:+:$PERL5LIB}"
EOF
  echo "Added forensics PATH/LD_LIBRARY_PATH hook"
else
  echo "Forensics hook present"
fi

GEM_BIN=$(ls -d "$HOME"/.local/share/gem/ruby/*/bin 2>/dev/null | head -1)
if [ -n "${GEM_BIN:-}" ]; then
  if ! grep -qF "$GEM_MARKER" "$PROFILE" 2>/dev/null; then
    printf '\n%s\nexport PATH="%s:$PATH"\n' "$GEM_MARKER" "$GEM_BIN" >> "$PROFILE"
    echo "Added gem bin PATH: $GEM_BIN"
  fi
  export PATH="$GEM_BIN:$PATH"
fi

if [ -d "$HOME/.local/pdtools" ] && ! grep -qF "$PD_MARKER" "$PROFILE" 2>/dev/null; then
  printf '\n%s\nexport PATH="$HOME/.local/pdtools:$PATH"\n' "$PD_MARKER" >> "$PROFILE"
  echo "Added pdtools PATH hook"
fi

if ! grep -qF "$PY_MARKER" "$PROFILE" 2>/dev/null; then
  cat >> "$PROFILE" <<EOF

$PY_MARKER
export PYTHONPATH="$ROOT/usr/lib/python3/dist-packages\${PYTHONPATH:+:\$PYTHONPATH}"
EOF
  echo "Added PYTHONPATH hook"
fi

# --- 3. convert wrapper (ImageMagick 7 dropped the convert name) ---
BIN="$ROOT/usr/bin"
if [ -x "$BIN/magick-im7.q16" ] && [ ! -e "$BIN/convert" ]; then
  cat > "$BIN/convert" <<'WRAP'
#!/bin/bash
HERE="$(cd "$(dirname "$0")" && pwd)"
export LD_LIBRARY_PATH="$HERE/../lib/x86_64-linux-gnu:$HERE/../lib:${LD_LIBRARY_PATH:-}"
exec "$HERE/magick-im7.q16" "$@"
WRAP
  chmod +x "$BIN/convert"
  echo "Created convert wrapper"
fi

# --- 4. config wrappers (foremost/scalpel look in /etc) ---
if [ -f "$ROOT/etc/foremost.conf" ] && [ -f "$BIN/foremost" ] && [ ! -f "$BIN/foremost.real" ]; then
  mv "$BIN/foremost" "$BIN/foremost.real"
  cat > "$BIN/foremost" <<EOF
#!/bin/bash
ROOT="$ROOT"
export LD_LIBRARY_PATH="\$ROOT/usr/lib/x86_64-linux-gnu:\$ROOT/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec "\$ROOT/usr/bin/foremost.real" -c "\$ROOT/etc/foremost.conf" "\$@"
EOF
  chmod +x "$BIN/foremost"
  echo "foremost config wrapper"
fi
if [ -f "$ROOT/etc/scalpel/scalpel.conf" ] && [ -f "$BIN/scalpel" ] && [ ! -f "$BIN/scalpel.real" ]; then
  mv "$BIN/scalpel" "$BIN/scalpel.real"
  cat > "$BIN/scalpel" <<EOF
#!/bin/bash
ROOT="$ROOT"
export LD_LIBRARY_PATH="\$ROOT/usr/lib/x86_64-linux-gnu:\$ROOT/lib/x86_64-linux-gnu\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec "\$ROOT/usr/bin/scalpel.real" -c "\$ROOT/etc/scalpel/scalpel.conf" "\$@"
EOF
  chmod +x "$BIN/scalpel"
  echo "scalpel config wrapper"
fi

# --- 5. zsteg (gem, user install) ---
if command -v zsteg >/dev/null 2>&1; then
  echo "SKIP zsteg"
else
  echo "--- gem install --user-install zsteg"
  gem install --user-install zsteg --no-document 2>&1 | tail -3 || echo "WARN: zsteg failed"
fi

cd "$HOME" || exit 0

# --- 6. smoke test in login shell ---
echo "=== smoke test (bash -li) ==="
bash -lic '
ok=0; miss=0; fail=0
check() {
  t="$1"
  command -v "$t" >/dev/null 2>&1 || { echo "MISS $t"; miss=$((miss+1)); return; }
  case "$t" in
    convert) out=$(convert -version 2>&1 | head -1) ;;
    zsteg) out=$(zsteg 2>&1 | head -1); [ -z "$out" ] && out=ok ;;
    ropper) out=$(timeout 5 ropper --version 2>&1 | head -1) ;;
    r2) out=$(timeout 5 r2 -H 2>&1 | head -1) ;;
    gdb) out=$(gdb --version 2>&1 | head -1) ;;
    binwalk) out=$(binwalk -h 2>&1 | head -1) ;;
    foremost) out=$(foremost 2>&1 | head -1); [ -z "$out" ] && out=ok ;;
    scalpel) out=$(scalpel 2>&1 | head -1) ;;
    steghide) out=$(steghide 2>&1 | head -1) ;;
    exiftool) out=$(exiftool -ver 2>&1 | head -1) ;;
    dig) out=$(dig -v 2>&1 | head -1) ;;
    *) out=$(timeout 5 "$t" --version 2>&1 | head -1); [ -z "$out" ] && out=$(timeout 5 "$t" -h 2>&1 | head -1) ;;
  esac
  if echo "$out" | grep -qiE "error while loading|No such file|Traceback|command not found|Couldn.t open configuration"; then
    echo "FAIL $t: $out"; fail=$((fail+1))
  else
    echo "OK $t"; ok=$((ok+1))
  fi
}
for t in convert zsteg ropper r2 gdb binwalk foremost scalpel steghide exiftool dig nuclei httpx nmap gobuster ffuf sqlmap hydra john hashcat masscan whatweb theHarvester amass subfinder dnsrecon tshark tcpdump strings; do
  check "$t"
done
if python3 -c "import pwn" 2>/dev/null; then echo "OK pwntools"; ok=$((ok+1)); else echo "MISS pwntools"; miss=$((miss+1)); fi
echo "SUMMARY ok=$ok miss=$miss fail=$fail"
' 2>/dev/null

echo "=== restore complete: $(date -Iseconds) ==="
echo "Log: $LOG"

