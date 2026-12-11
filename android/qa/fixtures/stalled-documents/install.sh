#!/usr/bin/env bash
# Installs a provider that stalls forever, on a disposable emulator only.
set -euo pipefail
serial="${1:?pass the disposable emulator serial}"
[[ "$serial" =~ ^emulator-[0-9]+$ ]] || { echo 'Refusing to install fixture outside an emulator' >&2; exit 2; }
here="$(cd "$(dirname "$0")" && pwd)"
toolchain="${QA_TOOLCHAIN:-$HOME/ipa-development/AndroidToolchain}"
sdk="${ANDROID_SDK_ROOT:-$toolchain/sdk}"
export JAVA_HOME="${JAVA_HOME:-$toolchain/jdk}"
export PATH="$JAVA_HOME/bin:$PATH"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
platform="$sdk/platforms/android-35/android.jar"
b="$sdk/build-tools/35.0.0"
"$b/aapt2" link -I "$platform" --manifest "$here/AndroidManifest.xml" -o "$work/base.apk"
mkdir "$work/classes"
javac --release 8 -cp "$platform" -d "$work/classes" "$here/StalledDocuments.java"
"$b/d8" --min-api 26 --output "$work" "$work/classes/com/example/shuhengqa/stalleddocs/StalledDocuments.class"
(cd "$work" && zip -q base.apk classes.dex)
"$b/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
# Reuse the intentionally non-production local QA keystore created by android/build-apk.sh.
"$b/apksigner" sign --ks "$HOME/.android/shuheng-chat-local-test.jks" --ks-key-alias androiddebugkey --ks-pass pass:android --out "$work/fixture.apk" "$work/aligned.apk"
"$sdk/platform-tools/adb" -s "$serial" install -r --no-incremental "$work/fixture.apk"
