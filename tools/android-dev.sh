#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
action="${1:-setup}"
case "$action" in
    setup|build|run) ;;
    *) printf 'Usage: %s [setup|build|run]\n' "$0" >&2; exit 2 ;;
esac
if [[ "$(uname -s):$(uname -m)" != Darwin:arm64 ]]; then
    printf 'This script installs Android tooling for Apple Silicon macOS.\n' >&2
    exit 2
fi

work="$root/.android-dev"
export ANDROID_HOME="$work/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_USER_HOME="$work/user"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
export GRADLE_USER_HOME="$work/gradle-home"
export JAVA_HOME="$work/jdk/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"

device="Sunfall_API_35"
image="system-images;android-35;default;arm64-v8a"
sdk_tools="$ANDROID_HOME/cmdline-tools/latest"
gradle="$work/gradle-8.9/bin/gradle"
adb="$ANDROID_HOME/platform-tools/adb"
emulator="$ANDROID_HOME/emulator/emulator"
scratch_root="${TMPDIR:-/tmp}"
scratch="$(mktemp -d "${scratch_root%/}/sunfall-android.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT

download() {
    local url="$1" destination="$2" status
    if curl --fail --location --show-error --silent --connect-timeout 15 --retry 1 \
        --output "$destination" "$url"; then
        return
    else
        status=$?
    fi
    case "$status" in
        5|6|7)
            printf 'The installer cannot reach %s from this shell. Check DNS and outbound HTTPS access.\n' "$url" >&2
            ;;
        *)
            printf 'Download failed for %s (curl exit %s).\n' "$url" "$status" >&2
            ;;
    esac
    return "$status"
}

verify() {
    printf '%s  %s\n' "$1" "$2" | shasum -a 256 --check
}

if [[ ! -x "$sdk_tools/bin/sdkmanager" ]]; then
    archive="$scratch/android-tools.zip"
    printf 'Downloading Android SDK command-line tools…\n'
    download https://dl.google.com/android/repository/commandlinetools-mac_arm64-15859902_latest.zip "$archive"
    verify 835b62a26162b229b441d1f6d4680383815a270809eb33522c0d480fa5002c4e "$archive"
    unzip -q "$archive" -d "$scratch/android-tools"
    mkdir -p "$ANDROID_HOME/cmdline-tools"
    mv "$scratch/android-tools/cmdline-tools" "$sdk_tools"
fi

if [[ ! -x "$JAVA_HOME/bin/java" ]]; then
    jdk_url=https://aka.ms/download-jdk/microsoft-jdk-21.0.13.1-macos-aarch64.tar.gz
    printf 'Downloading JDK 21…\n'
    download "$jdk_url" "$scratch/jdk.tar.gz"
    download "$jdk_url.sha256sum.txt" "$scratch/jdk.sha256"
    verify "$(awk 'NR == 1 { print $1 }' "$scratch/jdk.sha256")" "$scratch/jdk.tar.gz"
    printf 'Extracting JDK 21…\n'
    mkdir -p "$scratch/jdk-extracted"
    tar -xzf "$scratch/jdk.tar.gz" -C "$scratch/jdk-extracted"
    java_bin="$(find "$scratch/jdk-extracted" -path '*/Contents/Home/bin/java' -type f -print -quit)"
    if [[ ! -x "$java_bin" ]]; then
        printf 'The verified JDK archive did not contain an executable Contents/Home/bin/java.\n' >&2
        exit 1
    fi
    mkdir -p "$work"
    mv "${java_bin%/Contents/Home/bin/java}" "$work/jdk"
    "$JAVA_HOME/bin/java" -version
fi

mkdir -p "$ANDROID_AVD_HOME"
if [[ ! -x "$emulator" || ! -x "$adb" ||
      ! -f "$ANDROID_HOME/platforms/android-35/android.jar" ||
      ! -d "$ANDROID_HOME/build-tools/34.0.0" ||
      ! -f "$ANDROID_HOME/system-images/android-35/default/arm64-v8a/system.img" ]]; then
    "$sdk_tools/bin/sdkmanager" --licenses
    "$sdk_tools/bin/sdkmanager" --install emulator platform-tools 'platforms;android-35' 'build-tools;34.0.0' "$image"
fi

if [[ ! -f "$ANDROID_AVD_HOME/$device.ini" ]]; then
    printf 'no\n' | "$sdk_tools/bin/avdmanager" create avd --name "$device" --package "$image" --device pixel_8
fi

if [[ "$action" == setup ]]; then
    "$emulator" -list-avds
    printf 'Run %s run to build and launch Sunfall Companion.\n' "$0"
    exit 0
fi

if [[ ! -x "$gradle" ]]; then
    archive="$scratch/gradle.zip"
    printf 'Downloading Gradle 8.9…\n'
    download https://services.gradle.org/distributions/gradle-8.9-bin.zip "$archive"
    verify d725d707bfabd4dfdc958c624003b3c80accc03f7037b5122c4b1d0ef15cecab "$archive"
    unzip -q "$archive" -d "$scratch"
    mv "$scratch/gradle-8.9" "$work/"
fi

python3 tools/build_catalog.py
"$gradle" :app:assembleDebug
apk="$root/app/build/outputs/apk/debug/app-debug.apk"
if [[ "$action" == build ]]; then
    printf '%s\n' "$apk"
    exit 0
fi

serial="emulator-5580"
"$adb" start-server
if "$adb" -s "$serial" get-state >/dev/null 2>&1; then
    running="$("$adb" -s "$serial" emu avd name | head -n 1 | tr -d '\r')"
    if [[ "$running" != "$device" ]]; then
        printf 'Emulator port 5580 is already occupied by %s.\n' "$running" >&2
        exit 1
    fi
else
    "$emulator" -avd "$device" -port 5580 >"$work/emulator.log" 2>&1 &
fi

for ((attempt=0; attempt<120; attempt++)); do
    booted="$("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" || true
    if [[ "$booted" == 1 ]]; then
        "$adb" -s "$serial" install -r "$apk"
        "$adb" -s "$serial" shell am start -n org.sunfall.companion/.MainActivity
        exit 0
    fi
    sleep 2
done
printf 'The emulator did not finish booting. See %s/emulator.log.\n' "$work" >&2
exit 1
