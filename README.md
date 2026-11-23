# Sunfall Companion

An offline Android companion for the four Sunfall gamebooks. The first build uses a Java Android activity to run the bundled interface and combat engine in a local WebView. The books and the catalog generated from them stay local.

## Run on Apple Silicon

From the project directory, run:

```sh
bash tools/android-dev.sh run
```

The script installs the command-line SDK, JDK 21, and an ARM64 Android 15 virtual device under `.android-dev/`. It prompts for the Android SDK licences. It generates the catalog with `pdftotext`, builds the debug APK, then boots the virtual device and opens the app. `bash tools/android-dev.sh setup` creates the virtual device without building the app. `bash tools/android-dev.sh build` builds the APK without opening the emulator.

The APK is generated at `app/build/outputs/apk/debug/app-debug.apk`. The emulator uses stock AOSP, so GrapheneOS testing still requires the physical Pixel.

## Preview and test

Keep the four purchased PDFs in `books/`. Use Poppler's `pdftotext` to regenerate the catalog. To preview the same interface in a desktop browser, open http://127.0.0.1:8765 after starting the local server.

```sh
python3 tools/build_catalog.py
python3 -m http.server 8765 --bind 127.0.0.1 --directory app/src/main/assets
```

Run `bun test` after generating the catalog. Book 1 entry 74 is a starting point for manually checking the combat flow. Add Heart Seeker in Gear, set the reading position to Book 1 entry 74 in Journal, then open Combat.

## Current coverage

The prototype includes the hero sheet, four-book weapon and encounter lookup, dice and challenge rolls, and the core combat flow. During a fight, Undo and Redo restore saved state at each step, including recorded dice, passive effects, limited uses, and manual edits. The combat log shows the most recent steps.

The extracted catalogs are candidates and still need review. The engine automates a subset of the printed weapon abilities and general combat rules. Use the manual ability or state controls for encounter-specific mechanics and gear effects that still need implementation. Read the original entry when the app flags special rules.
