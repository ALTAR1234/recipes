#!/bin/sh
# Run on a Mac from this folder:  sh build-mac.sh
# Makes dist/Recipes-1.0.0-arm64.dmg (Apple Silicon) and dist/Recipes-1.0.0.dmg (Intel).
set -e
cd "$(dirname "$0")"
npm ci
npm run dist:mac
open dist
