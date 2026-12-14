# Recipes

A desktop recipe box for Windows (Electron). Recipes, photos and lists stay on this PC in
`%APPDATA%\Recipes\data.json`, with photos in `%APPDATA%\Recipes\images`.

- **Add recipes** by typing them in, or paste a recipe website (reads schema.org Recipe data) or a YouTube link
  (title, channel, thumbnail, the recipe in the description, or the cook's recipe page linked there).
- **Optional AI:** with your own Anthropic API key (Settings, kept in Windows secure storage), Claude Opus 5.5
  writes out ingredients and steps from a video description or a page without recipe data.
- **Search** by name, tag or ingredient; **What can I make?** from the ingredients you pick.
- **Ingredient pages**: recipes that use it, store search links, your favourite store and notes.
- **Cooking mode**: big text, tick-off ingredients and steps, screen stays on, several timers at once.
  Times in step text ("simmer 10 minutes", "bake for 1 hr 15 min") become one-tap timers.
- **Shopping list** from a recipe's ingredients; **backup** export/import (includes photos).

```
npm install
npm start                 # run
npm run dist              # NSIS installer in dist/
```

Test run (uses a throwaway data folder, saves screenshots to `screenshots/`):

```
RECIPES_DATA_DIR=<empty folder> RECIPES_TEST=tools/test.cjs npx electron .
```

## Mac

Best: on a Mac run `sh build-mac.sh`, or push to GitHub and run the **Mac build** workflow.

From Windows (no Mac needed): `npm run dist`, then build zips from Electron's official Mac runtime
(`@electron/get` downloads it to the Electron cache):

```
node tools/mac-zip.cjs <electron-v45.2.1-darwin-arm64.zip> dist/win-unpacked/resources/app.asar dist/Recipes-1.0.0-mac-AppleSilicon.zip
node tools/mac-zip.cjs <electron-v45.2.1-darwin-x64.zip>   dist/win-unpacked/resources/app.asar dist/Recipes-1.0.0-mac-Intel.zip
```

These are not signed, so on the Mac run the one Terminal line in tools/mac-readme.txt once.
