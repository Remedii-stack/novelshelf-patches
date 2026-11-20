# NovelShelf plugin fixes

The online patch channel for the NovelShelf app. `index.json` lists fixed plugins in the same shape as an LNReader plugin
index (id, name, site, lang, version, url, iconUrl); each `url` is relative to `index.json`.

The app reads `https://raw.githubusercontent.com/Remedii-stack/novelshelf-patches/main/index.json` on launch, every 6
hours, and when it returns to the foreground after 6 hours. A plugin listed here is installed when its `version` is
higher than the installed and upstream versions, so fixes reach the app without a new APK.

To publish a fix: bump `version` inside the plugin file and in `index.json`, then push to `main`.
This folder mirrors `www/patches` in the app repository.
