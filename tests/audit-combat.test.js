import { expect, test } from "bun:test";
import "../app/src/main/assets/catalog.js";
import "../app/src/main/assets/engine.js";

const S = globalThis.Sunfall;
const C = globalThis.sunfallCatalog;
const hero = overrides => ({ ...S.createHero(), might: 6, agility: 6, will: 6, health: 40, stamina: 40, spirit: 40, ...overrides });
const find = (key, name) => C[key].find(record => record.name === name);
const encounter = (book, entry) => C.encounters.find(record => record.book === book && record.entry === entry);
const weapon = name => find("weapons", name);
const high = () => 0.99;
const low = () => 0;
const dice = (faces, sides = 6) => () => {
    if (!faces.length) throw Error("Unexpected die roll");
    return (faces.shift() - 0.5) / sides;
};
const start = (book, entry, name, character = hero(), elements = [], off = null) =>
    S.start(character, encounter(book, entry), [typeof name === "string" ? weapon(name) : name, off], elements, null, C.talismans);
const action = (fight, name) => {
    const move = S.supportedActions(fight).find(item => item.name === name);
    expect(move).toBeDefined();
    return move;
};
function until(fight, phase, random = high) {
    for (let step = 0; step < 30; step++) {
        if (fight.phase === phase && !fight.pending.length) return;
        S.advance(fight, random);
    }
    throw Error("Expected " + phase + ", reached " + fight.phase);
}
function defend(fight, mode = "parry", random = high) {
    S.defend(fight, mode);
    S.advance(fight, random);
    if (fight.phase === "reviewRoll") S.advance(fight, random);
}
function strike(fight, name, random = high) {
    S.strike(fight, action(fight, name));
    until(fight, "heroDamage");
    S.advance(fight, random);
    const result = S.advance(fight, high);
    while (fight.pending.length && fight.pending[0].kind !== "lunation") S.advance(fight, high);
    return result;
}

for (const name of ["GRAVE DECEIT", "DROWNER’S REMORSE"]) {
    test(name + " preserves one HP once, blocks healing supplies, and restores its charge on undo", () => {
        const talisman = find("talismans", name);
        const character = hero({ health: 1, talismans: [talisman], inventory: [C.inventory.find(item => item.uses && S.supplyEffects(item).some(effect => effect.stat === "health" && !effect.loss))] });
        const fight = start(1, 412, "RIME SPEAR", character);
        if (name === "DROWNER’S REMORSE") expect(fight.enemy.counters).toMatchObject({ curse: 2, drenched: 1 });
        until(fight, "defend");
        S.defend(fight, "take");
        if (name === "DROWNER’S REMORSE") {
            // Its health bonus puts it above the first attack's damage.
            S.advance(fight);
            until(fight, "defend");
            S.defend(fight, "take");
        }
        const history = S.transition(S.timeline(fight), "Take lethal hit", state => S.advance(state));
        const saved = history.present;
        expect(saved.hero.health).toBe(1);
        expect(saved.usages.lastBreath.count).toBe(1);
        expect(() => S.useSupply(saved, "inventory", 0)).toThrow("Last Breath");
        const undone = S.undo(history);
        expect(undone.present.usages.lastBreath).toBeUndefined();
        expect(S.redo(undone).present).toEqual(saved);
        until(saved, "defend");
        S.defend(saved, "take");
        expect(S.advance(saved).after).toBe(0);
    });
}

test("Beast Fur fails an exact evade but leaves an exact parry alone", () => {
    const armourItem = find("armour", "BEAST FUR");
    const fight = start(1, 412, "RIME SPEAR", hero({ armourItem, armour: armourItem.armour, agility: 2 }));
    until(fight, "defend");
    defend(fight, "evade", dice([1, 2]));
    expect([fight.lastRoll.total, fight.hit]).toEqual([4, true]);
    until(fight, "defend");
    defend(fight, "parry", dice([3, 4]));
    expect([fight.lastRoll.total, fight.hit]).toEqual([9, false]);
});

test("Gloom Shade adds Dark to Wind on invocation, including through the timeline", () => {
    const fight = start(1, 412, "RIME SPEAR", hero({ passives: ["Gloom Shade"] }));
    const wind = find("invocations", "INVOCATION OF WIND");
    const invoked = S.transition(S.timeline(fight), "Invoke Wind", state => S.invoke(state, wind));
    expect(invoked.present.elements).toEqual(["wind", "dark"]);
    expect(S.undo(invoked).present.elements).toEqual([]);
    expect(S.redo(S.undo(invoked)).present.elements).toEqual(["wind", "dark"]);
});

for (const name of ["THUNDER CRY", "RAPTOR’S THUNDER"]) {
    test(name + " adds Charged Assault's +2 on the next round and lets it expire on a skipped attack", () => {
        const fight = start(4, 146, name, hero(), ["wind"]);
        until(fight, "defend");
        defend(fight);
        until(fight, "attack");
        const charged = strike(fight, "CHARGED ASSAULT", low);
        expect([charged.packets[0], fight.hero.spirit]).toEqual([name === "THUNDER CRY" ? 2 : 3, 37]);
        until(fight, "defend");
        defend(fight, "evade");
        until(fight, "defend", () => 0.4);
        defend(fight);
        until(fight, "attack");
        expect(strike(fight, "SKYWARD SLASH", low).packets).toEqual([4]);
        expect(fight.enemy.counters.lightning).toBe(1);
        const useNextRound = start(1, 96, name, hero(), ["wind"]);
        until(useNextRound, "defend");
        defend(useNextRound);
        until(useNextRound, "attack");
        strike(useNextRound, "CHARGED ASSAULT", low);
        until(useNextRound, "defend");
        defend(useNextRound, "evade");
        until(useNextRound, "defend");
        defend(useNextRound);
        until(useNextRound, "attack");
        expect(strike(useNextRound, "SKYWARD SLASH", low).packets).toEqual([4]);
    });

    test(name + " applies +2 to the next round's attack against a parryable sequence", () => {
        const fight = start(2, 492, name, hero(), ["wind"]);
        until(fight, "defend");
        defend(fight);
        until(fight, "attack");
        strike(fight, "CHARGED ASSAULT", low);
        until(fight, "defend");
        defend(fight);
        until(fight, "attack");
        expect(strike(fight, "SKYWARD SLASH", low).packets).toEqual([6]);
        until(fight, "defend");
        defend(fight);
        until(fight, "attack");
        expect(strike(fight, "SKYWARD SLASH", low).packets).toEqual([4]);
    });
}

test("Flesh Cloud and Tanglebow use Vine Shot, a borderline paid evade, and the ammo loss condition", () => {
    const fight = start(4, 369, "TANGLEBOW");
    until(fight, "defend");
    expect(S.canDefend(fight, "parry")).toBe(false);
    defend(fight, "evade");
    until(fight, "attack");
    expect(strike(fight, "VINE SHOT").after).toBe(14);
    for (const expected of [6, 2]) {
        until(fight, "defend");
        defend(fight, "evade", dice([2, 3]));
        expect([fight.lastRoll.total, fight.hit]).toEqual([12, false]);
        expect(fight.vineShotRound).toBeUndefined();
        until(fight, "attack");
        const result = strike(fight, "VINE SHOT", expected === 6 ? high : low);
        expect(result.after).toBe(expected);
    }
    until(fight, "finished");
    expect([fight.outcome, fight.ammo, fight.hero.stamina, fight.freeEvades]).toEqual(["Defeat", 0, 40, 6]);
});

for (const [name, move, packet, counters, heroBleed] of [
    ["BLOOD PETALS", "DEATH CUTS", 8, { frost: 1, bleed: 1 }, 0],
    ["GRIEVOUS SPAN", "BARBED BITE", 7, { bleed: 2 }, 1],
    ["ABDOMEN STINGERS", "SPIDER BITE", 7, { venom: 2 }, 0]
]) {
    test(move + " applies the local card's damage and counters after a paid evade", () => {
        const fight = start(1, 96, name);
        until(fight, "defend");
        defend(fight, "evade");
        until(fight, "attack");
        const result = strike(fight, move);
        expect(result).toMatchObject({ packets: [packet], armour: 0, bypass: true });
        expect(fight.enemy.counters).toMatchObject(counters);
        expect(fight.hero.counters.bleed).toBe(heroBleed);
        expect(fight.hero.stamina).toBe(39);
    });
}

test("Spider Bite adds 1d3 against a poisoned opponent, whose condition blocks new venom counters", () => {
    const fight = start(1, 96, "ABDOMEN STINGERS");
    S.addCounters(fight, "enemy", "venom", 6);
    S.advance(fight);
    expect(fight.enemy.conditions.venom).toBe(true);
    until(fight, "defend");
    defend(fight, "evade");
    until(fight, "attack");
    expect(strike(fight, "SPIDER BITE").packets).toEqual([10]);
    expect(fight.enemy.counters.venom).toBe(0);
});

test("Twin Fangs Blood Shot uses 2d3+1 and only a genuine replacement with a six adds bleed", () => {
    for (const replacement of [false, true]) {
        const fight = start(1, 96, "TWIN FANGS", hero({ passives: ["Shadow Luck"] }), ["dark"]);
        until(fight, "defend");
        defend(fight, "evade");
        until(fight, "attack");
        const shot = action(fight, "BLOOD SHOT");
        expect(shot.dice).toBe("2d3+1");
        S.strike(fight, shot);
        S.advance(fight, dice([1, 3], 3));
        expect(fight.lastRoll.dice).toEqual([1, 3]);
        let history = S.timeline(fight);
        if (replacement) {
            history = S.transition(history, "Shadow Luck", state => S.modifyDamageDice(state, "shadowLuck", 0, [0]));
            expect(S.damagePools(history.present)[0].dice).toEqual([6, 3]);
            expect(S.undo(history).present.usages.shadowLuck).toBeUndefined();
            expect(S.redo(S.undo(history)).present.usages.shadowLuck.count).toBe(1);
        }
        expect(S.advance(history.present)).toMatchObject({ packets: [replacement ? 10 : 5], bypass: true });
        S.advance(history.present);
        expect(history.present.enemy.counters.bleed).toBe(replacement ? 2 : 1);
    }
});

test("Impaling Gore pays the Grafted Flesh cost and Arterial Snare heals from counters removed", () => {
    const shield = weapon("GNARLY SHIELD");
    expect(() => start(1, 96, "IMPALING GORE", hero({ might: 5 }), [], shield)).toThrow("one-handed");
    expect(action(start(1, 96, "IMPALING GORE", hero({ might: 5 })), "ARTERIAL SNARE").cost).toBe(4);
    const fight = start(1, 96, "IMPALING GORE", hero(), [], shield);
    S.addCounters(fight, "enemy", "frost", 2);
    S.addCounters(fight, "enemy", "curse", 2);
    until(fight, "defend");
    defend(fight);
    until(fight, "attack");
    const result = strike(fight, "ARTERIAL SNARE", low);
    expect(result.bypass).toBe(true);
    expect(fight.hero.stamina).toBe(38);
    expect(fight.hero.health).toBe(41); // Gale Guardian reflects one, then Snare heals two.
    expect(Object.values(fight.enemy.counters).every(value => !value)).toBe(true);
});

test("Grave Momentum pays two combat actions with health and supports undo and redo", () => {
    const augment = find("augments", "GRAVE MOMENTUM");
    expect(S.findAbility(C.abilities, augment.name, augment)).toMatchObject({ book: 4, page: 119, entry: 290, cost: "weapon" });
    expect(S.findAbility(C.abilities, augment.name, { book: 4, page: 197 }).cost).toBe("weapon");
    const augmented = S.applyAugment(weapon("LUNAR DANCE"), "weapon", augment);
    expect(S.canUseGraveAugment(start(2, 492, augmented), "graveMomentum")).toBe(false);
    let fight = start(2, 492, augmented, hero(), ["dark"], weapon("NEW MOON"));
    until(fight, "defend");
    defend(fight);
    until(fight, "attack");
    const active = S.transition(S.timeline(fight), "Grave Momentum", state => S.useGraveAugment(state, "graveMomentum"));
    const paid = S.transition(active, "Silver Edge", state => S.strike(state, action(state, "SILVER EDGE")));
    expect([paid.present.hero.health, paid.present.hero.stamina, paid.present.graveMomentum]).toEqual([37, 40, 1]);
    expect(S.undo(paid).present.graveMomentum).toBe(2);
    expect(S.redo(S.undo(paid)).present).toEqual(paid.present);
    fight = paid.present;
    until(fight, "heroDamage");
    until(fight, "defend", high);
    defend(fight);
    until(fight, "attack");
    strike(fight, "ECLIPSE", low);
    expect([fight.hero.health, fight.hero.spirit, fight.graveMomentum]).toEqual([34, 40, 0]);
    until(fight, "defend");
    defend(fight);
    until(fight, "attack");
    strike(fight, "SILVER EDGE", low);
    expect(fight.hero.stamina).toBe(37);
    expect(() => S.useGraveAugment(fight, "graveMomentum")).toThrow("unavailable");
});

test("Grave Resolve redirects damage after armour for one round and undo restores the pool", () => {
    const augment = find("augments", "GRAVE RESOLVE");
    expect(S.findAbility(C.abilities, augment.name, augment)).toMatchObject({ book: 4, page: 119, entry: 290, cost: "armour" });
    expect(S.findAbility(C.abilities, augment.name, { book: 4, page: 197 }).cost).toBe("armour");
    const armour = find("armour", "BEAST FUR");
    const armourItem = S.applyAugment(armour, "armour", augment);
    const fight = start(2, 492, "RIME SPEAR", hero({ armour: armour.armour, armourItem }), ["dark"]);
    until(fight, "defend");
    S.defend(fight, "take");
    const resolve = S.transition(S.timeline(fight), "Grave Resolve", state => S.useGraveAugment(state, "graveResolve", "spirit"));
    const struck = S.transition(resolve, "Take hit", state => S.advance(state));
    expect([struck.present.hero.health, struck.present.hero.spirit]).toEqual([40, 36]);
    expect(S.undo(struck).present.hero.spirit).toBe(40);
    expect(S.redo(S.undo(struck)).present).toEqual(struck.present);
    until(struck.present, "defend");
    S.defend(struck.present, "take");
    expect(S.advance(struck.present).after).toBe(35);
    expect(S.canUseGraveAugment(struck.present, "graveResolve")).toBe(false);
});

test("Mind Drench from Bitter Legacy uses the broken roll once, without double counting the saved checklist entry", () => {
    const character = hero({ spirit: 0, passives: ["Mind Drench", "Tainted Spirit"] });
    const augmented = S.applyAugment(weapon("RIME SPEAR"), "weapon", find("augments", "BITTER LEGACY"));
    for (const [gear, health, drenched] of [[weapon("RIME SPEAR"), 30, 0], [augmented, 28, 1]]) {
        const fight = start(1, 412, gear, character);
        until(fight, "defend", dice([1, 2, 3, 4, 5, 6]));
        expect([fight.hero.health, fight.enemy.health, fight.enemy.counters.drenched]).toEqual([37, health, drenched]);
    }
});

test("Lunation offers both printed rewards after damage and restores the choice on undo", () => {
    const fight = start(2, 492, "LUNAR DANCE");
    until(fight, "defend");
    defend(fight);
    until(fight, "attack");
    strike(fight, "LUNATION", low);
    const choice = S.timeline(fight);
    for (const [resource, amount] of [["health", 2], ["spirit", 3]]) {
        const history = S.transition(choice, "Lunation", state => S.chooseLunation(state, resource));
        expect(history.present.hero[resource]).toBe(fight.hero[resource] + amount);
        expect(S.undo(history).present.pending).toEqual([{ kind: "lunation" }]);
        expect(S.redo(S.undo(history)).present).toEqual(history.present);
    }
});

function ready(fight) {
    until(fight, "defend");
    defend(fight);
    while (fight.pending[0]?.kind === "strikeChoice" && fight.pending[0].optional) S.chooseStrikeEffect(fight, "skip");
    until(fight, "attack");
    return fight;
}

test("Gale Guardian resolves both Skewer sets, armour, reflection, and undo", () => {
    const fight = ready(start(1, 96, "CUETZPAL SPINE"));
    S.strike(fight, action(fight, "SKEWER"));
    until(fight, "heroDamage");
    S.advance(fight, dice([6, 5, 4, 3]));
    const applied = S.transition(S.timeline(fight), "Apply Skewer", state => S.advance(state));
    expect(S.damagePools(fight).map(pool => pool.total)).toEqual([6, 7]);
    expect([applied.present.enemy.health, applied.present.hero.health, applied.present.hero.stamina]).toEqual([22, 39, 37]);
    expect(S.undo(applied).present.enemy.health).toBe(28);
    expect(S.redo(S.undo(applied)).present.enemy.health).toBe(22);
    const next = applied.present;
    until(next, "defend");
    expect(S.currentAttack(next).name).toBe("Shield Slam");
});

test("Blood Hunter enforces Espada de Dios and Faithful Guard rerolls the next failed parry", () => {
    expect(() => start(2, 68, "CUETZPAL SPINE")).toThrow("Espada de Dios");
    const fight = start(2, 68, "ESPADA DE DIOS");
    until(fight, "defend", low);
    defend(fight);
    until(fight, "attack");
    expect(strike(fight, "FAITHFUL GUARD")).toMatchObject({ before: 45, after: 38 });
    expect(fight.hero.spirit).toBe(38);
    until(fight, "defend", low);
    S.defend(fight, "parry");
    S.advance(fight, low);
    expect(fight.rollReview.offer.id).toBe("faithfulGuard");
    S.rerollDice(fight, [0, 1], high);
    until(fight, "attack");
    expect(strike(fight, "SLASHING EDGE", dice([6, 4]))).toMatchObject({ before: 38, after: 27 });
});

test("Tonalnan reaches Solar Flare in order; each successful free evade triggers Side Swipe", () => {
    const fight = start(2, 492, "BONE SPLINTER", hero({ agility: 2 }));
    for (const name of ["Burning Plunge", "Sweeping Talons", "Rising Lift"]) {
        until(fight, "defend");
        expect(S.currentAttack(fight).name).toBe(name);
        defend(fight);
        until(fight, "attack");
        S.endStrike(fight);
    }
    until(fight, "defend");
    expect(S.currentAttack(fight).evadeChecks).toEqual([7, 7]);
    defend(fight, "evade");
    expect(fight.phase).toBe("defend");
    expect(fight.pending[0].kind).toBe("evadeDamage");
    const swipe = S.transition(S.timeline(fight), "Side Swipe", state => S.advance(state));
    expect(swipe.present.enemy.health).toBe(58);
    expect(S.undo(swipe).present.enemy.health).toBe(60);
    expect(S.redo(S.undo(swipe)).present.enemy.health).toBe(58);
    defend(swipe.present, "evade");
    until(swipe.present, "roundStart");
    expect([swipe.present.enemy.health, swipe.present.hero.health, swipe.present.freeEvades]).toEqual([56, 40, 0]);
});

test("Xipe's first skin takes six counters before Crimson Swipe can stack new bleed", () => {
    const fight = start(3, 498, "WOLFEN TOOTH");
    for (let round = 1; round <= 4; round++) {
        until(fight, "defend");
        if (S.canDefend(fight, "parry")) {
            defend(fight);
            until(fight, "attack");
            strike(fight, "PUNCTURE");
        } else defend(fight, "evade");
        until(fight, "roundStart");
    }
    expect([fight.enemy.health, fight.enemy.armour, fight.enemy.skins, fight.enemy.counters.bleed]).toEqual([89, 3, 3, 1]);
});

test("Yoatzin changes from downed to standing and back across five rounds", () => {
    const fight = start(4, 146, "TAXCALAN STONE", hero(), ["dark"]);
    ready(fight);
    expect(strike(fight, "BLACK LIGHTNING", dice([3, 3, 3, 5, 6, 4]))).toMatchObject({ before: 200, after: 194 });
    until(fight, "defend");
    expect(S.currentAttack(fight).name).toBe("Falling Debris");
    defend(fight, "evade");
    until(fight, "roundStart", dice([3]));
    for (const name of ["Headstrong Obsidian", "Earthshaker Stomps"]) {
        ready(fight);
        expect(S.currentAttack(fight).name).toBe(name);
        S.endStrike(fight);
    }
    until(fight, "defend");
    expect(S.currentAttack(fight).name).toMatch(/^Battering Ram/);
    defend(fight, "evade");
    until(fight, "roundStart", dice([5]));
    until(fight, "defend");
    expect(S.currentAttack(fight).name).toBe("Desperate Kicks");
});

const immediateWeaponEffects = [
    ["PRIEST’S INCISOR", "BLOOD THIRSTER", { health: 1, accuracy: -1 }],
    ["CHIMING STAFF", "HARMONIOUS", { health: 1 }],
    ["CHIMING STAFF", "SKY MANTRA", { spirit: 3 }],
    ["BONE GRAVE", "BREAKER", { armour: 0, accuracy: -1 }],
    ["MARTILLO DE SANGRE", "BREAKER", { armour: 0, accuracy: -1 }],
    ["RIME SPEAR", "COLD TOUCH", { counters: { frost: 2 } }],
    ["BITTER SPITE", "COLD TOUCH", { counters: { frost: 2 } }],
    ["MAW JAW", "RAZOR TOOTH", { counters: { bleed: 1 }, own: { bleed: 1 } }],
    ["BITTER SPITE", "RAZOR TOOTH", { counters: { bleed: 1 }, own: { bleed: 1 } }],
    ["CORAL’S MERCY", "DROWNED EDGE", { condition: "drenched", bonus: 6 }],
    ["TIDEBOUND MERCY", "DROWNED EDGE", { condition: "drenched", bonus: 6 }],
    ["SUN SPEAR", "ASH DANCE", { evade: 1 }],
    ["BLOOD HARVEST", "REAPER", { counters: { bleed: 1 }, accuracy: -1 }],
    ["WYRM PRONG", "BLAZING TEETH", { counters: { bleed: 4 }, bonus: 2, accuracy: -2, elements: ["fire"], encounter: [4, 146], armour: 4 }],
    ["CHOTRIXIA STINGER", "LEECHING STRIKE", { stamina: 2 }],
    ["TIDEBOUND MERCY", "SALTED WOUND", { counters: { bleed: 1, drenched: 2 } }],
    ["BRINE HOOK", "SALTED WOUND", { counters: { bleed: 1, drenched: 2 } }],
    ["BLOOD MOON BRIDE", "BLOOD FRENZY", { setup: { bleed: 3 }, bonus: 3, health: 1 }],
    ["RED OATH", "SEVERING ARC", { counters: { bleed: 3 }, accuracy: -1 }],
    ["RED OATH", "OATH BREAKER", { health: -1, bypass: true, counters: { bleed: 1 } }],
    ["SANGUINE SHIV", "BLOODSTREAM", { bypass: true, counters: { bleed: 1 } }],
    ["STAFF OF LAMENT", "MISERY CORD", { health: 7, counters: { curse: 2 } }],
    ["DRIFTWOOD STAVE", "SANDSTORM SURGE", { condition: "drenched", bonus: 3, counters: { lightning: 2 } }],
    ["FRIGID EDGE", "WINTER’S BITE", { counters: { frost: 2 }, accuracy: -1 }],
    ["EYE SAW", "BLOOD DRIVE", { counters: { bleed: 2 }, condition: "curse", accuracy: -1 }],
    ["EYE SAW", "SHOCKING SIGHT", { counters: { lightning: 1, curse: 1 } }],
    ["SCORNFUL YIELD", "GRIM REAPER", { counters: { bleed: 2 }, accuracy: -1 }],
    ["LIGHTNING ROD", "CHARGED WRATH", { counters: { lightning: 2 }, own: { lightning: 2 } }],
    ["TORCHBEARER", "ASHEN BRAND", { counters: { curse: 1, bleed: 1 } }],
    ["CRADLE CLAW", "CURSED EDGE", { counters: { bleed: 2 }, condition: "curse" }],
    ["CEMICAN", "CURSED EDGE", { counters: { bleed: 2 }, condition: "curse" }],
    ["SPLINTERED SONG", "ECHO SLASH", { condition: "curse", bonus: 3, stamina: 3 }],
    ["APOCALYPTO", "JADE TEETH", { counters: { curse: 2, bleed: 1 }, accuracy: -1 }],
    ["CEMICAN", "SERPENT’S KISS", { counters: { curse: 3, venom: 3 } }],
    ["IMPALING GORE", "SPINNING SLASH", { counters: { bleed: 3, venom: 3 }, accuracy: -1 }],
    ["DARK CRYSTAL", "CHILLING DARK", { elements: ["dark", "earth"], counters: { curse: 2, frost: 2 } }]
];

for (const [name, move, effect] of immediateWeaponEffects) {
    test(name + " · " + move + " applies its printed effect", () => {
        const card = weapon(name);
        const printed = card.actions.find(item => item.name === move);
        const fight = start(...(effect.encounter ?? [2, 492]), card, hero(), effect.elements ?? printed.elements);
        for (const [status, amount] of Object.entries(effect.setup ?? {})) S.addCounters(fight, "enemy", status, amount);
        if (effect.condition) {
            S.addCounters(fight, "enemy", effect.condition, 6);
            S.advance(fight);
            expect(fight.enemy.conditions[effect.condition]).toBe(true);
        }
        ready(fight);
        const selected = action(fight, move);
        S.strike(fight, selected);
        S.advance(fight, high);
        expect(fight.lastRoll.total).toBe(18 + (effect.accuracy ?? 0));
        S.advance(fight, high);
        const result = S.advance(fight, high);
        while (fight.pending.length) S.advance(fight, high);
        expect(result.packets).toEqual([S.roll(printed.dice, high).total + (effect.bonus ?? 0)]);
        expect(result.bypass).toBe(effect.bypass ?? false);
        expect(fight.hero.health).toBe(40 + (effect.health ?? 0));
        expect(fight.hero.stamina).toBe(40 - (selected.resource === "stamina" ? selected.cost : 0) + (effect.stamina ?? 0));
        expect(fight.hero.spirit).toBe(40 - (selected.resource === "spirit" ? selected.cost : 0) + (effect.spirit ?? 0));
        expect(fight.freeEvades).toBe(6 + (effect.evade ?? 0));
        expect(fight.enemy.armour).toBe(effect.armour ?? 1);
        expect(fight.enemy.counters).toMatchObject(effect.counters ?? {});
        expect(fight.hero.counters).toMatchObject(effect.own ?? {});
    });
}

test("Invading Reach penalizes only the following round's evade by 3", () => {
    const fight = ready(start(2, 492, "BONE SPEAR"));
    strike(fight, "INVADING REACH", low);
    until(fight, "defend");
    defend(fight, "evade", dice([1, 2]));
    expect(fight.lastRoll.total).toBe(9);
    expect(fight.hit).toBe(true);
    until(fight, "defend");
    defend(fight, "evade", dice([1, 2]));
    expect(fight.hit).toBe(false);
});

test("Athletics improves High Vault and its successful hit adds 2d3 to the next Mid-Air Swing", () => {
    const fight = ready(start(2, 492, "WIND GLAIVE", hero({ talents: ["Athletics"] }), ["wind"]));
    S.strike(fight, action(fight, "HIGH VAULT"));
    S.advance(fight, high);
    expect(fight.lastRoll.total).toBe(19);
    S.advance(fight, low);
    S.advance(fight);
    S.advance(fight);
    ready(fight);
    expect(strike(fight, "MID-AIR SWING").packets).toEqual([15]);
    ready(fight);
    expect(strike(fight, "MID-AIR SWING", low).packets).toEqual([3]);
});

test("Celestial Cyclone adds 1d3 on the round after a successful Wind Rush", () => {
    const fight = start(2, 492, "VEIL PIERCER", hero({ codices: [find("codices", "RAGGED STRIPS")] }), ["wind"]);
    until(fight, "defend");
    S.useSupply(fight, "codices", 0);
    defend(fight, "evade");
    ready(fight);
    expect(strike(fight, "CELESTIAL CYCLONE").packets).toEqual([17]);
    ready(fight);
    expect(strike(fight, "CELESTIAL CYCLONE", low).packets).toEqual([4]);
});

test("Tidal Pool adds two drenched and turns a next-round near-miss parry into a success", () => {
    const fight = ready(start(2, 492, "DRIFTWOOD STAVE", hero(), ["water"]));
    strike(fight, "TIDAL POOL", low);
    expect(fight.enemy.counters.drenched).toBe(2);
    until(fight, "defend");
    defend(fight, "parry", dice([1, 2]));
    expect(fight.lastRoll.total).toBe(9);
    expect(fight.hit).toBe(false);
});

test("Barbed Lightning clears lightning, applies bypass packets, and consumes its single use", () => {
    const fight = start(2, 492, "RAPTOR’S THUNDER");
    S.addCounters(fight, "hero", "lightning", 2);
    S.addCounters(fight, "enemy", "lightning", 3);
    ready(fight);
    const result = strike(fight, "BARBED LIGHTNING", low);
    expect([fight.hero.spirit, fight.hero.health, fight.enemy.health]).toEqual([36, 35, result.after - 10]);
    expect([fight.hero.counters.lightning, fight.enemy.counters.lightning]).toEqual([0, 0]);
    ready(fight);
    expect(() => S.strike(fight, action(fight, "BARBED LIGHTNING"))).toThrow("once per fight");
});

test("Poison Skin triggers on the first unblocked hit, and never again in that fight", () => {
    const armourItem = find("armour", "SERPENTSCALE JERKIN");
    const fight = start(2, 492, "RIME SPEAR", hero({ armourItem, armour: armourItem.armour }));
    for (let i = 0; i < 2; i++) {
        until(fight, "defend");
        S.defend(fight, "take");
        S.advance(fight);
        expect(fight.enemy.counters.venom).toBe(2);
    }
});

test("Surefooted and Lucid Flame apply at setup without writing to the saved hero", () => {
    const character = hero({ talismans: [find("talismans", "PATHFINDER’S WAY"), find("talismans", "THE FIRST SPARK")] });
    const fight = start(1, 96, "RIME SPEAR", character);
    expect([fight.freeEvades, fight.hero.stamina, fight.hero.spirit]).toEqual([7, 42, 42]);
    expect([character.stamina, character.spirit]).toEqual([40, 40]);
});

test("Tidewalker reduces incoming counters; Drowned Blessing and Moon Radiant prevent their states", () => {
    const fight = start(1, 96, "RIME SPEAR", hero({ talismans: [find("talismans", "BLOODWATER CIRCLET")] }));
    S.addCounters(fight, "hero", "drenched", 1);
    expect(fight.hero.counters.drenched).toBe(0);
    S.addCounters(fight, "hero", "drenched", 3);
    expect(fight.hero.counters.drenched).toBe(2);
    const immune = start(1, 96, "RIME SPEAR", hero({
        passives: ["Moon Radiant"], talismans: [find("talismans", "RIPTIDE HEART")]
    }));
    S.addCounters(immune, "hero", "curse", 6);
    S.addCounters(immune, "hero", "drenched", 6);
    expect(immune.pending).toEqual([]);
    expect(immune.hero.counters).toMatchObject({ curse: 0, drenched: 0 });
});

test("Ash Limb, Moon Limb, Spirit Roots, Cursed Eye, and tainted passives apply their combat setup", () => {
    const passives = ["Ash Limb", "Moon Limb", "Spirit Roots", "Cursed Eye", "Dream Haze", "Spore Burn"];
    const fight = start(2, 492, "RIME SPEAR", hero({ passives, keywords: ["tainted"] }));
    expect(fight.hero.counters).toMatchObject({ bleed: 1, frost: 3 });
    expect(fight.enemy.counters.frost).toBe(1);
    expect(fight.freeEvades).toBe(4);
    S.invoke(fight, find("invocations", "INVOCATION OF WIND"));
    expect(fight.elements).toEqual(["wind", "fire", "earth", "water"]);
    until(fight, "defend");
    expect(fight.enemy.health).toBe(57);
    expect(start(2, 492, "RIME SPEAR", hero({ passives })).freeEvades).toBe(6);
});

test("Blood Tide triggers only with its named invocation", () => {
    for (const name of ["INVOCATION OF THE BLOOD TIDE", "INVOCATION OF WIND"]) {
        const fight = start(1, 96, "RIME SPEAR", hero({ passives: ["Blood Tide"] }));
        S.invoke(fight, find("invocations", name));
        const count = name.endsWith("BLOOD TIDE") ? 1 : 0;
        expect(fight.enemy.counters).toMatchObject({ bleed: count, curse: count });
    }
});

test("Immovable Mass checks Might in loadout, then blocks evade while equipped", () => {
    const shield = C.weapons.find(item => item.actions.some(move => move.name === "IMMOVABLE MASS"));
    expect(() => start(1, 96, "BONE SPLINTER", hero({ might: 5 }), [], shield)).toThrow("+6 Might");
    const fight = start(1, 96, "BONE SPLINTER", hero(), [], shield);
    until(fight, "defend");
    expect(S.canDefend(fight, "evade")).toBe(false);
    expect(S.canDefend(fight, "parry")).toBe(true);
});

test("Blood Mark increases six-counter bleed damage to seven", () => {
    const card = C.weapons.find(item => item.actions.some(move => move.name === "BLOOD MARK"));
    const fight = ready(start(2, 492, card));
    for (const side of ["hero", "enemy"]) {
        S.addCounters(fight, side, "bleed", 6);
        expect(S.advance(fight)).toMatchObject({ side, packets: [7], bypass: true });
    }
});

test("Boon of Flame deals its separate point on usage but Tonalnan's immunity blocks fire", () => {
    for (const [book, entry, fireImmune] of [[4, 146, false], [2, 492, true]]) {
        const fight = ready(start(book, entry, "WYRM PRONG", hero({ passives: ["Boon of Flame"] }), ["fire"]));
        const before = fight.enemy.health;
        S.strike(fight, action(fight, "BLAZING TEETH"));
        expect(fight.enemy.health).toBe(before - (fireImmune ? 0 : 1));
        until(fight, "heroDamage");
        S.advance(fight, high);
        expect(S.advance(fight).packets).toEqual([fireImmune ? 0 : 14]);
        expect(fight.pending.length).toBe(fireImmune ? 0 : 1);
    }
});

test("Berserker blocks carried items and codices at 10 health", () => {
    const fight = start(1, 96, "RIME SPEAR", hero({
        health: 10, passives: ["Berserker"], inventory: [find("inventory", "MAGUEY THORNS")],
        codices: [find("codices", "ROTTED BARK")]
    }));
    until(fight, "defend");
    for (const key of ["inventory", "codices"]) expect(() => S.useSupply(fight, key, 0)).toThrow("Berserker");
});

test("Maguey Thorns pays blood for spirit and Hair of the Coyote pulses each round", () => {
    const character = hero({ inventory: [find("inventory", "MAGUEY THORNS"), find("inventory", "HAIR OF THE COYOTE")] });
    const fight = start(4, 369, "TANGLEBOW", character);
    until(fight, "defend");
    expect(() => S.useSupply(fight, "inventory", 1)).toThrow("ranged weapon");
    const blood = S.transition(S.timeline(fight), "Bloodletting", state => S.useSupply(state, "inventory", 0));
    expect([blood.present.hero.health, blood.present.hero.spirit, blood.present.supplies.inventory.length]).toEqual([38, 46, 1]);
    expect(S.undo(blood).present.supplies.inventory).toHaveLength(2);

    const coyote = start(4, 369, "TANGLEBOW", character);
    expect(coyote.coyoteCall).toBeUndefined();
    const ordinary = start(1, 169, "RIME SPEAR", character);
    const health = ordinary.enemy.health;
    until(ordinary, "defend");
    S.useSupply(ordinary, "inventory", 1);
    for (let rounds = 1; rounds <= 2; rounds++) {
        defend(ordinary, S.canDefend(ordinary, "parry") ? "parry" : "evade");
        if (ordinary.response === "parry") {
            until(ordinary, "attack");
            S.endStrike(ordinary);
        }
        until(ordinary, "roundStart");
        expect(ordinary.enemy.health).toBe(health - rounds);
        if (rounds < 2) until(ordinary, "defend");
    }
});

test("Simian Arrows adds two bow ammo once per fight and undo returns the charge", () => {
    const arrows = find("inventory", "SIMIAN ARROWS");
    const fight = start(4, 369, "TANGLEBOW", hero({ inventory: [arrows] }));
    until(fight, "defend");
    const loaded = S.transition(S.timeline(fight), "Relentless Barrage", state => S.useSupply(state, "inventory", 0));
    expect([loaded.present.ammo, loaded.present.supplies.inventory[0].uses]).toEqual([5, 2]);
    expect([S.undo(loaded).present.ammo, S.undo(loaded).present.supplies.inventory[0].uses]).toEqual([3, 3]);
    defend(loaded.present, "evade");
    until(loaded.present, "attack");
    strike(loaded.present, "VINE SHOT");
    until(loaded.present, "defend");
    expect(() => S.useSupply(loaded.present, "inventory", 0)).toThrow("once per fight");
});

test("Moonshine Opal adds Will in the current round only", () => {
    const fight = ready(start(2, 492, "CHIMING STAFF", hero({ inventory: [find("inventory", "MOONSHINE OPAL")] })));
    S.useSupply(fight, "inventory", 0);
    for (const total of [20, 18]) {
        S.strike(fight, action(fight, "HARMONIOUS"));
        S.advance(fight, high);
        expect(fight.lastRoll.total).toBe(total);
        S.advance(fight, low);
        S.advance(fight);
        S.advance(fight);
        if (total === 20) ready(fight);
    }
});

test("Heartwood and Bright Spark grant invocation elements, lower cost, and spend a free first codex", () => {
    const shield = weapon("VERDANT BULWARK");
    const gear = hero({ talismans: [find("talismans", "SCHOLAR’S MEDALLION")],
        codices: [find("codices", "TIDAL PRAYER")] });
    const fight = start(2, 492, "BONE SPLINTER", gear, [], shield);
    S.invoke(fight, find("invocations", "INVOCATION OF WIND"));
    expect(fight.elements).toEqual(["wind", "earth", "water"]);
    expect(fight.hero.spirit).toBe(42);
    for (const expected of [42, 39]) {
        until(fight, "defend");
        S.defend(fight, "take");
        expect(S.useSupply(fight, "codices", 0)).toBe(true);
        expect(fight.hero.spirit).toBe(expected);
        expect(S.advance(fight).packets).toEqual([1]);
        if (expected === 42) until(fight, "roundStart");
    }
    expect(fight.supplies.codices[0].uses).toBe(1);
});

test("Flayed Script uses its Book 1 local cost while Shaking Tome retaliates through armour", () => {
    for (const [name, elements, incoming, retaliation] of [
        ["FLAYED SCRIPT", ["wind"], 1, 0],
        ["SHAKING TOME", ["earth"], 3, 6]
    ]) {
        const fight = start(2, 492, "RIME SPEAR", hero({ codices: [find("codices", name)] }), elements);
        until(fight, "defend");
        S.defend(fight, "take");
        S.useSupply(fight, "codices", 0, high);
        expect(fight.hero.spirit).toBe(37);
        expect(fight.enemy.health).toBe(60 - retaliation);
        expect(S.advance(fight).packets).toEqual([incoming]);
    }
});

test("Haste spends a codex charge to roll three dice for one evade", () => {
    const fight = start(2, 492, "RIME SPEAR", hero({ codices: [find("codices", "RESTLESS BALSA")] }), ["wind"]);
    until(fight, "defend");
    S.useSupply(fight, "codices", 0);
    defend(fight, "evade", dice([1, 1, 1]));
    expect([fight.lastRoll.dice.length, fight.hit, fight.hero.spirit]).toEqual([3, false, 38]);
    until(fight, "defend");
    defend(fight, "evade", dice([1, 1]));
    expect(fight.lastRoll.dice).toEqual([1, 1]);
});

test("Stitch in Time heals and offers a resource choice with undo", () => {
    const fight = start(2, 492, "RIME SPEAR", hero({ codices: [find("codices", "BRANDED FLESH")] }));
    until(fight, "defend");
    const cast = S.transition(S.timeline(fight), "Cast Stitch in Time", state => S.useSupply(state, "codices", 0));
    expect([cast.present.hero.health, cast.present.hero.spirit]).toEqual([44, 37]);
    const chosen = S.transition(cast, "Choose stamina", state => S.chooseResource(state, "stamina"));
    expect(chosen.present.hero.stamina).toBe(42);
    expect(S.undo(chosen).present.pending[0].name).toBe("Stitch in Time");
    expect(S.redo(S.undo(chosen)).present).toEqual(chosen.present);
    expect(S.undo(cast).present.supplies.codices).toEqual(fight.supplies.codices);
});

test("Drowned Wisdom's Undertow applies drenched and deals its follow-up at the end of the next round", () => {
    const fight = ready(start(2, 492, "RIME SPEAR", hero({ codices: [find("codices", "DROWNED WISDOM")] }), ["water"]));
    S.useSupply(fight, "codices", 0);
    until(fight, "heroDamage");
    S.advance(fight, high);
    expect(S.advance(fight).after).toBe(52);
    until(fight, "roundStart");
    expect([fight.enemy.health, fight.enemy.counters.drenched, fight.hero.spirit]).toEqual([52, 1, 37]);
    ready(fight);
    S.endStrike(fight);
    until(fight, "roundStart");
    expect(fight.enemy.health).toBe(44);
    expect(fight.undertows).toEqual([]);
});

test("Rapture checks the opponent's bleed before offering its printed choice", () => {
    for (const bleed of [2, 3]) {
        const fight = ready(start(2, 492, "RIME SPEAR", hero({ codices: [find("codices", "BLOODIED STITCHES")] }), ["dark"]));
        S.addCounters(fight, "enemy", "bleed", bleed);
        S.useSupply(fight, "codices", 0);
        until(fight, "heroDamage");
        S.advance(fight, low);
        S.advance(fight);
        S.advance(fight);
        expect(fight.pending.length).toBe(bleed === 3 ? 1 : 0);
        if (bleed === 3) {
            S.chooseResource(fight, "spirit");
            expect(fight.hero.spirit).toBe(42);
        }
    }
});

function rollWeaponChoice(fight, move, random = high) {
    S.strike(fight, action(fight, move));
    until(fight, "heroDamage");
    S.advance(fight, random);
    const result = S.advance(fight, high);
    if (fight.pending[0]?.kind === "weapon") S.advance(fight, high);
    return result;
}

test("Rupture's armour bypass and its bleed or venom choice are separate undoable steps", () => {
    const fight = ready(start(2, 492, "CHOTRIXIA STINGER"));
    expect(rollWeaponChoice(fight, "RUPTURE", low)).toMatchObject({ bypass: true, packets: [3] });
    const pending = S.timeline(fight);
    for (const type of ["bleed", "venom"]) {
        const applied = S.transition(pending, "Apply " + type, state => S.chooseCounter(state, type));
        expect(applied.present.enemy.counters[type]).toBe(1);
        expect(S.undo(applied).present.pending[0].name).toBe("Rupture");
        expect(S.redo(S.undo(applied)).present).toEqual(applied.present);
    }
});

test("Nature's Wrath gives a separate counter choice for each high die", () => {
    const fight = ready(start(2, 492, "CRADLE CLAW", hero(), ["earth"]));
    rollWeaponChoice(fight, "NATURE’S WRATH", dice([5, 6]));
    expect(fight.pending[0].remaining).toBe(2);
    S.chooseCounter(fight, "venom");
    S.chooseCounter(fight, "curse");
    expect(fight.pending).toEqual([]);
    expect(fight.enemy.counters).toMatchObject({ curse: 1, venom: 1 });
});

test("Silent Will clears two selected counters for both Veil Piercer and Vine Leaf Charm", () => {
    for (const useCodex of [false, true]) {
        const codices = useCodex ? [find("codices", "VINE LEAF CHARM")] : [];
        const fight = ready(start(2, 492, "VEIL PIERCER", hero({ codices })));
        S.addCounters(fight, "hero", "bleed", 2);
        S.addCounters(fight, "hero", "frost", 2);
        if (useCodex) {
            S.useSupply(fight, "codices", 0);
            until(fight, "heroDamage");
            S.advance(fight, high);
            expect(S.advance(fight).packets).toEqual([10]);
            S.advance(fight);
            expect(fight.supplies.codices[0].uses).toBe(codices[0].uses - 1);
        } else expect(rollWeaponChoice(fight, "SILENT WILL").packets).toEqual([12]);
        S.chooseCounter(fight, "bleed");
        S.chooseCounter(fight, "frost");
        expect(fight.hero.counters).toMatchObject({ bleed: 1, frost: 1 });
        expect(fight.hero.spirit).toBe(37);
    }
});

test("Virulence offers two resources only against a poisoned opponent", () => {
    const fight = start(2, 492, "ACALAN’S LEG", hero(), ["water"]);
    S.addCounters(fight, "enemy", "venom", 6);
    S.advance(fight);
    ready(fight);
    rollWeaponChoice(fight, "VIRULENCE");
    const taken = S.transition(S.timeline(fight), "Restore spirit", state => S.chooseResource(state, "spirit"));
    expect(taken.present.hero.spirit).toBe(39);
    expect(S.undo(taken).present.pending[0].name).toBe("Virulence");
});

test("Reverb Strike applies curse and can move one existing hero counter", () => {
    const fight = ready(start(2, 492, "SPLINTERED SONG", hero(), ["dark"]));
    S.addCounters(fight, "hero", "curse", 2);
    rollWeaponChoice(fight, "REVERB STRIKE");
    expect(fight.enemy.counters.curse).toBe(1);
    S.chooseStrikeEffect(fight, "transfer");
    expect([fight.hero.counters.curse, fight.enemy.counters.curse]).toEqual([1, 2]);
});

for (const name of ["WOVEN BLOOD", "FESTIVAL FLAYER"]) {
    test(name + " · Blood Mantra spends a chosen bleed counter to restore spirit", () => {
        const fight = ready(start(2, 492, name, hero(), ["wind"]));
        S.addCounters(fight, "hero", "bleed", 1);
        S.addCounters(fight, "enemy", "bleed", 2);
        rollWeaponChoice(fight, "BLOOD MANTRA");
        const paid = S.transition(S.timeline(fight), "Remove enemy bleed", state => S.chooseStrikeEffect(state, "enemy"));
        expect([paid.present.hero.counters.bleed, paid.present.enemy.counters.bleed, paid.present.hero.spirit]).toEqual([1, 1, 41]);
        expect(S.undo(paid).present.enemy.counters.bleed).toBe(2);
    });
}

test("Harmonic Cycles offers each eligible element branch after the hit", () => {
    const fight = ready(start(2, 492, "STAR OF THE AGES", hero(), ["earth", "wind"]));
    const result = rollWeaponChoice(fight, "HARMONIC CYCLES");
    const choice = S.timeline(fight);
    expect(S.transition(choice, "Heal", state => S.chooseStrikeEffect(state, "heal", high)).present.hero.health).toBe(43);
    expect(S.transition(choice, "Damage", state => S.chooseStrikeEffect(state, "damage", high)).present.enemy.health)
        .toBe(result.after - 2);
});

test("Hamstring Strike pays extra stamina to lower only the selected next-round check", () => {
    const fight = ready(start(2, 492, "LION’S LEAP"));
    rollWeaponChoice(fight, "HAMSTRING STRIKE");
    const choice = S.transition(S.timeline(fight), "Lower evade", state => S.chooseStrikeEffect(state, "evade"));
    expect(choice.present.hero.stamina).toBe(36);
    expect(S.undo(choice).present.hero.stamina).toBe(37);
    until(choice.present, "defend");
    defend(choice.present, "evade", dice([1, 1]));
    expect(choice.present.hit).toBe(false);
    expect(choice.present.defencePenalties[0]).toMatchObject({ from: 2, through: 2, modes: ["evade"] });
});

test("Crushing Blow lowers only next-round damage when the rolled total meets 13", () => {
    for (const [rollDamage, incoming] of [[high, 5], [low, 7]]) {
        const fight = ready(start(2, 492, "MARTILLO DE SANGRE"));
        rollWeaponChoice(fight, "CRUSHING BLOW", rollDamage);
        until(fight, "defend");
        S.defend(fight, "take");
        expect(S.advance(fight).packets).toEqual([incoming]);
        until(fight, "defend");
        S.defend(fight, "take");
        expect(S.advance(fight).packets).toEqual([6]);
    }
});

for (const name of ["MONKEY DO", "OBSIDIAN KNUCKLES"]) {
    test(name + " gives Kidney Shot's parry bonus only from the off hand", () => {
        const fighter = hero({ talents: ["Dual Wielding"] });
        for (const offHand of [false, true]) {
            const fight = S.start(fighter, encounter(2, 492),
                offHand ? [weapon("BONE SPLINTER"), weapon(name)] : [weapon(name)],
                [], "KIDNEY SHOT", C.talismans);
            ready(fight);
            rollWeaponChoice(fight, "KIDNEY SHOT");
            until(fight, "defend");
            defend(fight, "parry", dice([1, 2]));
            expect(fight.lastRoll.total).toBe(offHand ? 10 : 9);
            expect(fight.hit).toBe(!offHand);
        }
    });
}

test("Eye Storm uses one separate die for each of the three effect bands", () => {
    for (const [face, status, quantity] of [[2, "bleed", 1], [4, "lightning", 2], [6, "curse", 2]]) {
        const fight = ready(start(2, 492, "EYE SAW"));
        S.strike(fight, action(fight, "EYE STORM"));
        until(fight, "heroDamage");
        S.advance(fight, low);
        expect(S.advance(fight).bypass).toBe(true);
        S.advance(fight, dice([face]));
        expect(fight.enemy.counters[status]).toBe(quantity);
    }
});

test("Elemental Burst adds one d3 per removed hero lightning counter", () => {
    const fight = ready(start(2, 492, "LIGHTNING ROD"));
    S.addCounters(fight, "hero", "lightning", 3);
    expect(rollWeaponChoice(fight, "ELEMENTAL BURST").packets).toEqual([14]);
    expect(fight.hero.counters.lightning).toBe(0);
});

test("Phantom Cut deals a second bypass packet and applies frost when it deals six", () => {
    const fight = ready(start(2, 492, "OUTER LIMITS", hero(), ["dark"]));
    const result = rollWeaponChoice(fight, "PHANTOM CUT", low);
    expect(result.armour).toBe(1);
    expect(fight.enemy.health).toBe(result.after - 6);
    expect(fight.enemy.counters.frost).toBe(2);
});

test("Night Mind and Stone Ripper require their elements and trigger only on free evades", () => {
    const gear = hero({ talismans: [find("talismans", "ANGUISHED TEAR")] });
    for (const elements of [[], ["dark", "earth"]]) {
        const fight = start(1, 96, "OBSIDIAN KNUCKLES", gear, elements);
        until(fight, "defend");
        defend(fight, "evade");
        until(fight, "roundStart");
        const active = elements.length > 0;
        expect(fight.enemy.health).toBe(active ? 24 : 28);
        expect(fight.enemy.counters).toMatchObject({ curse: active ? 3 : 2, venom: active ? 1 : 0 });
    }
});

test("Slippery and Blind Devotion offer undoable overrides only for a failed roll", () => {
    const armourItem = find("armour", "BLOODIED MANTLE");
    const fight = start(2, 492, "RIME SPEAR", hero({ agility: 2, armourItem, passives: ["Blind Devotion"] }));
    until(fight, "defend");
    S.defend(fight, "evade");
    S.advance(fight, low);
    expect(S.reviewSuccessOptions(fight).map(option => option.id)).toEqual(["slippery", "blindDevotion"]);
    const before = S.timeline(fight);
    for (const [id, cost] of [["slippery", 0], ["blindDevotion", 2]]) {
        const after = S.transition(before, id, state => S.acceptWithAbility(state, id));
        expect([after.present.hit, after.present.hero.spirit, after.present.usages[id].count]).toEqual([false, 40 - cost, 1]);
        expect(S.undo(after).present.phase).toBe("reviewRoll");
    }
});

test("Artful Dodger succeeds without a roll, spends a free evade, and restores both resources", () => {
    const fight = start(2, 492, "RIME SPEAR", hero({ talismans: [find("talismans", "GRAVEROBBER’S RING")] }));
    until(fight, "defend");
    const history = S.transition(S.timeline(fight), "Artful Dodger", S.artfulDodge);
    expect([history.present.hit, history.present.freeEvades, history.present.hero.stamina, history.present.hero.spirit])
        .toEqual([false, 6, 44, 44]);
    expect(S.undo(history).present.freeEvades).toBe(7);
    until(history.present, "defend");
    expect(S.canArtfulDodge(history.present)).toBe(false);
});

test("Perfect Block offers a bypass packet on exact parry totals only", () => {
    for (const name of ["PAVISE BUCKLER", "UNTAMED BULWARK"]) {
        const shield = weapon(name);
        const fight = start(1, 96, "BONE SPLINTER", hero(), [], shield);
        until(fight, "defend");
        defend(fight, "parry", dice([1, 1]));
        const exact = S.transition(S.timeline(fight), "Perfect Block", state => S.chooseStrikeEffect(state, "damage"));
        expect(exact.present.enemy.health).toBe(27);
        expect(S.undo(exact).present.enemy.health).toBe(28);
    }
});

test("Tarnished Pride improves the Might attack in the same round as a failed parry", () => {
    const armourItem = find("armour", "CASTILIAN LION-GUARD");
    const fight = start(2, 492, "RIME SPEAR", hero({ armourItem }));
    until(fight, "defend");
    defend(fight, "parry", low);
    expect(fight.hit).toBe(true);
    until(fight, "attack");
    S.strike(fight, action(fight, "COLD TOUCH"));
    S.advance(fight, high);
    expect(fight.lastRoll.total).toBe(19);
});

test("Cold Dominion applies frost for becoming prone and becoming broken when water is active", () => {
    for (const resource of ["stamina", "spirit"]) {
        const fight = start(2, 492, "HUEMAC’S WRATH", hero({ [resource]: 0 }), ["water"]);
        S.advance(fight);
        expect(fight.enemy.counters.frost).toBe(1);
    }
});

test("Scaled Sheathe adds two to first-round parry and attack while carried", () => {
    const fight = start(2, 492, "RIME SPEAR", hero({ inventory: [find("inventory", "SCALED SHEATHE")] }));
    until(fight, "defend");
    defend(fight, "parry", low);
    expect(fight.lastRoll.total).toBe(10);
    until(fight, "attack");
    S.strike(fight, action(fight, "COLD TOUCH"));
    S.advance(fight, high);
    expect(fight.lastRoll.total).toBe(20);
    until(fight, "defend");
    defend(fight, "parry", low);
    expect(fight.lastRoll.total).toBe(8);
});

test("Snakeskin Grease modifies the reviewed evade and undo returns the charge", () => {
    const item = find("inventory", "SNAKESKIN GREASE");
    const fight = start(2, 492, "RIME SPEAR", hero({ inventory: [item] }));
    until(fight, "defend");
    S.defend(fight, "evade");
    S.advance(fight, low);
    const greased = S.transition(S.timeline(fight), "Snakeskin Grease", state => S.useSupply(state, "inventory", 0));
    expect(greased.present.lastRoll.total).toBe(10);
    expect(greased.present.supplies.inventory[0].uses).toBe(item.uses - 1);
    expect(S.undo(greased).present.lastRoll.total).toBe(8);
    until(greased.present, "roundStart");
    expect(greased.present.hero.health).toBe(40);
});

test("Luckstone spends a charge to reroll one d3 without changing the die type", () => {
    const item = find("inventory", "LUCKSTONE");
    const fight = ready(start(2, 492, "RIME SPEAR", hero({ inventory: [item] })));
    S.strike(fight, action(fight, "COLD TOUCH"));
    until(fight, "heroDamage");
    S.advance(fight, low);
    const reroll = S.damageDiceOptions(fight).find(option => option.name === "LUCKSTONE");
    const history = S.transition(S.timeline(fight), "Reroll one d3", state => S.modifyDamageDice(state, reroll.id, 0, [1], high));
    expect(S.damagePools(history.present)[0].dice).toEqual([1, 3, 1]);
    expect(history.present.supplies.inventory[0].uses).toBe(item.uses - 1);
    expect(S.undo(history).present.supplies.inventory[0].uses).toBe(item.uses);
});

test("Copper-wort lets the player pick two counters and keeps each pick undoable", () => {
    const fight = ready(start(2, 492, "RIME SPEAR", hero({ inventory: [find("inventory", "COPPER-WORT")] })));
    S.addCounters(fight, "hero", "bleed", 2);
    S.addCounters(fight, "hero", "frost", 2);
    S.useSupply(fight, "inventory", 0);
    S.chooseCounter(fight, "bleed");
    const picked = S.transition(S.timeline(fight), "Remove one frost", state => S.chooseCounter(state, "frost"));
    expect(picked.present.hero.counters).toMatchObject({ bleed: 1, frost: 1 });
    expect(S.undo(picked).present.pending[0].remaining).toBe(1);
});

test("Fire Rain counts only twos and threes; Cinder Blast adds two per die in the following round", () => {
    const fight = ready(start(4, 146, "XIUH’S FANG", hero(), ["fire"]));
    const rain = strike(fight, "FIRE RAIN", dice([2, 3, 6, 1]));
    expect(rain).toMatchObject({ packets: [5], bypass: true });
    expect(fight.hero.spirit).toBe(37);
    until(fight, "defend");
    // The next round in this encounter has no parry. Use another legal action sequence below.
    expect(S.currentAttack(fight).name).toBe("Falling Debris");
    defend(fight, "evade");
    until(fight, "roundStart", dice([3]));
    ready(fight);
    expect(strike(fight, "CINDER BLAST", low).packets).toEqual([2]);

    const cinder = ready(start(1, 169, "XIUH’S FANG", hero(), ["fire"]));
    strike(cinder, "FIRE RAIN", dice([2, 3, 6, 1]));
    ready(cinder);
    expect(strike(cinder, "CINDER BLAST", low).packets).toEqual([6]);
});

for (const name of ["SUN SPEAR", "HAND OF THE FALSE SUN"]) {
    test(name + " · Burning Step awards Will damage only if the player spends a free evade", () => {
        const fight = ready(start(1, 169, name, hero(), ["fire"]));
        S.strike(fight, action(fight, "BURNING STEP"));
        until(fight, "heroDamage");
        S.advance(fight, low);
        const base = S.damagePools(fight)[0].total;
        const boosted = S.transition(S.timeline(fight), "Spend free evade", state =>
            S.modifyDamageDice(state, "burningStep", 0));
        expect(S.damagePools(boosted.present)[0].total).toBe(base + 6);
        expect(boosted.present.freeEvades).toBe(5);
        expect(S.undo(boosted).present.freeEvades).toBe(6);
    });
}

for (const name of ["BLOOD HARVEST", "SCORNFUL YIELD"]) {
    test(name + " · Harvest adds Might and allows two bleed counters to be spent on healing", () => {
        const fight = ready(start(2, 492, name));
        S.addCounters(fight, "enemy", "bleed", 2);
        const selected = action(fight, "HARVEST");
        const result = rollWeaponChoice(fight, "HARVEST", low);
        expect(result.packets).toEqual([S.roll(selected.dice, low).total + 6]);
        S.chooseStrikeEffect(fight, "heal");
        expect([fight.hero.health, fight.enemy.counters.bleed]).toEqual([43, 0]);
    });
}

test("Wind Surge hits automatically and discounts the next stamina attack", () => {
    const fight = ready(start(2, 492, "HALE SONNET", hero(), ["wind"]));
    expect(strike(fight, "WIND SURGE", low)).toMatchObject({ packets: [2], bypass: true });
    expect(fight.hero.spirit).toBe(38);
    ready(fight);
    const attack = { name: "Basic Attack", cost: 1, resource: "stamina", attribute: "might", dice: "1d3", bypass: true };
    S.strike(fight, attack);
    expect(fight.hero.stamina).toBe(40);
    expect(fight.windSurge).toBeUndefined();
});

test("Stagger Shot succeeds automatically, improves next parry, and stops at two uses or while sodden", () => {
    const fight = ready(start(2, 492, "VIBORA NEGRA"));
    expect(strike(fight, "STAGGER SHOT", low)).toMatchObject({ packets: [6], bypass: true });
    until(fight, "defend");
    defend(fight, "parry", dice([1, 2]));
    expect(fight.hit).toBe(false);
    until(fight, "attack");
    strike(fight, "STAGGER SHOT", low);
    ready(fight);
    expect(() => S.strike(fight, action(fight, "STAGGER SHOT"))).toThrow("per-fight limit");
    S.addCounters(fight, "hero", "drenched", 6);
    S.advance(fight);
    expect(() => S.strike(fight, action(fight, "EXPLOSIVE SHOT"))).toThrow("sodden");
});

test("Explosive Shot takes self damage and skips the next ordered action", () => {
    const fight = ready(start(2, 492, "VIBORA NEGRA"));
    strike(fight, "EXPLOSIVE SHOT", low);
    expect([fight.hero.health, fight.hero.spirit]).toEqual([38, 37]);
    until(fight, "defend");
    expect(S.currentAttack(fight).name).toBe("Rising Lift");
});

test("Ripshot reduces armour for each six and Knockback penalizes two rounds after a hit", () => {
    const fight = ready(start(4, 146, "LEADER OF THE PACK"));
    expect(strike(fight, "RIPSHOT ROUND", dice([6, 6]))).toMatchObject({ packets: [13], bypass: true });
    expect(fight.enemy.armour).toBe(2);
    until(fight, "defend");
    defend(fight, "evade");
    until(fight, "roundStart", dice([3]));
    ready(fight);
    strike(fight, "UNSTABLE KNOCKBACK", low);
    expect(fight.hero.health).toBe(37);
    expect(fight.defencePenalties).toContainEqual({ from: 4, through: 5, increase: 2, modes: ["parry", "evade"] });
    expect(fight.usages.unstableKnockback.count).toBe(1);
});

test("Corpse Fingers uses Will and has the cursed bleed branch, while Jaguar Slash uses current bleed", () => {
    const corpse = start(2, 492, "SANGUINE GRASP", hero({ will: 4 }), ["earth"]);
    S.addCounters(corpse, "enemy", "curse", 6);
    S.advance(corpse);
    ready(corpse);
    expect(strike(corpse, "CORPSE FINGERS").packets).toEqual([4]);
    expect(corpse.enemy.counters.bleed).toBe(2);
    const jaguar = ready(start(2, 492, "MONKEY SAY", hero(), ["wind"]));
    S.addCounters(jaguar, "enemy", "bleed", 3);
    expect(strike(jaguar, "JAGUAR SLASH")).toMatchObject({ packets: [6], bypass: true });
});

test("Golden Quill and Nightshade Feather use their printed lightning, curse, and resource effects", () => {
    const gold = ready(start(4, 146, "GOLDEN QUILL", hero(), ["wind", "fire"]));
    strike(gold, "CUTTING WISDOM", low);
    expect(gold.enemy.counters.lightning).toBe(2);
    until(gold, "defend");
    defend(gold, "evade");
    until(gold, "roundStart", dice([3]));
    ready(gold);
    strike(gold, "RADIANT TRUTH", low);
    expect([gold.hero.stamina, gold.hero.spirit]).toEqual([41, 36]);

    const night = ready(start(2, 492, "NIGHTSHADE FEATHER", hero(), ["wind", "dark"]));
    expect(strike(night, "SOUL PIERCER", low).bypass).toBe(true);
    expect(night.enemy.counters).toMatchObject({ curse: 2, lightning: 1 });
    S.addCounters(night, "enemy", "curse", 4);
    S.advance(night);
    ready(night);
    expect(strike(night, "TAXCALAN KISS", low).bypass).toBe(true);
    expect(night.enemy.counters.bleed).toBe(3);
    ready(night);
    expect(() => S.strike(night, action(night, "TAXCALAN KISS"))).toThrow("once per fight");
});

test("Spectral Rime adds one damage per frost counter", () => {
    const fight = ready(start(2, 492, "RECKONING"));
    S.addCounters(fight, "enemy", "frost", 2);
    expect(strike(fight, "SPECTRAL RIME", low).packets).toEqual([6]);
});

test("Serpent Tongue discounts exactly one subsequent codex while a poisoned opponent is in play", () => {
    const codex = find("codices", "TIDAL PRAYER");
    const fight = start(2, 492, "BLOODFANG CANE", hero({ codices: [codex] }), ["water"]);
    S.addCounters(fight, "enemy", "venom", 6);
    S.advance(fight);
    ready(fight);
    strike(fight, "SERPENT TONGUE", low);
    for (const spirit of [35, 31]) {
        until(fight, "defend");
        S.defend(fight, "take");
        S.useSupply(fight, "codices", 0);
        expect(fight.hero.spirit).toBe(spirit);
        S.advance(fight);
    }
});

test("Predator's Step can restore a spent Rebound from the equipped off-hand weapon", () => {
    const fight = S.start(hero({ agility: 4, talents: ["Dual Wielding"] }), encounter(2, 492),
        [weapon("JAGUAR’S FALL"), weapon("LION’S LEAP")], ["wind"], "REBOUND");
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, low);
    S.acceptWithAbility(fight, "rebound");
    expect(fight.usages.rebound.count).toBe(1);
    until(fight, "attack");
    rollWeaponChoice(fight, "PREDATOR’S STEP");
    const restored = S.transition(S.timeline(fight), "Restore Rebound", state => S.chooseStrikeEffect(state, "restore"));
    expect(restored.present.usages.rebound).toBeUndefined();
    expect(S.undo(restored).present.usages.rebound.count).toBe(1);
});

test("Spirit Drain changes weapon costs at ten HP and stops the health drain at that threshold", () => {
    const fight = ready(start(2, 492, "SILENT GRIEVANCE", hero({ health: 10 })));
    strike(fight, "CRIMSON ARCS", low);
    expect(fight.hero.spirit).toBe(39);
    until(fight, "roundStart");
    expect(fight.hero.health).toBe(10);
});

test("Silent Flow adds Water; Healer, Penance, and Warded Blow apply from talismans", () => {
    const armourItem = find("armour", "SARGASSO CLOAK");
    const healer = find("talismans", "IXCHEL’S BAND");
    const penance = find("talismans", "ROSARY OF THE MARTYR");
    const fight = start(2, 492, "RIME SPEAR", hero({ armourItem, talismans: [healer, penance] }));
    S.invoke(fight, find("invocations", "INVOCATION OF WIND"));
    expect(fight.elements).toEqual(["wind", "water"]);
    S.addCounters(fight, "hero", "bleed", 2);
    const health = fight.hero.health;
    S.useGearAbility(fight, "healer");
    expect([fight.hero.health, fight.hero.spirit, fight.hero.counters.bleed]).toEqual([health + 4, 39, 1]);
    S.useGearAbility(fight, "penance");
    expect([fight.hero.health, fight.hero.spirit]).toEqual([health + 2, 45]);
    expect(() => S.useGearAbility(fight, "penance")).toThrow("unavailable");
    const warded = start(2, 492, "RIME SPEAR", hero({ talismans: [find("talismans", "WARDEN CHARM")] }));
    until(warded, "defend");
    S.useGearAbility(warded, "wardedBlow");
    expect([warded.enemy.health, warded.hero.spirit, S.effectiveArmour(warded, "hero")]).toEqual([59, 37, 3]);
    defend(warded, "evade");
    until(warded, "roundStart");
    expect(S.effectiveArmour(warded, "hero")).toBe(0);
});

test("Bitter Gloom reduces the pending hit and restores a free evade", () => {
    const fight = start(2, 492, "RIME SPEAR", hero({ talismans: [find("talismans", "FACE OF CHRONOS")] }), ["dark"]);
    until(fight, "defend");
    S.defend(fight, "take");
    S.useGearAbility(fight, "bitterGloom");
    expect(fight.freeEvades).toBe(7);
    expect(S.advance(fight).packets).toEqual([4]);
});

test("Flying Rush restores stamina and reduces damage in the following round", () => {
    const fight = ready(start(2, 492, "WIND GLAIVE", hero(), ["wind"]));
    expect(strike(fight, "FLYING RUSH").packets).toEqual([0]);
    expect([fight.hero.stamina, fight.hero.spirit]).toEqual([44, 36]);
    until(fight, "defend");
    S.defend(fight, "take");
    expect(S.advance(fight).packets).toEqual([4]);
});

test("Frozen Reprisal applies two frost or four when health is five or lower", () => {
    for (const health of [5, 6]) {
        const fight = ready(start(2, 492, "RECKONING", hero({ health }), ["water"]));
        strike(fight, "FROZEN REPRISAL", low);
        expect(fight.enemy.counters.frost).toBe(health === 5 ? 4 : 2);
    }
});

test("Shadow Carnage splits faces between bypass damage, recoil, and curse", () => {
    const fight = ready(start(2, 492, "CRACKED DARKSTONE", hero(), ["dark", "wind"]));
    const result = strike(fight, "SHADOW CARNAGE", dice([1, 2, 3, 4, 5, 6]));
    expect(result).toMatchObject({ packets: [7], bypass: true });
    expect([fight.hero.health, fight.hero.spirit, fight.hero.counters.curse, fight.enemy.counters.curse]).toEqual([37, 33, 2, 2]);
});

test("All six status thresholds resolve separately on hero and enemy and undo restores the queued threshold", () => {
    const armourItem = find("armour", "BEAST FUR");
    const character = hero({ armourItem, armour: armourItem.armour });
    for (const type of S.statuses) {
        const fight = start(2, 492, "RIME SPEAR", character);
        for (const [side, other] of [["hero", "enemy"], ["enemy", "hero"]]) {
            const before = fight[side].health;
            const untouched = S.copy(fight[other]);
            S.addCounters(fight, side, type, 5);
            expect(fight.pending).toEqual([]);
            S.addCounters(fight, side, type, 1);
            const threshold = S.transition(S.timeline(fight), "Resolve " + type, state => S.advance(state));
            const resolved = threshold.present[side];
            expect(resolved.counters[type]).toBe(0);
            expect(threshold.present[other]).toEqual(untouched);
            const damage = type === "bleed" ? 6 : type === "lightning" ? fight[side].armour : 0;
            expect(resolved.health).toBe(before - damage);
            if (!["bleed", "lightning"].includes(type)) expect(resolved.conditions[type]).toBe(true);
            expect(resolved.stamina).toBe(side === "hero" ? type === "frost" ? 0 : 40 : undefined);
            expect(resolved.spirit).toBe(side === "hero" ? type === "curse" ? 0 : 40 : undefined);
            const undone = S.undo(threshold);
            expect(undone.present[side].counters[type]).toBe(6);
            expect(S.redo(undone).present).toEqual(threshold.present);
            // Resolve the same threshold in the live fight before going to the other side.
            S.advance(fight);
        }
    }
});

test("the offline catalog contains a separate, valid rulebook PNG for each status", () => {
    const icons = C.statusIcons;
    expect(Object.keys(icons).sort()).toEqual([...S.statuses].sort());
    expect(new Set(Object.values(icons)).size).toBe(S.statuses.length);
    for (const uri of Object.values(icons)) {
        expect(uri.startsWith("data:image/png;base64,")).toBe(true);
        const png = Buffer.from(uri.split(",")[1], "base64");
        expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([116, 116]);
    }
});
