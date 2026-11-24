import { expect, test } from "bun:test";
import "../app/src/main/assets/engine.js";
import "../app/src/main/assets/backup.js";
import "../app/src/main/assets/catalog.js";

const S = globalThis.Sunfall;
const backup = globalThis.SunfallSave;

test("JSON backup preserves gear, journal, invocation, and undo and redo during combat", () => {
    const { weapons, encounters, invocations } = globalThis.sunfallCatalog;
    const hero = S.createHero();
    hero.name = "Hunahpu ☀️";
    hero.journal.push({ name: "Walk of Shadows", book: 1, entry: 266 });
    hero.weapons.push({ ...weapons[0], notes: "Augmented", actions: [] });
    hero.invocations.push(invocations[0]);
    const enemy = encounters[0];
    const combat = S.start(hero, enemy, [hero.weapons[0], null], []);
    let fight = S.transition(S.timeline(null), "Start combat", state => Object.assign(state, combat));
    fight = S.transition(fight, "Invoked Fire Storm", state => S.invoke(state, invocations[0]));
    fight = S.undo(S.transition(fight, "Start round", S.advance));
    const state = { hero, fight, preferences: { example: false } };
    const decoded = backup.decode(backup.encode(state));
    expect(decoded).toEqual(state);
    expect(decoded.fight.present.elements).toEqual(fight.present.elements);
    expect(S.redo(decoded.fight).present.phase).toBe("enemySelect");
    expect(S.undo(decoded.fight).present.elements).toEqual([]);
});

test("JSON backup accepts an existing raw save and rejects invalid or unfamiliar files", () => {
    const state = { hero: S.createHero(), fight: null };
    expect(backup.decode("\uFEFF" + JSON.stringify(state))).toEqual(state);
    expect(() => backup.decode("unreadable")).toThrow("valid JSON");
    expect(() => backup.decode('{"hero":{},"fight":null}')).toThrow("complete Sunfall save");
    expect(() => backup.decode(JSON.stringify({ ...state, fight: { past: [], present: {}, future: [] } })))
        .toThrow("complete Sunfall save");
    const newer = JSON.parse(backup.encode(state));
    newer.version++;
    expect(() => backup.decode(JSON.stringify(newer))).toThrow("unsupported");
});

test("A pending Resilient roll survives export, import, undo and redo", () => {
    const { weapons, encounters } = globalThis.sunfallCatalog;
    const hero = { ...S.createHero(), health: 1 };
    const blade = weapons.find(item => item.name === "BONE SPLINTER");
    const shield = weapons.find(item => item.name === "AVARICE HOARD");
    const enemy = encounters.find(item => item.book === 2 && item.entry === 492);
    const combat = S.start(hero, enemy, [blade, shield], []);
    let fight = S.timeline(combat);
    for (const label of ["Start round", "Select attack"]) fight = S.transition(fight, label, S.advance);
    fight = S.transition(fight, "Take hit", state => S.defend(state, "take"));
    fight = S.transition(fight, "Resolve incoming damage", S.advance);
    const imported = backup.decode(backup.encode({ hero, fight })).fight;
    expect(imported.present.pending[0].kind).toBe("resilient");
    const resolved = S.transition(imported, "Resilient", state => S.advance(state, () => 0.99));
    expect(resolved.present.hero.health).toBe(1);
    expect(S.undo(resolved)).toMatchObject({ present: imported.present });
    expect(S.redo(S.undo(resolved)).present).toEqual(resolved.present);
});

test("Quickdraw equipment and its Undo survive backup export and import", () => {
    const { weapons, inventory, encounters } = globalThis.sunfallCatalog;
    const first = weapons.find(item => item.name === "VIBORA NEGRA");
    const second = weapons.find(item => item.name === "LEADER OF THE PACK");
    const hero = { ...S.createHero(), weapons: [first, second], inventory: [inventory.find(item => item.name === "WITCHFINDER’S BRACE")] };
    const enemy = encounters.find(item => item.book === 2 && item.entry === 376);
    const original = S.start(hero, enemy, [first, null], []);
    const fight = S.transition(S.timeline(original), "Quickdraw", state =>
        S.useGearAbility(state, "quickdraw", Math.random, S.gearSelections(state, "quickdraw")[0].id));
    const imported = backup.decode(backup.encode({ hero, fight })).fight;
    expect(imported.present.loadout[0].name).toBe(second.name);
    expect(imported.present.reservePistols).toEqual([]);
    expect(S.undo(imported).present).toEqual(original);
});

test("A saved adventure keeps spent Echo abilities and the undoable challenge result", () => {
    const { encounters, weapons } = globalThis.sunfallCatalog;
    const hero = { ...S.createHero(), passives: ["Echo of Knowing", "Echo of Stillness"], echoStillnessUsed: true };
    const challenge = S.timeline(S.startChallenge(hero, "will", 20, 0, () => 0));
    const applied = S.transition(challenge, "Use Echo", current => S.helpChallenge(current, hero, "echo"));
    const decoded = backup.decode(backup.encode({ hero: { ...hero, echoKnowingUsed: true }, fight: null, challenge: applied }));
    expect(decoded.hero.echoStillnessUsed).toBe(true);
    expect(decoded.hero.echoKnowingUsed).toBe(true);
    expect(decoded.challenge.present.automatic).toBe("Echo of Knowing");
    expect(S.undo(decoded.challenge).present).toEqual(challenge.present);
    const nextFight = S.start(decoded.hero, encounters[0], [weapons[0], null], []);
    S.addCounters(nextFight, "hero", "frost", 6);
    expect(S.canEchoStillness(nextFight)).toBe(false);
});

test("An in-progress hero effect roll and its chosen replacement survive save import", () => {
    const { encounters, inventory, weapons } = globalThis.sunfallCatalog;
    const hero = { ...S.createHero(), passives: ["Beyond the Grave"],
        inventory: [inventory.find(item => item.name === "LAST BULLET")] };
    const opponent = encounters.find(item => item.book === 2 && item.entry === 376);
    const state = S.start(hero, opponent, [weapons[0], null], []);
    S.advance(state);
    S.advance(state);
    let fight = S.transition(S.timeline(state), "One Shot", current => S.useSupply(current, "inventory", 0, () => 0));
    fight = S.transition(fight, "Beyond the Grave", current => S.changeHeroEffectDie(current, "beyondTheGrave", 0));
    const imported = backup.decode(backup.encode({ hero, fight })).fight;
    expect(imported).toEqual(fight);
    const accepted = S.transition(imported, "Resolve One Shot", current =>
        S.acceptHeroEffectRoll(current, () => { throw Error("Unexpected fresh draw"); }));
    expect(accepted.present.enemy.health).toBe(state.enemy.health - 10);
    expect(accepted.present.supplies.inventory).toEqual([]);
    expect(accepted.present.heroRollReview).toBeUndefined();
    expect(S.redo(S.undo(accepted)).present).toEqual(accepted.present);
});

test("Combat challenge helpers survive save import and Echo stays spent when restarting", () => {
    const enemy = globalThis.sunfallCatalog.encounters.find(item => item.book === 4 && item.entry === 281);
    const hero = { ...S.createHero(), passives: ["Glyph: Diviner", "Echo of Knowing"] };
    const initial = S.timeline(S.start(hero, enemy, [null, null], []));
    const ready = S.transition(initial, "Break the Cycle", state => {
        state.phase = "enemySelect";
        state.enemyPhase = 1;
        state.cursor = 3;
        S.advance(state, () => 0);
    });
    const rerolled = S.transition(ready, "Diviner", state => S.helpHeroEffectChallenge(state, "diviner", [0], () => 0.99));
    const echoed = S.transition(rerolled, "Echo of Knowing", state => S.helpHeroEffectChallenge(state, "echo"));
    const imported = backup.decode(backup.encode({ hero, fight: echoed })).fight;
    expect(imported).toEqual(echoed);
    const resolved = S.transition(imported, "Accept", state =>
        S.acceptHeroEffectRoll(state, () => { throw Error("Unexpected fresh draw"); }));
    expect(resolved.present.lastRoll).toMatchObject({ automatic: "Echo of Knowing", dice: [6, 1] });
    expect(resolved.present.echoKnowingUsed).toBe(true);
    expect(resolved.present.enemyPhase).toBe(0);
    expect(S.restartCombat(resolved, hero).present.echoKnowingUsed).toBe(true);
    expect(S.undo(resolved).present.echoKnowingUsed).toBeUndefined();
    expect(S.redo(S.undo(resolved)).present).toEqual(resolved.present);
});

test("A pending item-assisted challenge is protected from clearing and legacy cleared reviews discard stale selections", () => {
    const { encounters, inventory } = globalThis.sunfallCatalog;
    const figurine = inventory.find(item => item.name === "OBSIDIAN FIGURINE");
    const hero = { ...S.createHero(), inventory: [figurine] };
    const opponent = encounters.find(item => item.book === 4 && item.entry === 431);
    const state = S.start(hero, opponent, [null, null], []);
    state.phase = "defend";
    state.attackIndex = state.enemy.actions.findIndex(action => action.name.startsWith("Crushing Tentacles"));
    const hit = S.transition(S.timeline(state), "Take hit", current => S.defend(current, "take"));
    const reviewed = S.transition(hit, "Roll Might challenge", current => S.advance(current, () => 0));
    const chosen = S.transition(reviewed, "Choose Figurine", current => S.helpHeroEffectChallenge(current, "item:0"));
    expect(() => S.clearCombat(chosen)).toThrow("Accept or undo");
    const legacy = backup.decode(backup.encode({ hero, fight: { past: [...chosen.past,
        { state: chosen.present, label: "Clear combat" }], present: null, future: [] } })).fight;
    expect(S.restoreClearedCombat(legacy, hero).present).toEqual(chosen.present);
    const changedHero = { ...hero, inventory: [] };
    const restored = S.restoreClearedCombat(legacy, changedHero);
    expect(restored.present.heroRollReview).toBeUndefined();
    expect(restored.present.supplies.inventory).toEqual([]);
    expect(restored.past.map(entry => entry.label)).toEqual(["Take hit"]);
    const undone = S.undo(restored);
    expect(undone.present.phase).toBe("defend");
    expect(undone.present.heroRollReview).toBeUndefined();
    expect(undone.present.supplies.inventory).toEqual([]);
    expect(S.redo(undone).present).toEqual(restored.present);
    expect(S.advance(restored.present, () => 0)).toMatchObject({ packets: [3], after: 17 });
});

test("Undo clear combat synchronizes an Echo use reverted while combat was cleared", () => {
    const enemy = globalThis.sunfallCatalog.encounters.find(item => item.book === 4 && item.entry === 431);
    const hero = { ...S.createHero(), passives: ["Echo of Knowing"], echoKnowingUsed: true };
    const active = S.timeline(S.start(hero, enemy, [null, null], []));
    const restoredHistory = S.restoreClearedCombat(S.clearCombat(active), { ...hero, echoKnowingUsed: false });
    expect(S.undo(restoredHistory).present.echoKnowingUsed).toBeUndefined();
    expect(S.restartCombat(restoredHistory, { ...hero, echoKnowingUsed: false }).present.echoKnowingUsed).toBeUndefined();
    const restored = restoredHistory.present;
    restored.attackIndex = restored.enemy.actions.findIndex(action => action.name.startsWith("Crushing Tentacles"));
    restored.phase = "defend";
    S.defend(restored, "take");
    S.advance(restored, () => 0);
    expect(restored.heroRollReview.challenge.options.map(option => option.id)).toEqual(["echo"]);
});

test("Restoring combat after an outside gear change preserves restart but prevents undoing the earlier charge", () => {
    const { encounters, inventory } = globalThis.sunfallCatalog;
    const mushrooms = inventory.find(item => item.name === "DRIED MUSHROOMS");
    const hero = { ...S.createHero(), inventory: [mushrooms] };
    const opponent = encounters.find(item => item.book === 2 && item.entry === 376);
    let fight = S.timeline(S.start(hero, opponent, [null, null], []));
    for (const label of ["Start round", "Determine attack"]) fight = S.transition(fight, label, S.advance);
    fight = S.transition(fight, "Use mushrooms", state => S.useSupply(state, "inventory", 0));
    expect(fight.present.supplies.inventory[0].uses).toBe(mushrooms.uses - 1);
    fight = S.transition(fight, "Take hit", state => S.defend(state, "take"));
    const changedHero = { ...hero, inventory: [] };
    const restored = S.restoreClearedCombat(S.clearCombat(fight), changedHero);
    expect(restored.past.map(entry => entry.label)).toEqual(["Take hit"]);
    const decoded = backup.decode(backup.encode({ hero: changedHero, fight: restored })).fight;
    const undone = S.undo(decoded);
    expect(undone.present.phase).toBe("defend");
    expect(S.undo(undone)).toEqual(undone);
    expect(undone.present.supplies.inventory).toEqual([]);
    const restarted = S.restartCombat(undone, changedHero);
    expect(restarted.present).toMatchObject({ round: 1, phase: "roundStart", supplies: { inventory: [] } });
});
