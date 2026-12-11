#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_SDK_ROOT:-$HOME/ipa-development/AndroidToolchain/sdk}"
export JAVA_HOME="${JAVA_HOME:-$HOME/ipa-development/AndroidToolchain/jdk}"
export PATH="$JAVA_HOME/bin:$PATH"
tools="$sdk/build-tools/35.0.0"
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
gradle="${GRADLE_BIN:-$HOME/ipa-development/AndroidToolchain/gradle-8.11.1/bin/gradle}"
test -x "$gradle"
if [[ -n ${APK_KEYSTORE:-} ]]; then
  abi="${APK_ABI:-arm64-v8a}"
  [[ "$abi" == arm64-v8a && -z ${QA_CA_CERT:-} && -z ${APK_INTERNAL_DEBUG:-} ]] || { echo 'Release signing requires arm64-v8a without QA trust configuration' >&2; exit 2; }
else
  abi="${APK_ABI:-x86_64}"
fi
[[ "$abi" == arm64-v8a || "$abi" == x86_64 ]]
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
dist="${WEB_DIST:-../web/dist}"
test -s "$dist/index.html"
mkdir -p "$work/assets" build
sed 's/ package="top.sushuheng.seekdeck"//' AndroidManifest.xml > "$work/AndroidManifest.xml"
cp -r res "$work/res"
for n in {1..4}; do
  cp "../ios/Sources/SeekDeck/ResumeStickers/resume-$n.png" "$work/res/drawable-nodpi/resume_$n.png"
done
if [[ -n ${QA_CA_CERT:-} ]]; then
  test -f "$QA_CA_CERT"
  mkdir -p "$work/res/"{raw,xml}
  cp "$QA_CA_CERT" "$work/res/raw/qa_ca.pem"
  cat >"$work/res/xml/qa_network.xml" <<'XML'
<network-security-config><debug-overrides><trust-anchors><certificates src="@raw/qa_ca"/></trust-anchors></debug-overrides></network-security-config>
XML
  sed -i 's|<application |<application android:networkSecurityConfig="@xml/qa_network" android:debuggable="true" |' "$work/AndroidManifest.xml"
fi
if [[ -n ${QA_VERSION_CODE:-} && ( -n ${QA_CA_CERT:-} || -n ${APK_INTERNAL_DEBUG:-} ) ]]; then
  [[ "$QA_VERSION_CODE" =~ ^[1-9][0-9]{0,5}$ ]]
  sed -i "s/android:versionCode=\"[0-9][0-9]*\"/android:versionCode=\"$QA_VERSION_CODE\"/" "$work/AndroidManifest.xml"
fi
cp -r "$dist/." "$work/assets/"
cp bridge.js "$work/assets/android-bridge.js"
python3 - "$work/assets/index.html" <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); text=p.read_text()
assert text.count('<head>')==1
p.write_text(text.replace('<head>','<head><script src="/android-bridge.js"></script>',1))
PY
debug=false
if [[ -n ${QA_CA_CERT:-} || -n ${APK_INTERNAL_DEBUG:-} ]]; then debug=true; fi
"$gradle" --no-daemon --console=plain -PapkDebug="$debug" -PapkAbi="$abi" -PapkStaging="$work" -PapkBuildDir="$work/gradle-build" assembleRelease
unsigned="$(find "$work/gradle-build/outputs/apk/release" -maxdepth 1 -name '*-unsigned.apk' -print)"
test -f "$unsigned"
python3 - "$unsigned" "$abi" <<'VERIFY'
import sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z: 
    names=z.namelist()
    native={n.split('/')[1] for n in names if n.startswith('lib/') and n.endswith('.so')}
    if native!={sys.argv[2]}: raise SystemExit('Unexpected APK ABI set: '+repr(native))
    if not any('ocr' in n.lower() and n.startswith('lib/') for n in names): raise SystemExit('OCR native library missing')
VERIFY
"$tools/zipalign" -f -P 16 4 "$unsigned" "$work/aligned.apk"
if [[ -z ${APK_KEYSTORE:-} ]]; then
  key="$HOME/.android/shuheng-chat-local-test.jks"
  mkdir -p "$(dirname "$key")"
  [[ -f "$key" ]] || keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias androiddebugkey -dname 'CN=ShuHeng Chat Local Test' -keyalg RSA -keysize 2048 -validity 365
  export APK_STORE_PASSWORD=android
  alias=androiddebugkey; name=ShuHengChat-Android-internal-$abi.apk
  if [[ "$debug" == true ]]; then name=ShuHengChat-Android-qa-$abi.apk; fi
else
  key="$APK_KEYSTORE"; alias="${APK_KEY_ALIAS:?}"; name=ShuHengChat-Android-$abi.apk
fi
"$tools/apksigner" sign --ks "$key" --ks-key-alias "$alias" --ks-pass env:APK_STORE_PASSWORD --out "build/$name" "$work/aligned.apk"
"$tools/apksigner" verify --verbose "build/$name"
sha256sum "build/$name"
