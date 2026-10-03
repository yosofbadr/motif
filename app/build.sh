#!/bin/zsh
# Builds app/build/Motif.app. With --install, also copies it to /Applications and opens it.
set -euo pipefail
cd "${0:A:h}"

swift build -c release --product Motif
app=build/Motif.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$(swift build -c release --show-bin-path)/Motif" "$app/Contents/MacOS/"
cp Support/Info.plist "$app/Contents/"
icon_log=$(xcrun actool Support/Motif.icon --compile "$app/Contents/Resources" --app-icon Motif \
  --platform macosx --minimum-deployment-target 26.0 \
  --output-partial-info-plist build/icon.plist --errors --warnings 2>&1) || {
  echo "$icon_log" >&2
  exit 1
}
# macOS ties folder permissions to the signature. An ad-hoc one changes with every build, so it asks again each time.
identity=${CODESIGN_IDENTITY:-$(security find-identity -v -p codesigning | awk '/Apple Development/ && !/CSSMERR/ { print $2; exit }')}
codesign --force --sign "${identity:--}" --options runtime "$app"
echo "Built $PWD/$app"

if [[ "${1:-}" == --install ]]; then
  installed=/Applications/Motif.app
  if [[ -e $installed && "$(defaults read "$installed/Contents/Info" CFBundleIdentifier)" != com.yosofbadr.motif ]]; then
    echo "$installed is a different app. Move it first." >&2
    exit 1
  fi
  osascript -e 'tell application id "com.yosofbadr.motif" to quit' 2>/dev/null || true
  rm -rf "$installed"
  cp -R "$app" /Applications/
  open "$installed"
fi
