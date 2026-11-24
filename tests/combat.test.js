import { expect, test } from "bun:test";
import "../app/src/main/assets/catalog.js";
import "../app/src/main/assets/engine.js";

const S = globalThis.Sunfall;
const { weapons, encounters, checklists, armour, talismans, inventory, codices, invocations, journal, abilities } =
    globalThis.sunfallCatalog;
const madMan = encounters.find(enemy => enemy.book === 1 && enemy.entry === 74);
const weapon = name => weapons.find(item => item.name === name);
const maxDie = () => 0.99;
const minDie = () => 0;

function run(weaponName, enemy = madMan) {
    return S.start(S.createHero(), enemy, [weapon(weaponName) ?? null, null], []);
}

test("search finds a misspelled weapon and checklists retain their categories", () => {
    expect(S.search(weapons, "haert seeker")[0].name).toBe("HEART SEEKER");
    expect(S.search(weapons, "hunters sight")[0].name).toBe("HUNTER’S SIGHT");
    expect(checklists.achievements).toContain("Last Temptation");
    expect(checklists.passives).toContain("Skull Tally");
    expect(checklists.keywords).toContain("dark brother");
    expect(checklists.special).toContain("Chronometer");
    expect(new Set(weapons.map(item => item.book)).size).toBe(4);
    expect(new Set(encounters.map(item => item.book)).size).toBe(4);
});

test("Book 1 entry loads its stats and unblockable opener", () => {
    expect(madMan.name).toBe("MAD MAN");
    expect(madMan.health).toBe(20);
    const fight = run("HEART SEEKER");
    S.advance(fight);
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Mad Dash");
    expect(S.canDefend(fight, "parry")).toBe(false);
    S.defend(fight, "evade");
    expect(fight.freeEvades).toBe(1);
    S.advance(fight, maxDie);
    S.advance(fight);
    expect(fight.phase).toBe("roundEnd");
});

test("equipment and travel catalogues retain searchable names and details", () => {
    expect(S.search(talismans, "titans haert")[0]).toMatchObject({ name: "TITAN’S HEART", health: 6 });
    expect(S.search(inventory, "healing poltice")[0]).toMatchObject({
        name: "HEALING POULTICE", uses: 3, barter: 1
    });
    expect(S.search(armour, "mountain flece")[0]).toMatchObject({ armour: 1 });
    expect(S.search(codices, "flayd script")[0]).toMatchObject({ elements: "WIND", uses: 2 });
    expect(S.search(invocations, "maelstrom")[0]).toMatchObject({ elements: "wind, water" });
    expect(S.search(journal, "hobling hovel")[0]).toMatchObject({ book: 3, entry: 394 });
    expect(S.search(journal, "canyon valley").map(item => item.entry)).toEqual([141, 105]);
});

test("an ability lookup prefers the item's own printed rule", () => {
    const source = weapon("HEART SEEKER");
    const rule = S.findAbility(abilities, "BRITTLE EDGE", source);
    expect(rule).toMatchObject({ book: 1, page: source.page, cost: "2 stamina" });
    expect(rule.text).toBe("Make an attack roll using might. On a hit, any roll of a 5 or 6 for your damage becomes a 2.");
    expect(S.findAbility(abilities, "Concentration · restore spirit").cost).toBe("1 spirit");
});

test("undo restores state across serialization and redo keeps the recorded roll", () => {
    let history = S.timeline(null);
    history = S.transition(history, "Start fight", state => Object.assign(state, run("HEART SEEKER")));
    const initial = S.copy(history.present);
    history = S.transition(history, "Round start", S.advance);
    history = S.transition(history, "Opponent action", S.advance);
    history = S.transition(history, "Spend evade", state => S.defend(state, "evade"));
    history = S.transition(history, "Roll defence", state => S.advance(state, maxDie));
    history = S.transition(history, "Set enemy health", state => { state.enemy.health = 1; });
    history = JSON.parse(JSON.stringify(history));
    expect(S.undo(history).present.enemy.health).toBe(20);
    history = S.undo(S.undo(history));
    expect(history.present.phase).toBe("defenceRoll");
    expect(history.present.lastRoll).toBeNull();
    const withRoll = S.redo(history);
    expect(withRoll.present.lastRoll.dice).toEqual([6, 6]);
    while (history.past.length > 1) history = S.undo(history);
    expect(history.present).toEqual(initial);
    expect(S.undo(history).present).toBeNull();
});

test("choosing parry or evade rolls immediately and records a separate roll to undo", () => {
    for (const mode of ["parry", "evade"]) {
        const enemy = { ...madMan, actions: [madMan.actions[1]] };
        const fight = run("HEART SEEKER", enemy);
        S.advance(fight);
        S.advance(fight);
        let history = S.transition(S.timeline(fight), mode, state => S.defend(state, mode));
        history = S.advanceActionRolls(history, minDie);
        expect(history.present.phase).toBe("enemyDamage");
        expect(history.present.hit).toBe(true);
        expect(history.present.lastRoll.dice).toEqual([1, 1]);
        expect(S.undo(history).present.phase).toBe("defenceRoll");
    }
});

test("using a weapon rolls to hit and rolls damage only on a hit", () => {
    const fight = run("HEART SEEKER");
    fight.phase = "attack";
    const ability = S.supportedActions(fight).find(action => action.name === "BRITTLE EDGE");
    const chosen = S.transition(S.timeline(fight), "Use Brittle Edge", state => S.strike(state, ability));
    const hit = S.advanceActionRolls(chosen, maxDie);
    expect(hit.present.phase).toBe("applyHeroDamage");
    expect(hit.present.enemy.health).toBe(fight.enemy.health);
    expect(hit.past.map(step => step.label)).toEqual(["Use Brittle Edge", "Roll to hit", "Roll damage"]);
    expect(S.undo(hit).present.phase).toBe("heroDamage");
    const miss = S.advanceActionRolls(chosen, minDie);
    expect(miss.present.phase).toBe("nextRound");
    expect(miss.past.map(step => step.label)).not.toContain("Roll damage");
});

test("a failed parry applies the enemy’s fixed damage once, subtracting armour and shield", () => {
    const hero = S.createHero();
    hero.armour = 1;
    const enemy = S.copy(madMan);
    enemy.actions = [enemy.actions[1]];
    const fight = S.start(hero, enemy, [weapon("HEART SEEKER"), weapon("GNARLY SHIELD")], []);
    S.advance(fight);
    S.advance(fight);
    S.defend(fight, "parry");
    S.advance(fight, minDie);
    expect(fight.phase).toBe("enemyDamage");
    expect(fight.hero.health).toBe(20);
    const applied = S.advance(fight, minDie);
    expect(applied).toMatchObject({ side: "hero", packets: [3], armour: 2, before: 20, after: 19 });
    S.advance(fight);
    expect(fight.hero.health).toBe(19);
    expect(fight.phase).toBe("attack");
});

test("a successful defence skips damage, and ranged mode leaves the shield behind", () => {
    const hero = S.createHero();
    hero.armour = 1;
    const loadout = [weapon("HEART SEEKER"), weapon("GNARLY SHIELD")];
    const successful = S.start(hero, madMan, loadout, []);
    S.advance(successful);
    S.advance(successful);
    S.defend(successful, "evade");
    S.advance(successful, maxDie);
    S.advance(successful);
    expect(successful.hero.health).toBe(20);

    const hit = S.start(hero, madMan, loadout, []);
    S.switchWeapon(hit, weapon("HUNTER’S SIGHT"));
    hit.enemy.conditions.venom = true;
    S.advance(hit);
    S.advance(hit);
    S.defend(hit, "take");
    expect(S.advance(hit)).toMatchObject({ packets: [3], armour: 1, after: 18, note: "−1 from poison" });
});

test("equipped talismans boost combat HP once, including older saves without a bonus field", () => {
    const hero = S.createHero();
    hero.health = 18;
    hero.talismans = [
        { name: "Titan's Heart", notes: "" },
        { name: "Custom charm", health: 4, notes: "+2 health · upgraded" }
    ];
    hero.inventory = [{ name: "Other talisman", health: 6 }];
    const fight = S.start(hero, madMan, [weapon("HEART SEEKER"), null], [], null, talismans);
    expect(fight.hero.health).toBe(28);
    expect(fight.hero.maxHealth).toBe(30);
    expect(fight.baseline.health).toBe(28);
    expect(hero.health).toBe(18);
    fight.enemy.health = 0;
    fight.hero.health = 15;
    S.advance(fight);
    expect(fight.hero.health).toBe(28);
    expect(S.start(hero, madMan, [null, null], [], null, talismans).hero.health).toBe(28);
    expect(S.talismanHealthBonus([{ name: "Old custom charm", notes: "+3 health" }])).toBe(3);
});

test("health bars retain starting maximums for new and older saved fights", () => {
    const hero = S.createHero();
    hero.health = 13;
    const fight = S.start(hero, madMan, [null, null], []);
    let history = S.timeline(fight);
    history = S.transition(history, "Damage", state => {
        state.hero.health = 10;
        state.enemy.health = 8;
    });
    expect(S.combatHealthMax(history, hero.maxHealth)).toEqual({ hero: 20, enemy: 20 });
    const legacy = S.copy(history);
    delete legacy.present.hero.maxHealth;
    delete legacy.present.enemy.maxHealth;
    expect(S.combatHealthMax(legacy, hero.maxHealth)).toEqual({ hero: 20, enemy: 20 });
});

test("removing gear traits affects just the modified copy used in a new fight", () => {
    const hero = S.createHero();
    const fleece = armour.find(item => item.name === "MOUNTAIN FLEECE");
    const shield = weapon("GNARLY SHIELD");
    hero.armourItem = { ...fleece, traits: [] };
    const modifiedShield = { ...shield, actions: [], armour: 3 };
    const edit = S.start(hero, madMan, [weapon("HEART SEEKER"), modifiedShield], []);
    S.addCounters(edit, "hero", "frost", 1);
    edit.response = "parry";
    edit.phase = "afterDefence";
    S.advance(edit);
    expect(edit.hero.counters.frost).toBe(1);
    expect(edit.pending).toHaveLength(0);
    expect(S.effectiveArmour(edit, "hero")).toBe(3);
    hero.armourItem = fleece;
    const original = S.start(hero, madMan, [weapon("HEART SEEKER"), shield], []);
    S.addCounters(original, "hero", "frost", 1);
    original.response = "parry";
    original.phase = "afterDefence";
    S.advance(original);
    expect(original.hero.counters.frost).toBe(0);
    expect(original.pending[0].ability.name).toBe("Snagged");
});

test("edited attack mechanics reach combat while custom rule text stays manual", () => {
    const current = S.copy(weapon("HEART SEEKER"));
    const brittle = current.actions.find(action => action.name === "BRITTLE EDGE");
    Object.assign(brittle, { dice: "1d3", resource: "spirit", cost: 4, bypass: true });
    const fight = S.start(S.createHero(), madMan, [current, null], []);
    fight.phase = "attack";
    const attack = S.supportedActions(fight).find(action => action.name === "BRITTLE EDGE");
    expect(attack).toMatchObject({ dice: "1d3", resource: "spirit", attribute: "will", cost: 4, bypass: true });
    S.strike(fight, attack);
    expect(fight.hero.spirit).toBe(6);
    brittle.ruleText = "Resolve this edited effect manually.";
    const updated = S.start(S.createHero(), madMan, [current, null], []);
    expect(S.supportedActions(updated).some(action => action.name === "BRITTLE EDGE")).toBe(false);
    expect(S.equippedActions(updated).some(action => action.ruleText === brittle.ruleText)).toBe(true);
});

test("one invocation is available before round one and activates required elements", () => {
    const fight = run("HALE SONNET");
    let history = S.timeline(fight);
    const wind = invocations.find(item => item.name === "INVOCATION OF WIND");
    const uplift = S.equippedActions(fight).find(action => action.name === "UPLIFT");
    expect(S.missingElements(fight, uplift)).toEqual(["wind"]);
    expect(S.canInvoke(fight)).toBe(true);
    history = S.transition(history, "Use invocation", state => S.invoke(state, wind));
    expect(history.present.elements).toEqual(["wind"]);
    expect(S.missingElements(history.present, uplift)).toEqual([]);
    expect(() => S.invoke(history.present, wind)).toThrow();
    expect(S.canInvoke(S.undo(history).present)).toBe(true);
    S.advance(fight);
    expect(S.canInvoke(fight)).toBe(false);
});

test("effective armour follows equipped body armour and shield, including lightning", () => {
    const hero = S.createHero();
    hero.armour = armour.find(item => item.name === "BEAST FUR").armour;
    const melee = weapon("HEART SEEKER");
    const shield = weapon("GNARLY SHIELD");
    const ranged = weapon("HUNTER’S SIGHT");
    const fight = S.start(hero, madMan, [melee, shield], []);
    expect(S.effectiveArmour(fight, "hero")).toBe(3);
    expect(S.damage(fight, "hero", 4, false).after).toBe(19);
    S.switchWeapon(fight, ranged);
    expect(S.effectiveArmour(fight, "hero")).toBe(2);
    S.switchWeapon(fight, null);
    expect(S.effectiveArmour(fight, "hero")).toBe(3);
    S.addCounters(fight, "hero", "lightning", 6);
    S.advance(fight);
    expect(fight.hero.health).toBe(16);
});

test("special damage preserves separate dice and damage steps, and can bypass armour", () => {
    const enemy = encounters.find(enemy => enemy.book === 1 && enemy.entry === 40);
    const fight = run("HEART SEEKER", enemy);
    fight.hero.armour = 5;
    fight.cursor = 1;
    S.advance(fight);
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Spore Cloud");
    S.defend(fight, "take");
    const dice = [0, .5, 0, .5, .5];
    S.advance(fight, () => dice.shift());
    expect(fight.lastRoll.dice).toEqual([1, 4, 1, 4, 4]);
    expect(fight.hero.health).toBe(20);
    expect(S.advance(fight)).toMatchObject({ packets: [2], bypass: true, after: 18 });
});

test("Itzcuantli deals two hits with armour subtracted from each", () => {
    const enemy = encounters.find(enemy => enemy.book === 2 && enemy.entry === 310);
    const fight = run("HEART SEEKER", enemy);
    fight.hero.armour = 2;
    S.advance(fight);
    S.advance(fight);
    S.defend(fight, "take");
    expect(S.enemyDamageSpec(fight)).toMatchObject({ type: "fixed", amounts: [5, 4] });
    expect(S.advance(fight))
        .toMatchObject({ packets: [5, 4], armour: 2, before: 20, after: 15 });
});

test("round records retain distinct before/after state and damage across undo and redo", () => {
    let history = S.timeline(run("HEART SEEKER"));
    for (const label of ["Start round", "Determine enemy attack"]) history = S.transition(history, label, S.advance);
    history = S.transition(history, "Take hit", fight => S.defend(fight, "take"));
    history = S.transition(history, "Apply enemy damage", S.advance);
    history = S.transition(history, "Resolve defence", S.advance);
    history = JSON.parse(JSON.stringify(history));
    expect(S.combatSteps(history).map(step => step.after.hero.health)).toEqual([20, 20, 20, 16, 16]);
    history = S.undo(S.undo(history));
    expect(S.combatSteps(history)).toHaveLength(3);
    expect(history.present.hero.health).toBe(20);
    const restored = S.combatSteps(S.redo(history)).at(-1);
    expect(restored.before.hero.health).toBe(20);
    expect(restored.after.hero.health).toBe(16);
    expect(restored.result).toMatchObject({ side: "hero", packets: [4], before: 20, after: 16 });
});

test("the round view clears at the next round while undo restores the previous round", () => {
    const fight = run("HEART SEEKER");
    fight.phase = "roundEnd";
    let history = S.timeline(fight);
    history = S.transition(history, "Round 1 action", state => { state.enemy.health--; });
    history = S.advanceRoutineSteps(history);
    expect(history.present.phase).toBe("nextRound");
    history = S.transition(history, "Next round", S.advance);
    expect(S.combatSteps(history, true).map(step => step.label)).toEqual(["Next round"]);
    expect(S.combatSteps(history)).toHaveLength(4);
    const restored = S.undo(JSON.parse(JSON.stringify(history)));
    expect(restored.present.round).toBe(1);
    expect(S.combatSteps(restored, true).map(step => step.label)).toContain("Round 1 action");
});

test("automatic bookkeeping stops for effects and keeps real recovery undoable", () => {
    const fight = run("HEART SEEKER");
    fight.phase = "roundEnd";
    fight.prone = true;
    fight.hero.stamina = 0;
    fight.abilities.push({ id: "end", name: "End effect", trigger: "roundEnd", limit: "round",
        target: "hero", stat: "health", change: 1 });
    let history = S.advanceRoutineSteps(S.timeline(fight));
    expect(history.present.pending[0].ability.id).toBe("end");
    expect(history.present.hero.stamina).toBe(0);
    history = S.advanceRoutineSteps(S.transition(history, "End effect", S.advance));
    expect(history.present.phase).toBe("nextRound");
    expect(history.present.hero.stamina).toBe(8);
    expect(S.undo(history).present.hero.stamina).toBe(0);
});

test("weapon damage reduces enemy HP after die changes and enemy armour", () => {
    const enemy = { ...madMan, armour: 1 };
    const fight = run("HEART SEEKER", enemy);
    fight.phase = "attack";
    S.strike(fight, S.supportedActions(fight).find(action => action.name === "BRITTLE EDGE"));
    S.advance(fight, maxDie);
    S.advance(fight, maxDie);
    expect(fight.lastRoll.dice).toEqual([6, 6]);
    expect(S.advance(fight)).toMatchObject({
        side: "enemy", packets: [4], armour: 1, before: 20, after: 17
    });
});

test("a round-limited passive can be used after the next round", () => {
    const fight = run("HEART SEEKER");
    const ability = { id: "test", name: "Recovery", trigger: "roundStart", limit: "round",
        target: "hero", stat: "health", change: 1 };
    fight.abilities.push(ability);
    const start = S.timeline(fight);
    let history = S.transition(start, "Queue passive", S.advance);
    expect(history.present.pending[0].ability.name).toBe("Recovery");
    history = S.transition(history, "Apply passive", S.advance);
    expect(history.present.hero.health).toBe(21);
    expect(S.available(history.present, ability)).toBe(false);
    expect(S.undo(history).present.pending).toHaveLength(1);
    history.present.round++;
    expect(S.available(history.present, ability)).toBe(true);
});

test("damage, weapon effects, and a counter threshold resolve as separate steps", () => {
    const fight = run("WOLFEN TOOTH");
    fight.phase = "attack";
    fight.enemy.counters.bleed = 4;
    S.strike(fight, S.supportedActions(fight)[0]);
    expect(fight.hero.stamina).toBe(8);
    S.advance(fight, maxDie);
    S.advance(fight, maxDie);
    S.advance(fight);
    expect(fight.enemy.health).toBe(13);
    expect(fight.enemy.counters.bleed).toBe(4);
    S.advance(fight);
    expect(fight.enemy.counters.bleed).toBe(6);
    S.advance(fight);
    expect(fight.enemy.health).toBe(7);
    expect(fight.enemy.counters.bleed).toBe(0);
});

test("ranged attacks cost ammo and do not consume the free evade pool", () => {
    const fight = run("HEART SEEKER");
    const bow = weapon("HUNTER’S SIGHT");
    S.switchWeapon(fight, bow);
    S.advance(fight);
    S.advance(fight);
    S.defend(fight, "evade");
    expect(fight.hero.stamina).toBe(9);
    expect(fight.hero.spirit).toBe(9);
    expect(fight.freeEvades).toBe(2);
    S.advance(fight, maxDie);
    S.advance(fight);
    S.strike(fight, S.supportedActions(fight)[0]);
    expect(fight.ammo).toBe(2);
    S.advance(fight, minDie);
    S.advance(fight);
    S.advance(fight);
    expect(fight.enemy.counters.venom).toBe(1);
});

test("ending combat restores its starting conditions and undo restores defeat", () => {
    const fight = run("HEART SEEKER");
    fight.hero.health = 0;
    fight.hero.stamina = 3;
    let history = S.timeline(fight);
    history = S.transition(history, "Resolve defeat", S.advance);
    expect(history.present.outcome).toBe("Defeat");
    expect(history.present.hero.health).toBe(20);
    expect(history.present.hero.stamina).toBe(10);
    expect(S.undo(history).present.hero.health).toBe(0);
    expect(S.undo(history).present.hero.stamina).toBe(3);
});

test("clearing an active fight is undoable across a saved timeline", () => {
    const hero = S.createHero();
    const initial = S.start(hero, madMan, [null, null], []);
    const started = S.transition(S.timeline(null), "Start combat", state => Object.assign(state, initial));
    const inProgress = S.transition(started, "Take damage", state => S.damage(state, "hero", 5, true));
    const cleared = JSON.parse(JSON.stringify(S.clearCombat(inProgress)));
    expect(cleared.present).toBeNull();
    const restored = S.restoreClearedCombat(cleared, hero);
    expect(restored.present).toEqual(inProgress.present);
    expect(S.redo(restored).present).toBeNull();
    hero.inventory.push({ name: "New item", uses: 1 });
    const afterGearEdit = S.restoreClearedCombat(cleared, hero);
    expect(afterGearEdit.present.supplies.inventory).toEqual(hero.inventory);
    expect(afterGearEdit.present.hero.health).toBe(15);
    const beforeHit = S.undo(afterGearEdit);
    expect(beforeHit.present.hero.health).toBe(20);
    expect(beforeHit.present.supplies.inventory).toEqual(hero.inventory);
    expect(S.redo(beforeHit).present).toEqual(afterGearEdit.present);
});

test("restart resets combat progress and keeps spent supplies and attachment", () => {
    const hero = S.createHero();
    hero.health = 13;
    hero.inventory.push({ name: "Herb", uses: 1 });
    const initial = S.start(hero, madMan, [null, null], []);
    const started = S.transition(S.timeline(null), "Start combat", state => Object.assign(state, initial));
    expect(S.restartCombat(started, hero).present.phase).toBe("roundStart");
    let history = S.transition(started, "Advance fight", state => {
        Object.assign(state, { round: 2, phase: "defend", retries: 2, attachment: 1 });
        S.damage(state, "hero", 5, true);
        S.damage(state, "enemy", 3, true);
        S.useSupply(state, "inventory", 0);
    });
    hero.inventory = [];
    hero.attachment = 1;
    const restarted = S.restartCombat(history, hero);
    expect(restarted.present).toMatchObject({ round: 1, phase: "roundStart", retries: 2, attachment: 1 });
    expect(restarted.present.hero.health).toBe(13);
    expect(restarted.present.enemy.health).toBe(madMan.health);
    expect(restarted.present.supplies.inventory).toEqual([]);
    expect(restarted.present.supplyUsed).toEqual({});
    expect(S.combatSteps(restarted, true).map(step => step.label)).toEqual(["Restart combat"]);
    expect(S.undo(restarted).present).toEqual(history.present);
    expect(S.restartCombat(history, hero, true).present.retries).toBe(3);
});

test("talisman transfers preserve custom properties and change equipped health only", () => {
    const hero = S.createHero();
    const charm = { name: "Custom charm", health: 3, uses: 2, barter: 4, notes: "Inscribed",
        traits: [{ name: "Critical Strike" }], augments: ["Whispering Knot"] };
    hero.talismans.push(charm);
    expect(S.start(hero, madMan, [null, null], []).hero.health).toBe(23);
    S.moveTalisman(hero, "talismans", 0, talismans);
    expect(hero.talismans).toEqual([]);
    expect(hero.inventory).toEqual([{ ...charm, gearType: "talisman" }]);
    expect(S.start(hero, madMan, [null, null], []).hero.health).toBe(20);
    S.moveTalisman(hero, "inventory", 0, talismans);
    expect(hero.inventory).toEqual([]);
    expect(hero.talismans).toEqual([{ ...charm, gearType: "talisman" }]);
    expect(S.start(hero, madMan, [null, null], []).hero.health).toBe(23);
});

test("talisman transfer respects inventory capacity, both slots and legacy records", () => {
    const hero = S.createHero();
    const actual = talismans[0];
    const legacy = { id: actual.id, name: actual.name };
    const older = { name: actual.name };
    const unrelated = { name: "Healing Poultice", uses: 3 };
    hero.inventory.push(legacy, older, unrelated);
    S.moveTalisman(hero, "inventory", 0, talismans);
    S.moveTalisman(hero, "inventory", 0, talismans);
    expect(hero.talismans).toHaveLength(2);
    expect(hero.inventory).toEqual([unrelated]);
    expect(() => S.moveTalisman(hero, "inventory", 0, talismans)).toThrow("Choose a talisman");
    hero.inventory.push(legacy);
    expect(() => S.moveTalisman(hero, "inventory", 1, talismans)).toThrow("slots are full");
    hero.inventory.push(...Array.from({ length: 10 }, () => ({ ...unrelated })));
    expect(() => S.moveTalisman(hero, "talismans", 0, talismans)).toThrow("inventory is full");
    expect(hero.inventory).toHaveLength(12);
    expect(hero.talismans).toHaveLength(2);
});

test("picker removes exact mechanical duplicates and keeps different uses, traits and destinations", () => {
    const common = { id: "a", book: 1, entry: 4, page: 30, name: "Charm", uses: 2, traits: [{ name: "Reroll", cost: 1 }] };
    const repeated = { ...common, id: "b", book: 2, entry: 7, page: 21, traits: [{ cost: 1, name: "Reroll" }] };
    const three = { ...common, uses: 3 };
    const differentTrait = { ...common, traits: [{ name: "Reroll", cost: 2 }] };
    const choices = [common, repeated, three, differentTrait];
    expect(S.uniqueOptions(choices)).toEqual([common, three, differentTrait]);
    expect(S.uniqueOptions(choices, { location: true })).toEqual(choices);
    const first = { ...common, actions: [{ name: "Example", dice: "1d6" }] };
    const second = { ...repeated, actions: first.actions };
    const definitions = [
        { name: "Example", book: 1, page: 30, cost: "1 stamina", text: "First rules" },
        { name: "Example", book: 2, page: 21, cost: "2 stamina", text: "Second rules" }
    ];
    expect(S.uniqueOptions([first, second], { definitions })).toEqual([first, second]);
    const versions = [{ name: "Example", cost: "1 stamina", text: "First rules", book: 1 },
        { name: "Example", cost: "1 stamina", text: "First rules", book: 2 },
        { name: "Example", cost: "2 stamina", text: "Second rules", book: 2 }];
    expect(S.uniqueOptions(versions)).toEqual([versions[0], versions[2]]);
});
