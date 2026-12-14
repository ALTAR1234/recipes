Recipes for Mac
===============

1. Double-click the zip (if it is not unzipped already). You get "Recipes".
2. Drag Recipes into your Applications folder.
3. This app is not from the App Store, so the Mac needs one extra step the first time.
   Open Terminal (press Cmd+Space, type Terminal, press Return), paste this line and press Return:

   xattr -cr /Applications/Recipes.app && codesign --force --deep --sign - /Applications/Recipes.app

4. Open Recipes from Applications or Launchpad.

Your recipes are saved on this Mac in ~/Library/Application Support/Recipes.
To move recipes from a Windows PC: on the PC choose Settings > Save a backup,
send the file over, then on the Mac choose Settings > Restore a backup.
