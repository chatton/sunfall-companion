# Sunfall Companion

An offline Android companion for the four Sunfall gamebooks. A Java Android activity runs the bundled interface and combat engine in a local WebView. Local builds use the PDFs in `books/`. GitHub Actions fetches its own copies from private S3 storage.

## Run on Apple Silicon

From the project directory, run:

```sh
bash tools/android-dev.sh run
```

The script installs the command-line SDK, JDK 21, and an ARM64 Android 15 virtual device under `.android-dev/`. It prompts for the Android SDK licences. It generates the catalog and offline gamebooks, builds the debug APK, then boots the virtual device and opens the app. `bash tools/android-dev.sh setup` creates the virtual device without building the app. `bash tools/android-dev.sh build` builds the APK without opening the emulator.

The APK is generated at `app/build/outputs/apk/debug/app-debug.apk`. The emulator uses stock AOSP, so GrapheneOS testing still requires the physical Pixel.

## Preview and test

Keep the four purchased v1.0 PDFs in `books/`. The build uses Poppler's `pdftotext`, `pdftohtml`, and `pdftoppm` to generate the catalog, linked gamebook text, and illustrated opening pages. Those generated book assets are bundled in the local APK. To preview the same interface in a desktop browser, open http://127.0.0.1:8765 after starting the local server.

```sh
python3 tools/build_catalog.py
python3 -m http.server 8765 --bind 127.0.0.1 --directory app/src/main/assets
```

Run `bun test` after generating the catalog. Book 1 entry 74 is a starting point for manually checking the combat flow. Add Heart Seeker in Gear, set the reading position to Book 1 entry 74 in Journal, then open Combat.

Open **Game** to read the four books offline. Tap a printed choice or section number, or use **Book**, **Section**, and **Go** to jump directly. **Back** and **Forward** follow your reading trail. The reader remembers your last section separately from the hero's Journal position.

## Private APK releases

Create a private bucket in IDrive e2 and upload the four PDFs with their original filenames, `Sunfall_-_Book_1_-_Final_1.0.pdf` through `Sunfall_-_Book_4_-_Final_1.0.pdf`. In the IDrive console, create a **Read only** access key assigned to that bucket and enable **Allow Listing**. Copy the region's service endpoint from **Dashboard → Enabled regions**. [IDrive e2 access keys](https://www4.idrive.com/s3-storage-e2/faq-access-keys)

Set these in the GitHub repository under **Settings → Secrets and variables → Actions**.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `SUNFALL_S3_ENDPOINT` | HTTPS endpoint for the bucket's IDrive e2 region |
| Variable | `SUNFALL_BOOKS_S3_URI` | `s3://your-bucket` or `s3://your-bucket/sunfall` for a folder |
| Variable | `SUNFALL_S3_REGION` | Optional AWS CLI signing region, defaults to `us-east-1` |
| Secret | `SUNFALL_S3_ACCESS_KEY_ID` | Bucket-scoped read-only access key ID |
| Secret | `SUNFALL_S3_SECRET_ACCESS_KEY` | Secret for that access key |
| Variable | `SUNFALL_SIGNING_ALIAS` | Alias of the Android signing key |
| Secret | `SUNFALL_SIGNING_KEYSTORE_B64` | APK signing keystore encoded as base64 |
| Secret | `SUNFALL_SIGNING_STORE_PASSWORD` | Keystore password |
| Secret | `SUNFALL_SIGNING_KEY_PASSWORD` | Optional separate key password. Defaults to the keystore password for PKCS12. |

The workflow generates the book assets and runs the tests. Both manual APK builds and tag builds use the configured signing key. Open **Actions → Android → Run workflow** and select the branch to download a signed preview from the run's **Artifacts**. Pushing a `vMAJOR.MINOR.PATCH` tag also attaches the APK to the private GitHub release. The source PDFs stay in the bucket and the temporary runner workspace. The APK includes the generated book text and illustrations for offline use, so share it only with people authorized to receive that content.

Use the same signing key for every version. To upgrade an APK already on a phone, use the key that signed that APK. Keep a secure backup of that key. The Android package ID remains `org.sunfall.companion`.

In the Android app, open **Settings → Check for updates**. Enter a fine-grained GitHub token with read access to **Contents** for `chatton/sunfall-companion`. The app uses that token for the current check and download. If Android asks, enable **Allow from this source**, then repeat the check. The app verifies the package, version and signer before asking Android to install it over the existing copy.

## Current coverage

The prototype includes the hero sheet, four-book weapon and encounter lookup, dice and challenge rolls, and the core combat flow. During a fight, Undo and Redo restore saved state at each step, including recorded dice, passive effects, limited uses, and manual edits. The combat log shows the most recent steps.

Accept or undo a pending roll before clearing combat. If you edit gear or spend an adventure ability after clearing a fight, Undo Clear restores the fight with those changes. You can undo combat steps back to the last point where the gear and ability records agree. Restart remains available.

The app uses the extracted catalogs to automate combat. The encounter entry supplies the surrounding story instructions and choices. Manual ability and state controls are available to record rulings.

## Combat audit

The four local v1.0 PDFs are the rules reference. The catalog indexes all 418 glossary definitions at their printed pages, including Grave Momentum and Grave Resolve. The debug app generates the six status icons from Book 1's Status Effects page (PDF p. 191). Combat displays each icon and its counter count under the appropriate health bar, with the condition name when the counters have triggered a lasting state.

[Audit tests](tests/audit-combat.test.js) exercise Gale Guardian with Cuetzpal Spine, Blood Hunter with Espada de Dios, both checks of Tonalnan's Solar Flare, Xipe's skins, Yoatzin's two phase transitions, and Flesh Cloud with Tanglebow. They also exercise each of the six status thresholds on both sides and check undo and redo. [Weapon tests](tests/weapons.test.js) cover all 100 printed weapon cards. The audit tests also exercise the 23 former weapon TODOs, including pre-emptive counters, lethal-damage reactions, stored rerolls, and the optional post-victory reward. [Encounter tests](tests/encounters.test.js) include both execution tests and catalog checks for encounter notes. A catalog check establishes which rule is indexed.

### Local rules and interpretations

| Source | Combat behavior |
| --- | --- |
| Book 1 §294, PDF p. 107, and Book 3 §521, PDF pp. 191–192 | Lunar Dance and Gourd Shard each pay 3 stamina for Silver Edge. Book 3's glossary at PDF p. 198 keeps its distinct 2-stamina rule for lookup. |
| Book 1 §88, Book 2 §409, Book 3 §521, and Book 4 §165 | Side Swipe deals 2 damage through armour for each successful free evade check. Solar Flare can trigger it once for each successful check paid with a free evade. Multiple equipped sources of the same named trait share a trigger. |
| Book 1 §§97, 432 and Book 2 §§71, 163 | Equipped Grave Deceit and Drowner's Remorse leave 1 health on the first reduction to zero. This includes a health cost such as Dried Mushrooms. Last Breath shares one use per combat across sources, including legacy passive records. Item healing is blocked after it triggers. |
| Book 1 §190 and Book 2 §116 | Beast Fur lowers evade results by 1. Gloom Shade adds Dark to any invoked elements. |
| Book 1 §406 and Book 4 §455 | On a successful Charged Assault, the next round's attack gains 2 damage. A skipped or missed attack lets the bonus expire. |
| Book 4 §§100, 102 and Book 3 §§207, 436 | Death Cuts, Vine Shot, Barbed Bite and Spider Bite use local ranged card bypass rules. Book 3's glossary at PDF pp. 200 and 202 omits the explicit armour bypass for Barbed Bite and Spider Bite. Vine Shot modifies the first evade check attempted in the next round. Spider Bite rolls an extra d3 against an already poisoned opponent and respects the general limit on adding venom to poisoned targets. |
| Book 4 §112 | Grafted Flesh permits a shield at +6 Might and reduces Arterial Snare to 2 stamina. Snare removes counters and leaves already-triggered conditions in effect. |
| Book 4 §290, PDF p. 119, and glossary PDF p. 197 | The forge offerings add traits to a weapon or body armour. Grave Momentum counts the next two combat actions while Dark is active, including actions with zero cost. Grave Resolve lets the player choose the resource for the round and redirects post-armour loss up to the available pool. The books leave mixed payments and pool exhaustion open. Excess damage comes out of health. |
| Book 3 §395, PDF p. 140, and hero sheet PDF p. 206 | The acquisition text grants Mind Drench to a weapon through Bitter Legacy. The hero sheet lists the name. The app preserves existing passive entries and directs players to apply the augment in Gear. |
| Book 3 §283, PDF p. 100, and glossary PDF p. 200 | Twin Fangs keeps its printed 2d3+1. Ordinary d3 results add one bleed counter. A legal replacement such as Shadow Luck can produce a six and add another counter. |
| Book 3 §426 and Book 4 §80 | Monkey Do's Kidney Shot applies to a parry in the following round. Obsidian Knuckles applies to the next parry. Both require using the weapon from the off hand. |
| Book 2 §213 and §209 | Undertow's second packet is resolved after the next round and uses armour. Harmonic Cycles' damage choice also uses armour. The local rules grant additional damage without specifying armour bypass. |
| Book 1 §§291, 406 and Book 4 §400 | Seeing Red's armour lasts for the fight. War Cry lowers the difficulty of that round's attack. Fallen Halo can be cast again if its ward is exhausted and the hero is still at or below 10 health. These durations and recast behavior follow the timing of the local rules. |
| Book 2 §210, Book 3 §§418, 486, and Book 3 glossary PDF p. 200 | Blood Mark increases bleed threshold damage on either side. The description refers to the status effect generally. |

| Book 3 §144, PDF p. 52, and glossary PDF p. 198 | Searing Swing uses the local one-stamina follow-up. The glossary lists two stamina. The player chooses which next-round defence check to lower. |
| Book 3 §§457, 527 | Riptide uses one resource for the selected batch of drenched counters. Entrapment spends one venom counter and applies its bonus on the first matching defence check the next round. |
| Book 2 §470 and Book 4 §37 | Sunken Echo offers a fresh roll for the spell just cast within the same round, without a second codex charge. Fanged Abyss holds its rerolls until a later round. |
| Book 4 §180 | Resilient resolves before Last Breath when both could prevent a defeat. A successful roll restores health lost to damage earlier that round and prevents further health damage for the round. On-hit counters still apply. |

| Book 3 §469 and Book 3 glossary PDF p. 201 | Mictlan Curse uses the local acquisition rule of two curse and two venom counters while Black Bite remains recorded. The glossary lists four curse counters. |
| Book 4 §35 and glossary PDF p. 197 | Mind Well refers to current Spirit after the hero becomes Broken. The hero has zero Spirit at the start of a Broken round, so the app applies the bonus once after normal Broken recovery, using the amount just restored. Water must be present at recovery. |
| Book 2 §278 and Book 4 §369 | Flourish replaces a carried weapon with another of the same type and spends the round's attack. A ranged replacement brings its printed ammunition. In the Flesh Cloud fight, the book's defeat condition still applies as soon as the current weapon runs out of ammo. |
| Books 1 §118, 2 §§61, 71, 300, 3 §§25, 60, 472, and 4 §439 | The challenge roller offers applicable inventory and Echo of Knowing after rolling and before the player follows the book’s result. Spent charges and Echo uses are undoable from the Dice screen. |
| Book 4 §322 | Pox Fungus adds damage during attack damage review. The app treats bleed and venom as properties of eligible actions, including coatings and actions whose counter application depends on a roll. The bonus uses the action's armour handling. |
| Book 2 §412 and Book 3 §63 | Poison Cloud is applied once per fight to the opponent selected when used. Its recurring health loss ignores armour and stays with that opponent if the player changes targets. |
| Book 1 §302, Book 4 §67, and Book 2 §492 | Fire Aura and Flame Shield deal fire damage. A fire-immune target can still take the weapon's non-fire damage. |
| Book 1 Becoming Broken, Book 4 §§335 and 407 | Beyond the Grave and Shadow Luck can change a die before Broken damage is applied. The Spirit restored by the replacement carries through the round's recovery. |
| Book 3 §248 and glossary PDF p. 200 | Artificer Arm uses the acquisition section's loadout restrictions. The glossary additionally bars two-handed weapons. The printed reduction applies when a source would deal exactly one bleed counter. |
| Book 4 §48 | The Sorcerer's Tear stays carried and supplies Cursed Eye directly. A legacy passive-only save still gets the same combat effect. |
| Book 2 §§63, 112, 129, 212, 500 and Book 4 §§189, 202, 395 | The Journal recognises the printed glyph names and Hero Sheet abbreviations. Acquisition applies permanent stats and talents once. Existing passive records retain their current stats. Stalker and Predator share the discount on the first stamina-costing combat move. Adept and Sacred Wisdom discounts combine, with a minimum codex cost of 1 Spirit. |
| Book 3 §§120, 230 and Book 4 §74 | Spirit Talk's second invocation is available before combat when the player confirms the jungle-city setting. Moon Limb and Scar of Sacrifice apply their permanent stat changes when newly recorded. |
| Book 2 §15 and Book 4 §§180, 439 | Gear records a Brotula Roe charge for a single Insight check, a trade using Everbright Gems at the received item's printed barter value, and an optional use of Echo of Holding on a selected narrative loss. The player follows the resulting book branch or records the received item in Gear. |
| Book 1 §53 and glossary PDF pp. 192, 194, and Book 2 §173 | Titan's Heart pays 5 Spirit for Mountain Skin. Tanned Rockhide pays 4. Book 1's two different costs remain indexed by page. |
| Book 2 §409 | Staff of Lament retains Night Shards' printed 4d3 despite its five-or-six trigger. A die replacement can produce a qualifying face. |
| Book 1 §§174, 291, Book 2 §312, and Book 4 glossary PDF p. 195 | Storm Claw and Celestial Cyclone check whether Wind Rush was cast last round. The evade can fail and still qualify, while Wind Rush's own retaliation requires success. |
| Book 4 §§335, 407 and glossary PDF p. 198 | Beyond the Grave can change any combat die, including enemy or encounter rolls. Shadow Luck changes a 1 on a hero roll while Dark is active, including Shattered Soul after an invocation introduces Dark (Book 3 §343). Changes are confirmed before effects and charges apply. |
| Book 2 §§194, 475, 499, 500, Book 4 §§281, 431, 439 | Printed challenges during combat offer applicable choice controls before the outcome. Diviner can reroll one or both dice on Will challenges, and Echo of Knowing spends its once-per-adventure use on acceptance. Carried challenge items use the normal combat inventory limit and respect equipment restrictions such as Itzpapalotl's Weightless Burden. |
| Book 1 §201, Book 2 §390 and Book 4 §93 | Shield Bash and Obsidian Ram award their benefits when the final parry reroll succeeds. A legal die replacement or a Rebound payment can make the check succeed. |
| Book 4 §369 | The Flesh Cloud takes weapon damage and counters from qualifying ranged attacks following an evade. The ranged counters can still trigger damage at their threshold. Other sources, including opening talisman effects and the bleed from Blight Bark, are blocked. |
| Book 3 §355 | Order of the Circle restores inventory and codex charges spent during the fight. Changes made to carried gear outside the fight stay in effect. |

### Coverage inventory

[The audit inventory](docs/combat-audit-gaps.tsv) tracks open rules and source comparisons. The independent review verified 139 encounters, 573 attack rows, and 350 notes. The six multi-round regression scenarios exercise the interactions named above. Separate tests exercise dice replacement during Fickle Fates, Lightning Whip, Soul Burn, and Resilient, including usage limits, Dark, and saved roll review.

Chipped Wealth offers an optional gemstone worth 3 barter after victory, provided the pack has space. Entries with no printed charge can still have passive combat behavior, such as First Strike on the carried Scaled Sheathe.
