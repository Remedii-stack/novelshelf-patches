# NovelShelf plugin fixes

The online patch channel for the NovelShelf app. `index.json` lists fixed plugins in the same shape as an LNReader plugin
index (id, name, site, lang, version, url, iconUrl); each `url` is relative to `index.json`.

The app reads `https://raw.githubusercontent.com/Remedii-stack/novelshelf-patches/main/index.json` on launch, every 6
hours, and when it returns to the foreground after 6 hours. A plugin listed here is installed when its `version` is
higher than the installed and upstream versions, so fixes reach the app without a new APK.

To publish a fix: bump `version` inside the plugin file and in `index.json`, then push to `main`.
This folder mirrors `www/patches` in the app repository.

## Site scanner
`engines.js` holds the engines the app uses to read novel sites it finds by itself, and `sites.json` the addresses it
looks at (`skip` lists sites it must leave alone, for example because the owner asked). When `ENGINES_VERSION` is raised,
every source the scanner made uses the new engine. The engines follow the plugin templates of
[LNReader](https://github.com/LNReader/lnreader-plugins) (MIT).

## Versions of the app
`app.json` lists the versions of the app, newest first, with what is new and fixed in each. The app shows this in a pop-up when
the list has a newer version than its own, so the file is only replaced once the new APK can be downloaded.
