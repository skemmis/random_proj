#!/bin/bash
# Double-click this file in Finder to start the mixer and open it in your browser.
# Close the window that appears (or press Ctrl+C in it) to stop the mixer.
cd "$(dirname "$0")" || exit 1
# Tools placed in mixer/vendor/bin (node, ffmpeg, ffprobe) are used first, so nothing has to be installed system-wide.
export PATH="$PWD/vendor/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display dialog "The mixer needs Node.js, which is not installed yet. Click OK to open the download page, install it, then double-click Start Mixer again." buttons {"OK"} default button 1' >/dev/null 2>&1
  open "https://nodejs.org/en/download"
  exit 1
fi
if ! command -v ffmpeg >/dev/null 2>&1; then
  osascript -e 'display dialog "The mixer needs ffmpeg, which was not found. Install it (for example with Homebrew: brew install ffmpeg) and try again." buttons {"OK"} default button 1' >/dev/null 2>&1
  exit 1
fi

# Where the videos are: MIXER_MEDIA if set, else the usual folder, else mixer/media.
MEDIA="${MIXER_MEDIA:-}"
if [ -z "$MEDIA" ]; then
  for d in "$HOME/Documents/acid party/media" "$HOME/Documents/acid party"; do
    if [ -d "$d" ]; then MEDIA="$d"; break; fi
  done
fi
PORT="${MIXER_PORT:-4777}"
URL="http://127.0.0.1:$PORT"

# If it is already running, just open the browser.
if curl -s -o /dev/null "$URL/api/config"; then
  open -a "Google Chrome" "$URL" 2>/dev/null || open "$URL"
  exit 0
fi

( sleep 1.5; open -a "Google Chrome" "$URL" 2>/dev/null || open "$URL" ) &
if [ -n "$MEDIA" ]; then exec node server/server.js --port "$PORT" --media "$MEDIA"
else exec node server/server.js --port "$PORT"; fi
