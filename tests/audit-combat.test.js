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

test("Last Breath also saves the first zero-health cost from Dried Mushrooms", () => {
    const talisman = find("talismans", "GRAVE DECEIT");
    const mushrooms = find("inventory", "DRIED MUSHROOMS");
    const armourItem = find("armour", "BEAST FUR");
    const fight = start(1, 412, "RIME SPEAR", hero({ health: 1, armourItem, armour: armourItem.armour,
        talismans: [talisman], inventory: [mushrooms] }));
    until(fight, "defend");
    S.defend(fight, "take");
    S.advance(fight);
    expect(fight.hero.health).toBe(2);
    const saved = S.transition(S.timeline(fight), "Dried Mushrooms", state => S.useSupply(state, "inventory", 0, dice([])));
    expect([saved.present.hero.health, saved.present.hero.stamina, saved.present.usages.lastBreath.count]).toEqual([1, 43, 1]);
    expect(saved.present.supplies.inventory[0]?.uses ?? 0).toBe(mushrooms.uses - 1);
    expect(S.combatEnded(saved.present)).toBe(false);
    expect(S.undo(saved).present).toEqual(fight);
    expect(S.redo(S.undo(saved)).present).toEqual(saved.present);
});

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

test("Flesh Cloud blocks Mind Drench damage and counters before a qualifying ranged attack", () => {
    const bow = S.applyAugment(weapon("TANGLEBOW"), "weapon", find("augments", "BITTER LEGACY"));
    const fight = start(4, 369, bow, hero({ spirit: 0 }));
    until(fight, "defend", dice([3, 4, 6, 3, 4]));
    expect([fight.enemy.health, fight.enemy.counters.drenched, fight.ammo]).toEqual([22, 0, 3]);
});

test("Flesh Cloud blocks Hunter’s Mark and Blood Tide before the ranged attack", () => {
    const fighter = hero({ talismans: [find("talismans", "ERRANT SEEKER")], passives: ["Blood Tide"] });
    const fight = start(4, 369, "TANGLEBOW", fighter);
    S.invoke(fight, find("invocations", "INVOCATION OF THE BLOOD TIDE"), dice([]));
    until(fight, "defend", dice([]));
    expect(fight.enemy.health).toBe(22);
    expect(Object.values(fight.enemy.counters)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(fight.pending).toEqual([]);
});

test("Flesh Cloud blocks opening counters and Blight Bark but takes Barbed Bite and ranged bleed damage", () => {
    const bark = find("codices", "BLIGHT BARK");
    const character = hero({ passives: ["Moon Limb"], talismans: [find("talismans", "DROWNER’S REMORSE")], codices: [bark] });
    const fight = start(4, 369, "GRIEVOUS SPAN", character, ["earth"]);
    expect(fight.enemy.counters).toMatchObject({ drenched: 0, curse: 0, frost: 0 });
    for (let shot = 1; shot <= 3; shot++) {
        until(fight, "defend");
        expect(() => S.useSupply(fight, "codices", 0, dice([]))).toThrow("ranged weapon");
        expect(fight.supplies.codices[0].uses).toBe(bark.uses);
        defend(fight, "evade");
        until(fight, "attack");
        const before = fight.enemy.health;
        const result = strike(fight, "BARBED BITE", low);
        expect(fight.ammo).toBe(3 - shot);
        expect(fight.enemy.counters.bleed).toBe(shot === 3 ? 0 : shot * 2);
        expect(fight.enemy.health).toBe(before - (result.before - result.after) - (shot === 3 ? 6 : 0));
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
    expect(fight.lastRoll.total).toBe(10);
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

function rollDamage(fight, name, random = high) {
    S.strike(fight, action(fight, name));
    until(fight, "heroDamage");
    S.advance(fight, random);
}

test("Windblown Obsidian offers Wind Bullets at damage review once, for three spirit with wind", () => {
    for (const elements of [[], ["wind"]]) {
        const fight = ready(start(2, 492, "BONE SPLINTER", hero(), elements, weapon("WINDBLOWN OBSIDIAN")));
        rollDamage(fight, "BRITTLE EDGE", low);
        expect(S.damageAddons(fight).some(option => option.id === "windBullets")).toBe(Boolean(elements.length));
        if (!elements.length) continue;
        const history = S.transition(S.timeline(fight), "Wind Bullets", state => S.useDamageAddon(state, "windBullets"));
        expect(history.present.hero.spirit).toBe(37);
        expect(S.undo(history).present.hero.spirit).toBe(40);
        expect(S.redo(S.undo(history)).present).toEqual(history.present);
        expect(S.advance(history.present).packets).toEqual([5]);
        ready(history.present);
        rollDamage(history.present, "BRITTLE EDGE", low);
        expect(() => S.useDamageAddon(history.present, "windBullets")).toThrow("unavailable");
    }
});

test("Wyrm Prong's Ensnare ignores the next round's check and attack penalties, then expires", () => {
    const armourItem = find("armour", "BEAST FUR");
    const fight = ready(start(2, 492, "WYRM PRONG", hero({ armourItem }), ["fire"]));
    strike(fight, "ENSNARE", low);
    until(fight, "defend");
    fight.defencePenalties = [{ from: 2, through: 3, increase: 4, modes: ["parry", "evade"] }];
    defend(fight, "parry", dice([2, 2]));
    expect([fight.hit, fight.lastRoll.total]).toEqual([false, 10]);
    until(fight, "attack");
    S.strike(fight, action(fight, "BLAZING TEETH"));
    S.advance(fight, dice([2, 2]));
    expect([fight.phase, fight.lastRoll.total]).toEqual(["heroDamage", 10]);
    S.advance(fight, low);
    S.advance(fight);
    until(fight, "defend");
    defend(fight, "evade", dice([2, 2]));
    expect([fight.hit, fight.lastRoll.total]).toEqual([true, 9]);
});

test("The Whisper's Shadow Leap adds two to an evade, retaliates on success, and is spent even on failure", () => {
    for (const [agility, hit] of [[1, true], [2, false]]) {
        const fight = start(1, 96, "THE WHISPER", hero({ agility }));
        until(fight, "defend");
        S.useGearAbility(fight, "shadowLeap");
        defend(fight, "evade", low);
        expect(fight.hero.spirit).toBe(36);
        expect([fight.lastRoll.total, fight.hit]).toEqual([agility + 4, hit]);
        expect([fight.enemy.health, fight.hero.stamina]).toEqual(hit ? [28, 40] : [27, 43]);
        until(fight, "defend");
        expect(S.gearAbilities(fight).some(option => option.id === "shadowLeap")).toBe(false);
    }
});

test("Star of the Ages pays either Celestial Scars cost and applies two chosen counters", () => {
    for (const sacrificed of [undefined, "wind"]) {
        const fight = ready(start(2, 492, "STAR OF THE AGES", hero(), ["wind", "earth"]));
        const scars = action(fight, "CELESTIAL SCARS");
        const cast = S.transition(S.timeline(fight), "Cast Celestial Scars", state => S.strike(state, { ...scars, sacrificeElement: sacrificed }));
        expect(cast.present.hero.spirit).toBe(sacrificed ? 38 : 36);
        expect(cast.present.elements).toEqual(sacrificed ? ["earth"] : ["wind", "earth"]);
        expect(S.undo(cast).present.elements).toEqual(["wind", "earth"]);
        until(cast.present, "heroDamage");
        S.advance(cast.present, low);
        S.advance(cast.present);
        S.advance(cast.present);
        S.chooseCounter(cast.present, "frost");
        S.chooseCounter(cast.present, "venom");
        expect(cast.present.enemy.counters).toMatchObject({ frost: 1, venom: 1 });
    }
});

test("Star of the Ages swaps one active element and restores three spirit once through Elemental Flux", () => {
    const fight = start(1, 96, "STAR OF THE AGES", hero(), ["wind", "earth"]);
    expect(() => S.elementalFlux(fight, "wind", "earth")).toThrow("inactive");
    const history = S.transition(S.timeline(fight), "Elemental Flux", state => S.elementalFlux(state, "wind", "water"));
    expect(history.present.elements).toEqual(["water", "earth"]);
    expect(history.present.hero.spirit).toBe(43);
    expect(S.canElementalFlux(history.present)).toBe(false);
    expect(S.undo(history).present.elements).toEqual(["wind", "earth"]);
});

for (const card of C.weapons.filter(item => item.name === "HOWLING GUARD")) {
    test("Book 2 §" + card.entry + " Howling Guard checks Feral Counter only after an unblockable hit", () => {
        for (const face of [2, 3]) {
            const fight = start(1, 412, "BONE SPLINTER", hero(), [], card);
            until(fight, "defend");
            S.defend(fight, "take");
            expect(S.advance(fight).after).toBeLessThan(40);
            expect(fight.pending[0].kind).toBe("feralCounter");
            const random = face === 3 ? dice([3, 6]) : dice([2]);
            const reply = S.advance(fight, random);
            expect(fight.enemy.health).toBe(face === 3 ? 27 : 30);
            if (reply) expect(reply.bypass).toBe(true);
        }
        const fight = start(1, 96, "BONE SPLINTER", hero(), [], card);
        until(fight, "defend");
        S.defend(fight, "take");
        S.advance(fight);
        expect(fight.pending.some(effect => effect.kind === "feralCounter")).toBe(false);
    });
}

test("Aegis of Mu spends two stamina to negate damage and gives lightning and one improved next-round parry", () => {
    const fight = start(2, 492, "BONE SPLINTER", hero(), [], weapon("AEGIS OF MU"));
    until(fight, "defend");
    S.defend(fight, "take");
    S.useGearAbility(fight, "shellShock");
    expect(S.advance(fight).after).toBe(40);
    expect([fight.hero.stamina, fight.enemy.counters.lightning]).toEqual([38, 3]);
    until(fight, "defend");
    defend(fight, "parry", low);
    expect(fight.hit).toBe(false);
    until(fight, "attack");
    S.endStrike(fight);
    until(fight, "defend");
    S.defend(fight, "take");
    expect(S.gearAbilities(fight).some(option => option.id === "shellShock")).toBe(false);
});

test("Ancient Whispers immediately repeats a combat spell without spirit or a second codex charge", () => {
    const codex = find("codices", "BOILED SNAKESKIN");
    const fight = ready(start(2, 492, "BONE SPLINTER", hero({ codices: [codex] }), ["earth"], weapon("ANCIENT WHISPERS")));
    S.useSupply(fight, "codices", 0);
    until(fight, "heroDamage");
    S.advance(fight, low);
    expect(S.advance(fight).packets).toEqual([2]);
    const spirit = fight.hero.spirit;
    const charges = fight.supplies.codices[0]?.uses ?? 0;
    expect(S.advanceRoutineSteps(S.timeline(fight)).present.phase).toBe("roundEnd");
    const echoed = S.transition(S.timeline(fight), "Sunken Echo", S.useSunkenEcho);
    expect(echoed.present.phase).toBe("attackRoll");
    expect(echoed.present.hero.spirit).toBe(spirit);
    expect(echoed.present.supplies.codices[0]?.uses ?? 0).toBe(charges);
    expect(S.undo(echoed).present.usages.sunkenEcho).toBeUndefined();
    until(echoed.present, "heroDamage");
    S.advance(echoed.present, high);
    expect(S.advance(echoed.present).packets).toEqual([12]);
    expect(echoed.present.round).toBe(1);
    expect(S.canSunkenEcho(echoed.present)).toBe(false);
});

test("Hand of the False Sun pays the card's one-stamina Searing Swing option and lowers only the chosen check", () => {
    const fight = ready(start(4, 146, "HAND OF THE FALSE SUN", hero(), ["fire"]));
    rollDamage(fight, "SEARING SWING", low);
    const bonus = S.transition(S.timeline(fight), "Searing Swing", state => S.useDamageAddon(state, "searing:evade", high));
    expect(bonus.present.hero.stamina).toBe(35);
    expect(S.undo(bonus).present.hero.stamina).toBe(36);
    expect(S.advance(bonus.present).packets).toEqual([6]);
    until(bonus.present, "defend");
    defend(bonus.present, "evade", dice([2, 2]));
    expect(bonus.present.hit).toBe(false);
    expect(bonus.present.defencePenalties).toContainEqual({ from: 2, through: 2, modes: ["evade"], increase: -1 });
});

test("Lightning Rod removes two hero lightning counters to bypass armour with Crackling Prod", () => {
    const fight = ready(start(4, 146, "LIGHTNING ROD"));
    S.addCounters(fight, "hero", "lightning", 3);
    rollDamage(fight, "CRACKLING PROD", low);
    const applied = S.transition(S.timeline(fight), "Remove lightning", state => S.useDamageAddon(state, "cracklingProd"));
    expect(applied.present.hero.counters.lightning).toBe(1);
    expect(S.undo(applied).present.hero.counters.lightning).toBe(3);
    expect(S.advance(applied.present)).toMatchObject({ bypass: true, after: 197 });
});

test("Torchbearer's Fire Wall keeps dealing bypass damage on red attacks across rounds", () => {
    const fight = start(1, 412, "TORCHBEARER", hero(), ["fire"]);
    S.useGearAbility(fight, "fireWall");
    expect(fight.hero.spirit).toBe(36);
    until(fight, "defend");
    expect(fight.enemy.health).toBe(24);
    defend(fight, "evade");
    for (let round = 2; round <= 4; round++) {
        if (round <= 3) {
            ready(fight);
            S.endStrike(fight);
        } else {
            until(fight, "attack");
            S.endStrike(fight);
        }
        expect(fight.enemy.health).toBe(24);
    }
    until(fight, "defend");
    expect(fight.enemy.health).toBe(18);
});

test("Torchbearer's Ignition adds one damage per chosen enemy counter", () => {
    const fight = ready(start(4, 146, "TORCHBEARER", hero(), ["fire"]));
    S.addCounters(fight, "enemy", "bleed", 2);
    S.addCounters(fight, "enemy", "frost", 1);
    rollDamage(fight, "IGNITION", low);
    const before = S.damagePools(fight)[0].total;
    S.useDamageAddon(fight, "ignition:bleed");
    S.useDamageAddon(fight, "ignition:frost");
    expect(fight.enemy.counters).toMatchObject({ bleed: 1, frost: 0 });
    expect(S.advance(fight).packets).toEqual([before + 2]);
});

test("Monkey Say offers Rising Uppercut's independent bleed and damage purchases", () => {
    const fight = ready(start(2, 492, "MONKEY SAY"));
    rollDamage(fight, "RISING UPPERCUT", low);
    S.useDamageAddon(fight, "uppercutBleed");
    S.useDamageAddon(fight, "uppercutDamage");
    expect(S.damageAddons(fight)).toEqual([]);
    expect(S.advance(fight).packets).toEqual([7]);
    S.advance(fight);
    expect([fight.hero.stamina, fight.freeEvades, fight.enemy.counters.bleed]).toEqual([37, 5, 1]);
});

test("Brine Hook lets Riptide exchange at most three drenched counters for the chosen resource", () => {
    const fight = ready(start(2, 492, "BRINE HOOK", hero(), ["water"]));
    S.addCounters(fight, "enemy", "drenched", 4);
    rollWeaponChoice(fight, "RIPTIDE", low);
    expect(fight.pending[0].options).toHaveLength(6);
    const before = S.timeline(fight);
    const healed = S.transition(before, "Heal three", state => S.chooseStrikeEffect(state, "health3"));
    expect([healed.present.hero.health, healed.present.enemy.counters.drenched]).toEqual([43, 1]);
    const restored = S.transition(S.undo(healed), "Restore two stamina", state => S.chooseStrikeEffect(state, "stamina2"));
    expect([restored.present.hero.stamina, restored.present.enemy.counters.drenched]).toEqual([39, 2]);
});

test("Outer Limits earns curse with Dissonant Slice and banks a one-die reroll for a later check", () => {
    const fight = ready(start(2, 492, "OUTER LIMITS"));
    S.addCounters(fight, "enemy", "curse", 1);
    strike(fight, "DISSONANT SLICE", low);
    expect(fight.enemy.counters.curse).toBe(2);
    S.useGearAbility(fight, "dissonantSlice");
    expect(fight.enemy.counters.curse).toBe(0);
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, low);
    expect(S.reviewDiceOptions(fight).find(option => option.id === "dissonantSlice")).toBeDefined();
    const history = S.transition(S.timeline(fight), "Spend reroll", state => S.replaceReviewedDie(state, "dissonantSlice", 0, undefined, high));
    expect(history.present.lastRoll.dice).toEqual([6, 1]);
    expect(history.present.dissonantRerolls).toBe(0);
    expect(S.undo(history).present.dissonantRerolls).toBe(1);
    S.advance(history.present);
    expect(history.present.hit).toBe(false);
});

test("Espada Rota's Matador’s Counter interrupts only a red attack and leaves a missed attack in play", () => {
    for (const hit of [false, true]) {
        const fight = start(1, 412, "ESPADA ROTA");
        until(fight, "defend");
        const history = S.transition(S.timeline(fight), "Matador’s Counter", S.useMatadorCounter);
        expect(history.present.hero.stamina).toBe(37);
        expect(S.undo(history).present.hero.stamina).toBe(40);
        S.advance(history.present, hit ? high : low);
        expect(history.present.phase).toBe(hit ? "heroDamage" : "defend");
        if (hit) {
            S.advance(history.present, low);
            expect(S.advance(history.present).after).toBe(27);
            expect(history.present.phase).toBe("roundEnd");
            expect(history.present.hero.health).toBe(40);
        } else {
            expect(S.matadorCounter(history.present)).toBeNull();
            S.defend(history.present, "take");
            expect(S.advance(history.present).after).toBe(37);
        }
    }
    const blockable = start(1, 96, "ESPADA ROTA");
    until(blockable, "defend");
    expect(S.matadorCounter(blockable)).toBeNull();
});

test("Bloodfang Cane's Entrapment ignores armour and spends venom for a chosen next check", () => {
    const fight = ready(start(2, 492, "BLOODFANG CANE"));
    S.addCounters(fight, "enemy", "venom", 1);
    expect(rollWeaponChoice(fight, "ENTRAPMENT", low).bypass).toBe(true);
    S.chooseStrikeEffect(fight, "parry");
    expect(fight.enemy.counters.venom).toBe(0);
    until(fight, "defend");
    defend(fight, "parry", dice([1, 2]));
    expect(fight.hit).toBe(false);
    expect(fight.checkBonuses).toEqual([]);
});

test("Cemican's Fanged Abyss adds talent damage, banks high dice, and spends them on future check and damage dice", () => {
    const fight = ready(start(2, 492, "CEMICAN", hero({ talents: ["Iron Will"] }), ["dark"]));
    expect(strike(fight, "FANGED ABYSS", dice([5, 6])).packets).toEqual([14]);
    expect(fight.fangedRerolls).toEqual([{ from: 2, count: 2 }]);
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, low);
    expect(S.reviewDiceOptions(fight).some(option => option.id === "fangedAbyss")).toBe(true);
    S.replaceReviewedDie(fight, "fangedAbyss", 1, undefined, high);
    S.advance(fight);
    until(fight, "attack");
    rollDamage(fight, "CURSED EDGE", low);
    S.modifyDamageDice(fight, "fangedAbyss", 0, [0], high);
    expect(S.damagePools(fight)[0].dice).toEqual([6, 1]);
    expect(fight.fangedRerolls[0].count).toBe(0);
});

test("Avarice Hoard's Resilient pauses before a lethal hit, preserves hit counters, and has one roll", () => {
    for (const saved of [true, false]) {
        const fight = start(4, 127, "BONE SPLINTER", hero({ health: 1 }), [], weapon("AVARICE HOARD"));
        until(fight, "defend");
        // Cold Front applies its printed counters even when the HP damage is ignored.
        while (!S.currentAttack(fight).name.startsWith("Cold Front")) {
            defend(fight, "evade");
            until(fight, "defend");
        }
        S.defend(fight, "take");
        S.advance(fight, high);
        while (!fight.pending.length && fight.phase === "applyEnemyDamage") S.advance(fight, high);
        expect(fight.pending[0].kind).toBe("resilient");
        expect(fight.hero.health).toBe(1);
        const history = S.transition(S.timeline(fight), "Roll Resilient", state => S.advance(state, saved ? high : low));
        expect(history.present.hero.health).toBe(saved ? 1 : 0);
        expect(history.present.hero.counters).toMatchObject({ frost: 1, drenched: 2 });
        expect(history.present.usages.resilient.count).toBe(1);
        expect(S.undo(history).present.pending[0].kind).toBe("resilient");
        if (saved) {
            S.damage(history.present, "hero", 50, true);
            expect(history.present.hero.health).toBe(1);
            until(history.present, "defend");
            S.damage(history.present, "hero", 50, true);
            expect(history.present.hero.health).toBe(0);
        }
    }
});

test("Avarice Hoard grants a three-barter Chipped Wealth gemstone after victory if the pack has space", () => {
    const card = weapon("AVARICE HOARD");
    for (const count of [0, 12]) {
        const inventory = Array.from({ length: count }, () => ({ name: "Stone", uses: 0 }));
        const character = hero({ inventory });
        const fight = ready(start(1, 96, "BONE SPLINTER", character, [], card));
        S.damage(fight, "enemy", fight.enemy.health, true);
        S.advance(fight);
        expect(fight.outcome).toBe("Victory");
        expect(S.canClaimChippedWealth(fight)).toBe(!count);
        if (count) continue;
        const history = S.transition(S.timeline(fight), "Take gemstone", S.claimChippedWealth);
        expect(history.present.supplies.inventory).toMatchObject([{ name: "Gemstone", barter: 3 }]);
        expect(S.canClaimChippedWealth(history.present)).toBe(false);
        expect(S.undo(history).present.supplies.inventory).toEqual([]);
        expect(S.redo(S.undo(history)).present).toEqual(history.present);
    }
});

test("Sanguine Grasp's Blood Burst spends chosen bleed and adds only 1–3 on its extra d6s", () => {
    const fight = ready(start(2, 492, "SANGUINE GRASP", hero(), ["wind", "dark"]));
    S.addCounters(fight, "enemy", "bleed", 4);
    rollDamage(fight, "BLOOD BURST", low);
    const paid = S.transition(S.timeline(fight), "Remove three bleed", state => S.useDamageAddon(state, "bloodBurst:3", dice([2, 4, 3])));
    expect(paid.present.enemy.counters.bleed).toBe(1);
    expect(paid.present.strike.bloodBurstDice).toEqual([2, 4, 3]);
    expect(S.undo(paid).present.enemy.counters.bleed).toBe(4);
    expect(S.advance(paid.present).packets).toEqual([9]);
});

test("Cracked Darkstone starts with one Dark Fate per two attachment keywords and spends them on defence dice", () => {
    for (const dark of [false, true]) {
        const fight = start(2, 492, "CRACKED DARKSTONE", hero({ attachment: 5 }));
        if (dark) S.invoke(fight, find("invocations", "INVOCATION OF THE NIGHT TIDE"));
        until(fight, "defend");
        S.defend(fight, "parry");
        S.advance(fight, low);
        expect(S.reviewDiceOptions(fight).some(option => option.id === "darkFate")).toBe(dark);
        if (!dark) continue;
        expect(fight.darkFate).toBe(2);
        S.replaceReviewedDie(fight, "darkFate", 0, undefined, high);
        expect([fight.darkFate, fight.lastRoll.total]).toEqual([1, 13]);
        S.advance(fight);
        until(fight, "attack");
        S.strike(fight, { name: "Basic Attack", dice: "1d3", attribute: "might" });
        S.advance(fight, high);
        expect(S.reviewDiceOptions(fight).some(option => option.id === "darkFate")).toBe(false);
    }
});

test("A failed parry can offer both Faithful Guard and Shield Bash and only spends the selected reroll", () => {
    const shield = C.weapons.find(item => item.name === "SCALED SHIELD" && item.entry === 201);
    const fight = ready(start(2, 492, "ESPADA DE DIOS", hero(), [], shield));
    strike(fight, "FAITHFUL GUARD", low);
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, low);
    expect(S.reviewRerollOptions(fight).map(option => option.id)).toEqual(["faithfulGuard", "shieldBash"]);
    const failed = S.timeline(fight);
    for (const id of ["faithfulGuard", "shieldBash"]) {
        const history = S.transition(failed, id, state => S.rerollDice(state, [0, 1], high, id));
        expect(history.present.hit).toBe(false);
        expect(history.present.attackModifier).toBe(id === "shieldBash" ? 1 : 0);
        expect(Boolean(history.present.usages.shieldBash)).toBe(id === "shieldBash");
        expect(S.reviewRerollOptions(S.undo(history).present)).toHaveLength(2);
    }
});

test("Avarice Hoard restores health lost earlier in the round without consuming Last Breath", () => {
    const character = hero({ health: 7, talismans: [find("talismans", "GRAVE DECEIT")] });
    const fight = start(2, 492, "BONE SPLINTER", character, [], weapon("AVARICE HOARD"));
    until(fight, "defend");
    const before = fight.hero.health;
    S.damage(fight, "hero", 2, true);
    S.damage(fight, "hero", 20, true);
    expect(fight.hero.health).toBe(before - 2);
    S.advance(fight, high);
    expect(fight.hero.health).toBe(before);
    expect(fight.usages.lastBreath).toBeUndefined();
});

test("Shade of Xolocatl's Flame-born option stays distinct from Matador’s Counter", () => {
    const fight = start(1, 514, "BONE SPLINTER");
    for (let round = 1; round <= 2; round++) {
        ready(fight);
        S.endStrike(fight);
    }
    until(fight, "defend");
    expect(S.currentAttack(fight).name).toContain("Freezing Touch");
    expect(S.supportedActions(fight).some(move => move.name === "Flame-born")).toBe(true);
    expect(S.matadorCounter(fight)).toBeNull();
});

test("Mictlan Curse uses the local two-curse rule only while Black Bite is recorded", () => {
    for (const keywords of [[], ["Black Bite"]]) {
        const fight = start(2, 492, "RIME SPEAR", hero({ passives: ["Mictlan Curse"], keywords }));
        expect(fight.hero.counters).toMatchObject({ curse: keywords.length * 2, venom: keywords.length * 2 });
    }
});

test("Blood Tithe and Leap of Faith apply the equipped talismans' combat setup", () => {
    const talismans = [find("talismans", "PATLI’S SORROW"), find("talismans", "ROSARY OF THE MARTYR")];
    const fight = start(2, 492, "RIME SPEAR", hero({ talismans }));
    expect(fight.enemy.counters.bleed).toBe(1);
    expect(fight.freeEvades).toBe(7);
});

test("Mountain Skin uses five spirit and provides eight armour with Earth for this round", () => {
    const talismans = [find("talismans", "TITAN’S HEART")];
    const fight = start(2, 492, "RIME SPEAR", hero({ talismans }), ["earth"]);
    until(fight, "defend");
    const applied = S.transition(S.timeline(fight), "Mountain Skin", state => S.useGearAbility(state, "mountainSkin"));
    expect(applied.present.hero.spirit).toBe(35);
    expect(S.effectiveArmour(applied.present, "hero")).toBe(8);
    expect(S.effectiveArmour(S.undo(applied).present, "hero")).toBe(0);
    defend(applied.present, "evade");
    until(applied.present, "defend");
    expect(S.effectiveArmour(applied.present, "hero")).toBe(0);
});

test("Charred Codex retaliates after an enemy hit, and Cinder Dash waits for a successful free evade", () => {
    const codices = ["CHARRED CODEX", "WHISPERS OF ASH"].map(name => find("codices", name));
    const fight = start(1, 412, "BONE SPLINTER", hero({ codices }), ["fire"]);
    until(fight, "defend");
    S.useSupply(fight, "codices", 0);
    S.defend(fight, "take");
    S.advance(fight);
    expect(fight.enemy.health).toBe(29);
    until(fight, "defend");
    defend(fight, "evade");
    expect(S.canCinderDash(fight)).toBe(true);
    expect(S.advanceRoutineSteps(S.timeline(fight)).present.phase).toBe("afterDefence");
    S.useSupply(fight, "codices", fight.supplies.codices.findIndex(item => item.name === "WHISPERS OF ASH"), high);
    expect(fight.enemy.health).toBe(22);
    expect(fight.hero.spirit).toBe(35);
    expect(S.canCinderDash(fight)).toBe(false);
});

test("Crackling Shield retaliates on a damaging hit and Stolen Hunger offers a two-counter choice", () => {
    const codices = ["ANGERED PITCH", "GLUTTON’S FLESH"].map(name => find("codices", name));
    const fight = start(2, 492, "RIME SPEAR", hero({ codices }), ["water", "wind"]);
    until(fight, "defend");
    S.useSupply(fight, "codices", 0);
    S.defend(fight, "take");
    S.advance(fight);
    expect([fight.cracklingShield, fight.enemy.counters.lightning]).toEqual([2, 2]);
    until(fight, "defend");
    S.addCounters(fight, "hero", "bleed", 3);
    S.addCounters(fight, "hero", "drenched", 3);
    S.useSupply(fight, "codices", fight.supplies.codices.findIndex(item => item.name === "GLUTTON’S FLESH"));
    S.chooseCounter(fight, "drenched");
    expect(fight.hero.counters).toMatchObject({ bleed: 3, drenched: 1 });
});

test("Carrion Gnats applies venom and reduces the next hit, with inventory consumption in the timeline", () => {
    const item = find("inventory", "CARRION GNATS");
    const fight = start(2, 492, "RIME SPEAR", hero({ inventory: [item] }));
    until(fight, "defend");
    const used = S.transition(S.timeline(fight), "Gnat Swarm", state => S.useSupply(state, "inventory", 0));
    expect(used.present.enemy.counters.venom).toBe(2);
    expect(S.undo(used).present.supplies.inventory[0].uses).toBe(item.uses);
    defend(used.present, "evade");
    until(used.present, "defend");
    S.defend(used.present, "take");
    expect(S.advance(used.present).packets).toEqual([5]);
});

test("Unspoken Will requires three different opening counters", () => {
    const talismans = [find("talismans", "SILENT WITNESS")];
    const fight = start(2, 492, "RIME SPEAR", hero({ talismans }));
    S.advance(fight);
    S.chooseCounter(fight, "bleed");
    expect(() => S.chooseCounter(fight, "bleed")).toThrow("valid counter");
    S.chooseCounter(fight, "venom");
    S.chooseCounter(fight, "lightning");
    expect(fight.enemy.counters).toMatchObject({ bleed: 1, venom: 1, lightning: 1 });
});

test("Combat item and codex availability follows separate round limits, and undo restores the item", () => {
    const item = find("inventory", "HEALING POULTICE");
    const codex = find("codices", "ROTTED BARK");
    const fight = start(2, 492, "RIME SPEAR", hero({ inventory: [item], codices: [codex] }));
    expect(S.supplyBlockedReason(fight, "inventory")).toContain("at this point");
    until(fight, "defend");
    expect(S.supplyBlockedReason(fight, "inventory")).toBeNull();
    const applied = S.transition(S.timeline(fight), "Use Healing Poultice", state => S.useSupply(state, "inventory", 0));
    expect(applied.present.hero.health).toBeGreaterThan(fight.hero.health);
    expect(S.supplyBlockedReason(applied.present, "inventory")).toContain("already used");
    expect(S.supplyBlockedReason(applied.present, "codices")).toBeNull();
    expect(S.undo(applied).present.supplies.inventory[0]).toEqual(item);
    expect(S.redo(S.undo(applied)).present).toEqual(applied.present);
});

test("Invocation charms spend a chosen charge and add their printed elements", () => {
    for (const [name, elements] of [["WATER CHARM", ["water"]], ["EARTH CHARM", ["earth"]], ["LAVA CHARM", ["fire", "earth"]],
        ["WETLAND CHARM", ["water", "earth"]], ["GOLDEN BOUGH", ["earth", "water"]], ["EMBER RING", ["fire"]]]) {
        const item = find("inventory", name);
        const fight = start(2, 492, "RIME SPEAR", hero({ inventory: [item] }));
        expect(S.invocationSupplyOptions(fight)[0].elements).toEqual(elements);
        const spell = find("invocations", "INVOCATION OF WIND");
        const cast = S.transition(S.timeline(fight), "Invoke with " + name, state => S.invoke(state, spell, high, 0));
        expect(cast.present.elements).toEqual(["wind", ...elements]);
        expect(cast.present.supplies.inventory[0].uses).toBe(Math.max(0, item.uses - 1));
        expect(S.undo(cast).present.supplies.inventory[0].uses).toBe(item.uses);
        if (name === "GOLDEN BOUGH") expect(S.advance(cast.present, high)).toMatchObject({ after: 57, bypass: true });
    }
});

test("Shattered Soul rolls separately for each invoked element", () => {
    const fight = start(2, 492, "RIME SPEAR", hero({ passives: ["Shattered Soul"] }));
    S.invoke(fight, find("invocations", "INVOCATION OF THE KRAKEN"), dice([1, 3]));
    expect(fight.hero.health).toBe(39);
});

test("Shadow Luck becomes available as soon as an invocation adds Dark before Shattered Soul", () => {
    const favour = S.applyAugment(find("talismans", "PALESTONE STRENGTH"), "talisman", find("augments", "CHAMPION’S FAVOUR"));
    const fight = start(2, 376, "RIME SPEAR", hero({ talismans: [favour], passives: ["Shattered Soul"] }));
    const invocation = find("invocations", "INVOCATION OF THE GRAVE");
    const rolled = S.transition(S.timeline(fight), invocation.name, state => S.invoke(state, invocation, dice([1, 4])));
    expect(rolled.present.elements).toEqual([]);
    expect(rolled.present.heroRollReview).toMatchObject({ label: "Shattered Soul", options: [{ id: "shadowLuck", indices: [0] }] });
    const corrected = S.transition(rolled, "Shadow Luck", state => S.changeHeroEffectDie(state, "shadowLuck", 0));
    const resolved = S.transition(corrected, "Accept roll", state => S.acceptHeroEffectRoll(state, dice([])));
    expect(resolved.present.elements).toEqual(["wind", "dark"]);
    expect(resolved.present.hero.health).toBe(fight.hero.health);
    expect(resolved.present.usages.shadowLuck.count).toBe(1);
    expect(S.undo(resolved).present).toEqual(corrected.present);
    expect(S.redo(S.undo(resolved)).present).toEqual(resolved.present);
});

function useGear(fight, id, selection, random = high) {
    const history = S.transition(S.timeline(fight), id, state => S.useGearAbility(state, id, random, selection));
    expect(S.undo(history).present).toEqual(fight);
    return history.present;
}

test("Consume exchanges a chosen active element for health and spirit once on either talisman", () => {
    for (const name of ["ENTOMBED OBLIVION", "JADE SPIDERS"]) {
        const fight = start(2, 492, "RIME SPEAR", hero({ talismans: [find("talismans", name)] }), ["water", "earth"]);
        const used = useGear(fight, "consume", "water");
        expect([used.elements, used.hero.health, used.hero.spirit]).toEqual([["earth"], fight.hero.health + 3, 46]);
        expect(S.gearAbilities(used).some(option => option.id === "consume")).toBe(false);
    }
});

test("Infection replaces selected bleed with venom and gates on Earth", () => {
    const fighter = hero({ talismans: [find("talismans", "BLIGHTED SPINNERET")] });
    for (const elements of [[], ["earth"]]) {
        const fight = start(2, 492, "RIME SPEAR", fighter, elements);
        S.addCounters(fight, "enemy", "bleed", 4);
        if (elements.length) {
            const used = useGear(fight, "infection", "bleed:3");
            expect(used.enemy.counters).toMatchObject({ bleed: 1, venom: 3 });
        } else expect(() => S.useGearAbility(fight, "infection", high, "bleed:3")).toThrow("unavailable");
    }
});

test("Moon Spike heals from selected curse and frost, and Midnight Purge clears conditions at a spirit cost", () => {
    const fighter = hero({ talismans: [find("talismans", "LUMINAR’S PENDANT")] });
    const fight = start(2, 492, "RIME SPEAR", fighter, ["water"]);
    S.addCounters(fight, "enemy", "curse", 2);
    S.addCounters(fight, "enemy", "frost", 1);
    const healed = useGear(fight, "moonSpike", "curse:2");
    S.chooseAdditionalCounter(healed, "frost");
    expect(healed.hero.health).toBe(fight.hero.health + 3);
    expect(healed.enemy.counters).toMatchObject({ curse: 0, frost: 0 });
    S.addCounters(healed, "hero", "venom", 6);
    S.advance(healed);
    S.addCounters(healed, "hero", "bleed", 3);
    const purged = useGear(healed, "midnightPurge");
    expect(purged.hero.conditions).toEqual({});
    expect(purged.hero.counters.bleed).toBe(0);
    expect(purged.hero.spirit).toBe(0);
    S.advance(purged);
    expect(purged.phase).toBe("brokenRoll");
});

test("Carried records enable Bog Ward and Moon's Reflection with individual counter choices", () => {
    const inventory = ["MARSHLAND FETISH", "MOON BOWL"].map(name => find("inventory", name));
    const fight = start(2, 492, "RIME SPEAR", hero({ inventory }));
    S.addCounters(fight, "hero", "venom", 3);
    S.addCounters(fight, "hero", "frost", 2);
    const warded = useGear(fight, "bogWard", "venom");
    expect(warded.hero.counters.venom).toBe(1);
    const reflected = useGear(warded, "moonsReflection", "frost:2");
    S.chooseAdditionalCounter(reflected, "venom");
    expect(reflected.enemy.counters).toMatchObject({ frost: 2, venom: 1 });
    expect(reflected.hero.counters).toMatchObject({ frost: 0, venom: 0 });
    expect(reflected.hero.spirit).toBe(38);
});

test("Ascension follows a spent Last Breath, restores the hero, and deals bypass retaliation", () => {
    const talismans = ["SOUL-RIPPED DISC", "GRAVE DECEIT"].map(name => find("talismans", name));
    const fight = start(2, 492, "RIME SPEAR", hero({ health: 1, talismans }));
    S.damage(fight, "hero", 30, true);
    expect(fight.hero.health).toBe(1);
    expect(fight.usages.ascension).toBeUndefined();
    S.damage(fight, "hero", 30, true);
    expect([fight.hero.health, fight.hero.stamina, fight.hero.spirit]).toEqual([4, 43, 43]);
    expect(S.advance(fight, high)).toMatchObject({ bypass: true, after: 57 });
    S.damage(fight, "hero", 30, true);
    expect(fight.hero.health).toBe(0);
});

test("Twin Resolve prevents the first frost threshold from forcing prone", () => {
    const talismans = [find("talismans", "SOULS UNBOUND")];
    const fight = start(2, 492, "RIME SPEAR", hero({ talismans }));
    S.addCounters(fight, "hero", "frost", 6);
    S.advance(fight);
    expect([fight.hero.stamina, fight.hero.conditions.frost]).toEqual([4, false]);
    S.addCounters(fight, "hero", "frost", 6);
    S.advance(fight);
    expect([fight.hero.stamina, fight.hero.conditions.frost]).toEqual([0, true]);
});

test("Temporal Shift makes this round's parry and attack succeed without rolling", () => {
    const talismans = [find("talismans", "FACE OF CHRONOS")];
    const fight = start(2, 492, "BONE SPLINTER", hero({ agility: 1, might: 1, talismans }));
    until(fight, "defend");
    const active = useGear(fight, "temporalShift");
    S.defend(active, "parry");
    expect(active.phase).toBe("afterDefence");
    until(active, "attack");
    S.strike(active, action(active, "BRITTLE EDGE"));
    expect(active.phase).toBe("heroDamage");
    until(active, "defend");
    S.defend(active, "parry");
    expect(active.phase).toBe("defenceRoll");
});

test("Twin Strike grants a successful parry an automatic hit and two bonus d3s", () => {
    const armourItem = find("armour", "HUNAPUH’S MIRROR");
    const fight = start(2, 492, "BONE SPLINTER", hero({ armourItem }), ["wind"]);
    until(fight, "defend");
    const active = useGear(fight, "twinStrike");
    defend(active, "parry", low);
    expect([active.lastRoll.total, active.hit]).toEqual([10, false]);
    until(active, "attack");
    S.strike(active, action(active, "BRITTLE EDGE"));
    expect(active.phase).toBe("heroDamage");
    S.advance(active, high);
    expect(S.advance(active).packets).toEqual([10]);
});

test("Scattered Rain spends one ranged ammo, adds only faces one through three, and triggers Storm Shot", () => {
    const talismans = [find("talismans", "BONE OF RUNNING SKIES")];
    const fight = start(4, 369, "TANGLEBOW", hero({ talismans }), ["wind"]);
    until(fight, "defend");
    defend(fight, "evade");
    until(fight, "attack");
    const fired = useGear(fight, "scatteredRain", undefined, dice([1, 2, 3, 4, 5, 6]));
    expect([fired.enemy.health, fired.ammo, fired.enemy.counters.lightning, fired.phase]).toEqual([16, 2, 2, "roundEnd"]);
    expect(S.gearAbilities(fired).some(option => option.id === "scatteredRain")).toBe(false);
});

test("Moonsick Frenzy from the printed augment spends Dark for four damage and frost", () => {
    const blade = S.applyAugment(weapon("BONE SPLINTER"), "weapon", find("augments", "MOONSICK FRENZY"));
    const fight = ready(start(2, 492, blade, hero(), ["dark"]));
    rollDamage(fight, "MOONSICK FRENZY", low);
    S.useDamageAddon(fight, "moonsick:dark");
    expect(S.advance(fight)).toMatchObject({ packets: [6], bypass: true });
    S.advance(fight);
    expect(fight.enemy.counters.frost).toBe(1);
    expect(fight.elements).toEqual([]);
});

test("Spellbind spends one spirit and skips the codex charge only on a five or six", () => {
    const talismans = [find("talismans", "TALOC MASK")];
    const item = find("codices", "ROTTED BARK");
    for (const [random, price, charges] of [[high, 1, item.uses], [low, 4, item.uses - 1]]) {
        const fight = start(2, 492, "BONE SPLINTER", hero({ talismans, codices: [item] }));
        until(fight, "defend");
        const cast = S.transition(S.timeline(fight), "Use with Spellbind", state =>
            S.useSupply(state, "codices", 0, random, { spellbind: true }));
        expect([cast.present.hero.spirit, cast.present.supplies.codices[0].uses]).toEqual([40 - price, charges]);
        expect(S.effectiveArmour(cast.present, "hero")).toBe(2);
        expect(S.canSpellbind(cast.present, item)).toBe(false);
        expect(S.canSpellbind(S.undo(cast).present, item)).toBe(true);
    }
});

test("Resonant Core bypasses up to three points of enemy armour only with the augmented weapon", () => {
    const blade = S.applyAugment(weapon("BONE SPLINTER"), "weapon", find("augments", "RESONANT CORE"));
    const fight = ready(start(4, 146, blade));
    rollDamage(fight, "BRITTLE EDGE", low);
    S.useDamageAddon(fight, "resonance");
    expect(S.advance(fight)).toMatchObject({ armour: 1, after: 199 });
});

test("Shadow Mane lets a stamina strike pay with health once", () => {
    const armourItem = S.applyAugment(find("armour", "BEAST FUR"), "armour", find("augments", "SHADOW MANE"));
    const fight = ready(start(2, 492, "BONE SPLINTER", hero({ armourItem })));
    const move = action(fight, "BRITTLE EDGE");
    const paid = S.transition(S.timeline(fight), "Ferocity", state => S.strike(state, { ...move, ferocity: true }));
    expect([paid.present.hero.stamina, paid.present.hero.health, paid.present.usages.ferocity.count]).toEqual([40, 38, 1]);
    expect(S.canFerocity(S.undo(paid).present, move)).toBe(true);
});

test("Frost Edge coats a chosen equipped weapon and applies frost on a six after damage", () => {
    const main = weapon("BONE SPLINTER");
    const off = weapon("LUNAR DANCE");
    const item = find("codices", "GLACIAL STONE");
    const character = hero({ talents: ["Dual Wielding"], codices: [item] });
    const fight = S.start(character, encounter(2, 492), [main, off], ["water"], "SILVER EDGE");
    S.useSupply(fight, "codices", 0, high, { weapon: off.name });
    ready(fight);
    rollDamage(fight, "SILVER EDGE", low);
    S.advance(fight, high);
    expect(fight.enemy.counters.frost).toBe(1);
});

test("Darkling Wretch's counter reduction can be spent across effects in one round", () => {
    const fight = start(2, 492, "RIME SPEAR", hero({ passives: ["Darkling Wretch"] }));
    until(fight, "defend");
    const active = useGear(fight, "darklingWretch");
    S.addCounters(active, "hero", "frost", 2);
    S.addCounters(active, "hero", "curse", 2);
    expect(active.hero.counters).toMatchObject({ frost: 0, curse: 1 });
    defend(active, "evade");
    until(active, "defend");
    expect(S.gearAbilities(active).some(option => option.id === "darklingWretch")).toBe(false);
});

test("Weapon and move coatings are selected from carried items and last for the fight", () => {
    const inventory = ["BLOOD OIL", "BURN OIL"].map(name => find("inventory", name));
    const fight = start(2, 492, "BONE SPLINTER", hero({ inventory }));
    until(fight, "defend");
    S.useSupply(fight, "inventory", 0, high, { target: "BRITTLE EDGE" });
    defend(fight, "parry");
    until(fight, "attack");
    expect(strike(fight, "BRITTLE EDGE", low).packets).toEqual([2]);
    expect(fight.enemy.counters.bleed).toBe(1);
    until(fight, "defend");
    const index = fight.supplies.inventory.findIndex(item => item.name === "BURN OIL");
    S.useSupply(fight, "inventory", index, high, { target: "BONE SPLINTER" });
    defend(fight, "parry");
    until(fight, "attack");
    expect(strike(fight, "BRITTLE EDGE", low).packets).toEqual([3]);
    expect(fight.enemy.counters.bleed).toBe(2);
});

test("Siren's Song rerolls one defence die and spends the carried charge", () => {
    const item = find("inventory", "SIREN’S SONG");
    const fight = start(2, 492, "BONE SPLINTER", hero({ inventory: [item] }));
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, low);
    const offer = S.reviewDiceOptions(fight).find(option => option.name === item.name);
    S.replaceReviewedDie(fight, offer.id, 0, undefined, high);
    expect(fight.lastRoll.total).toBe(13);
    expect(fight.supplies.inventory[0].uses).toBe(item.uses - 1);
    S.advance(fight);
    expect(fight.hit).toBe(false);
});

test("Vomiting Frog rerolls selected damage dice with their original sides and applies two hero venom", () => {
    const item = find("inventory", "VOMITING FROG");
    const fight = ready(start(2, 492, "RIME SPEAR", hero({ inventory: [item] })));
    rollDamage(fight, "COLD TOUCH", low);
    const offer = S.damageDiceOptions(fight).find(option => option.name === item.name);
    S.modifyDamageDice(fight, offer.id, 0, [0, 2], high);
    expect(S.damagePools(fight)[0].dice).toEqual([3, 1, 3]);
    expect(fight.hero.counters.venom).toBe(2);
});

test("Guardian's Eye uses a charge for an automatic parry and a selected attack reroll", () => {
    const item = find("inventory", "GUARDIAN’S EYE");
    const fight = start(2, 492, "BONE SPLINTER", hero({ inventory: [item] }));
    until(fight, "defend");
    S.useSupply(fight, "inventory", 0);
    expect(fight.phase).toBe("afterDefence");
    expect(fight.supplies.inventory[0].uses).toBe(item.uses - 1);
    until(fight, "attack");
    S.strike(fight, action(fight, "BRITTLE EDGE"));
    S.advance(fight, low);
    expect(S.reviewRerollOptions(fight).some(offer => offer.id === "watchfulGaze")).toBe(true);
    S.rerollDice(fight, [0], high, "watchfulGaze");
    expect(fight.phase).toBe("heroDamage");
});

test("Storm Bullets from a carried item adds its printed d3 plus three on damage review", () => {
    const item = find("inventory", "TEARS OF THE SKY-FATHER");
    const fight = ready(start(2, 492, "BONE SPLINTER", hero({ inventory: [item] }), ["wind"]));
    rollDamage(fight, "BRITTLE EDGE", low);
    const offer = S.damageAddons(fight).find(option => option.id === "supply:0");
    expect(offer).toBeDefined();
    S.useDamageAddon(fight, offer.id, high);
    expect(fight.hero.spirit).toBe(37);
    expect(S.advance(fight).packets).toEqual([8]);
});

test("Shadow Clone offers separate choices for incoming damage and counters and spends clone health", () => {
    const talismans = [find("talismans", "ENTOMBED OBLIVION")];
    const fight = start(4, 127, "BONE SPLINTER", hero({ talismans }), ["dark"]);
    until(fight, "defend");
    while (!S.currentAttack(fight).name.startsWith("Cold Front")) {
        defend(fight, "evade");
        until(fight, "defend");
    }
    const active = useGear(fight, "shadowClone");
    expect(active.shadowClone).toBe(9);
    expect(active.hero.spirit).toBe(34);
    S.defend(active, "take");
    S.advance(active, high);
    while (!active.pending.length && active.phase === "applyEnemyDamage") S.advance(active, high);
    const split = S.transition(S.timeline(active), "Redirect one damage", state => S.damageDecision(state, "1"));
    expect(S.undo(split).present.shadowClone).toBe(9);
    expect(split.present.shadowClone).toBe(8);
    expect(split.present.hero.health).toBeLessThan(active.hero.health);
    expect(split.present.pending[0].kind).toBe("shadowCounter");
    S.damageDecision(split.present, "1");
    S.damageDecision(split.present, "0");
    expect(split.present.shadowClone).toBe(6);
    expect(split.present.hero.counters).toMatchObject({ frost: 0, drenched: 2 });
});

test("Polished Plate and carried Golden Glamour roll one die per point of post-armour damage", () => {
    for (const plate of [true, false]) {
        const armourItem = plate ? find("armour", "HUNAPUH’S MIRROR") : undefined;
        const inventory = plate ? [] : [find("inventory", "MUISCA TUNJO")];
        const fight = start(2, 492, "BONE SPLINTER", hero({ armourItem, armour: armourItem?.armour ?? 0, inventory }));
        until(fight, "defend");
        S.defend(fight, "take");
        S.advance(fight);
        expect(S.damageReviewOptions(fight).find(option => option.id === "plate").label)
            .toContain(plate ? "Polished Plate" : "Golden Glamour");
        const count = fight.pending[0].loss;
        const saved = S.transition(S.timeline(fight), "Roll for protection", state =>
            S.damageDecision(state, "plate", dice([5, ...Array.from({ length: count - 1 }, () => 1)])));
        expect(saved.present.hero.health).toBe(fight.hero.health - count + 1);
        expect(saved.present.hero.spirit).toBe(36);
        expect(S.undo(saved).present.hero.spirit).toBe(40);
    }
});

test("Cheap Shot and Renewal refund only what the failed action actually paid", () => {
    for (const [talisman, name, stat] of [
        ["DARKWATER PENDANT", "BRITTLE EDGE", "stamina"],
        ["GARLAND OF CEREMONY", "SKY MANTRA", "spirit"]
    ]) {
        const character = hero({ might: 1, will: 1, talismans: [find("talismans", talisman)] });
        const fight = ready(start(2, 492, name === "SKY MANTRA" ? "CHIMING STAFF" : "BONE SPLINTER", character, ["wind"]));
        const move = action(fight, name);
        S.strike(fight, move);
        S.advance(fight, low);
        expect(fight.hero[stat]).toBe(40 - move.cost);
        const refund = S.transition(S.timeline(fight), "Refund missed attack", state => S.chooseStrikeEffect(state, "refund"));
        expect(refund.present.hero[stat]).toBe(40);
        expect(S.undo(refund).present.hero[stat]).toBe(40 - move.cost);
    }
});

test("Dagger Flurry is offered after a dagger deals damage", () => {
    const fighter = hero({ talismans: [find("talismans", "GRAVEROBBER’S RING")] });
    const fight = ready(start(2, 492, "BONE SPLINTER", fighter));
    rollDamage(fight, "BRITTLE EDGE", low);
    const result = S.advance(fight);
    expect(fight.pending[0].name).toBe("Dagger Flurry");
    S.chooseStrikeEffect(fight, "flurry", high);
    expect(fight.enemy.health).toBe(result.after - 6);
});

test("Spores from Fungal Bloom heals or retaliates using the printed die bands", () => {
    const armourItem = S.applyAugment(find("armour", "BEAST FUR"), "armour", find("augments", "FUNGAL BLOOM"));
    const fight = start(2, 492, "RIME SPEAR", hero({ armourItem, armour: armourItem.armour }));
    until(fight, "defend");
    S.defend(fight, "take");
    const hit = S.advance(fight);
    S.chooseStrikeEffect(fight, "release", high);
    expect(fight.hero.health).toBe(hit.after + 6);
    expect(fight.enemy.health).toBe(54);
    expect(fight.usages.spores.count).toBe(1);
});

test("Swallowed Sun's Purging Charm rerolls one parry die, heals, and lets the hero choose two counters", () => {
    const fight = start(2, 492, "BONE SPLINTER", hero({ talismans: [find("talismans", "SWALLOWED SUN")] }));
    until(fight, "defend");
    S.addCounters(fight, "hero", "bleed", 2);
    S.addCounters(fight, "hero", "curse", 1);
    S.defend(fight, "parry");
    S.advance(fight, dice([1, 2]));
    const rolled = S.transition(S.timeline(fight), "Purging Charm", state => S.replaceReviewedDie(state, "purgingCharm", 0, undefined, high));
    expect(rolled.present.lastRoll.dice).toEqual([6, 2]);
    expect(rolled.present.hero.health).toBe(fight.hero.health + 2);
    const cleaned = S.transition(rolled, "Choose counters", state => {
        S.chooseCounter(state, "bleed");
        S.chooseCounter(state, "curse");
    });
    expect(cleaned.present.hero.counters).toMatchObject({ bleed: 1, curse: 0 });
    expect(S.reviewDiceOptions(cleaned.present).some(option => option.id === "purgingCharm")).toBe(false);
    expect(S.undo(cleaned).present.hero.counters).toEqual(fight.hero.counters);
    expect(S.redo(S.undo(rolled)).present).toEqual(rolled.present);
    S.advance(cleaned.present);
    expect(cleaned.present.hit).toBe(false);
});

test("Undertide Shard supplies Purging Charm and keeps the original damage die size", () => {
    const talisman = S.applyAugment(find("talismans", "PALESTONE STRENGTH"), "talisman", find("augments", "UNDERTIDE SHARD"));
    const fight = ready(start(2, 492, "BONE SPLINTER", hero({ talismans: [talisman] })));
    rollDamage(fight, "BRITTLE EDGE", low);
    const before = fight.hero.health;
    S.modifyDamageDice(fight, "purgingCharm", 0, [1], high);
    expect(S.damagePools(fight)[0].dice).toEqual([1, 2]);
    expect(fight.hero.health).toBe(before + 2);
    expect(S.damageDiceOptions(fight).some(option => option.id === "purgingCharm")).toBe(false);
    expect(S.advance(fight).packets).toEqual([3]);
});

test("Captain’s Favour restores exactly one chosen spent pistol ability with Dual Wielding", () => {
    const talismans = [find("talismans", "SIGIL OF CORTÉS")];
    for (const talents of [[], ["Dual Wielding"]]) {
        const fight = ready(start(2, 376, "VIBORA NEGRA", hero({ talismans, talents })));
        expect(S.gearSelections(fight, "captainsFavour")).toEqual([]);
        strike(fight, "STAGGER SHOT", low);
        ready(fight);
        strike(fight, "EXPLOSIVE SHOT", low);
        ready(fight);
        strike(fight, "STAGGER SHOT", low);
        ready(fight);
        expect(S.gearAbilities(fight).some(option => option.id === "captainsFavour")).toBe(Boolean(talents.length));
        if (!talents.length) continue;
        expect(S.gearSelections(fight, "captainsFavour").map(option => option.id)).toEqual(["staggerShot", "explosiveShot"]);
        const restored = useGear(fight, "captainsFavour", "staggerShot");
        expect(restored.usages.explosiveShot.count).toBe(1);
        expect(restored.usages.staggerShot.count).toBe(1);
        strike(restored, "STAGGER SHOT", low);
        ready(restored);
        expect(() => S.strike(restored, action(restored, "STAGGER SHOT"))).toThrow("per-fight limit");
        expect(S.gearAbilities(restored).some(option => option.id === "captainsFavour")).toBe(false);
    }
});

test("Powder Roll restores all spent uses of both available pistol abilities and consumes its charge", () => {
    const powder = find("inventory", "POWDER ROLL");
    const fight = ready(start(2, 492, "VIBORA NEGRA", hero({ inventory: [powder] })));
    expect(() => S.useSupply(fight, "inventory", 0)).toThrow("spent ability");
    strike(fight, "STAGGER SHOT", low);
    ready(fight);
    strike(fight, "EXPLOSIVE SHOT", low);
    const spent = S.transition(S.timeline(fight), "Use Powder Roll", state => S.useSupply(state, "inventory", 0));
    expect(spent.present.usages.staggerShot).toBeUndefined();
    expect(spent.present.usages.explosiveShot).toBeUndefined();
    expect(spent.present.supplies.inventory[0]?.uses ?? 0).toBe(powder.uses - 1);
    expect(S.undo(spent).present).toEqual(fight);
});

test("Fortitude restores two stamina and Equilibrium raises only the lower resource once each", () => {
    for (const [name, id, expected] of [
        ["PALESTONE STRENGTH", "fortitude", [5, 10]],
        ["SPIRAL OF BALANCE", "equilibrium", [10, 10]]
    ]) {
        const fight = start(2, 492, "BONE SPLINTER", hero({ stamina: 3, spirit: 10, talismans: [find("talismans", name)] }));
        const used = useGear(fight, id);
        expect([used.hero.stamina, used.hero.spirit]).toEqual(expected);
        expect(S.gearAbilities(used).some(option => option.id === id)).toBe(false);
    }
});

test("Stoning costs three spirit, needs Earth, and counts only one through three against armour", () => {
    const character = hero({ talismans: [find("talismans", "XOCHI’S JUDGEMENT")] });
    const inactive = ready(start(2, 492, "BONE SPLINTER", character));
    expect(() => S.strike(inactive, action(inactive, "STONING"))).toThrow("elements");
    const fight = ready(start(2, 492, "BONE SPLINTER", character, ["earth"]));
    expect(strike(fight, "STONING", dice([1, 3, 4, 6]))).toMatchObject({ packets: [4], bypass: true });
    expect(fight.hero.spirit).toBe(37);
});

test("Fated Hero converts a miss, then applies a chosen counter after damage", () => {
    const character = hero({ might: 1, talismans: [find("talismans", "SIGIL OF CORTÉS")] });
    const fight = ready(start(2, 492, "BONE SPLINTER", character));
    S.strike(fight, action(fight, "BRITTLE EDGE"));
    S.advance(fight, low);
    expect(S.reviewSuccessOptions(fight).some(option => option.id === "fatedHero")).toBe(true);
    const accepted = S.transition(S.timeline(fight), "Fated Hero", state => S.acceptWithAbility(state, "fatedHero"));
    S.advance(accepted.present, high);
    const result = S.advance(accepted.present);
    expect(result.after).toBeLessThan(result.before);
    expect(accepted.present.enemy.counters.bleed).toBe(0);
    S.chooseCounter(accepted.present, "bleed");
    expect(accepted.present.enemy.counters.bleed).toBe(1);
    expect(accepted.present.usages.fatedHero.count).toBe(1);
    expect(S.undo(accepted).present.phase).toBe("reviewRoll");
});

test("Sparking Flint boosts pistol abilities while carried and leaves melee damage alone", () => {
    const flint = find("inventory", "SPARKING FLINT");
    for (const inventory of [[], [flint]]) {
        const character = hero({ inventory });
        const pistol = ready(start(2, 376, "VIBORA NEGRA", character));
        expect(strike(pistol, "STAGGER SHOT", low).packets).toEqual([6 + inventory.length]);
        const melee = ready(start(2, 376, "BONE SPLINTER", character));
        expect(strike(melee, "BRITTLE EDGE", low).packets).toEqual([2]);
    }
});

for (const armourItem of C.armour.filter(item => item.name === "ASHEN PADDING")) {
    test("Ashen Padding at entry " + armourItem.entry + " ignores one hit and pays the exact Rebound shortfall", () => {
        for (const elements of [[], ["wind"]]) {
            const fight = start(2, 376, "BONE SPLINTER", hero({ armourItem, armour: armourItem.armour }), elements);
            until(fight, "defend");
            S.defend(fight, "parry");
            S.advance(fight, dice([1, 1]));
            if (elements.length) {
                const rebound = S.reviewSuccessOptions(fight).find(option => option.id === "rebound");
                expect(rebound.cost).toBe(1);
                const result = S.transition(S.timeline(fight), "Rebound", state => S.acceptWithAbility(state, "rebound"));
                expect(result.present.hit).toBe(false);
                expect(result.present.hero.stamina).toBe(39);
                expect(S.undo(result).present.lastRoll.total).toBe(8);
            } else {
                expect(fight.phase).toBe("enemyDamage");
                const used = useGear(fight, "ashCloud");
                expect(used.freeEvades).toBe(fight.freeEvades + 1);
                expect(S.advance(used).after).toBe(fight.hero.health);
                expect(S.gearAbilities(used).some(option => option.id === "ashCloud")).toBe(false);
            }
        }
    });
}

test("Crimson Carapace needs Water for Thriving Growth and Weeping Sap", () => {
    const armourItem = find("armour", "CRIMSON CARAPACE");
    for (const elements of [[], ["water"]]) {
        const fight = start(2, 376, "BONE SPLINTER", hero({ armourItem, armour: armourItem.armour }), elements);
        until(fight, "defend");
        S.defend(fight, "take");
        expect(S.gearAbilities(fight).some(option => option.id === "thrivingGrowth")).toBe(Boolean(elements.length));
        if (elements.length) {
            const used = useGear(fight, "thrivingGrowth");
            expect(used.hero.spirit).toBe(44);
            expect(used.enemy.health).toBe(fight.enemy.health - 6);
            S.advance(used);
            expect(used.hero.health).toBe(fight.hero.health);
            expect(used.enemy.counters.drenched).toBe(0);
        }
        S.advance(fight);
        expect(fight.enemy.counters.drenched).toBe(elements.length ? 2 : 0);
        until(fight, "defend");
        S.defend(fight, "take");
        S.advance(fight);
        expect(fight.enemy.counters.drenched).toBe(elements.length ? 2 : 0);
    }
});

test("Mireheart Bark applies its opening drenched counter and soaks the enemy at 15 health", () => {
    const armourItem = find("armour", "MIREHEART BARK");
    for (const elements of [[], ["water"]]) {
        const fight = start(2, 376, "BONE SPLINTER", hero({ health: 16, armourItem, armour: armourItem.armour }), elements);
        until(fight, "defend");
        expect(fight.enemy.counters.drenched).toBe(elements.length ? 1 : 0);
        S.defend(fight, "take");
        S.advance(fight);
        expect(fight.hero.health).toBeLessThanOrEqual(15);
        expect(fight.pending.some(effect => effect.status === "drenched")).toBe(Boolean(elements.length));
        while (fight.pending.length) S.advance(fight);
        expect(Boolean(fight.enemy.conditions.drenched)).toBe(Boolean(elements.length));
    }
});

for (const name of ["BLAZING CODEX", "CHARRED PALMETO"]) {
    test(name + " spends Fire Wall’s charge and spirit and only retaliates on red moves", () => {
        const codex = find("codices", name);
        const character = hero({ codices: [codex] });
        const fight = start(1, 412, "RIME SPEAR", character, ["fire"]);
        const cast = S.transition(S.timeline(fight), "Cast Fire Wall", state => S.useSupply(state, "codices", 0));
        expect(cast.present.hero.spirit).toBe(36);
        expect(cast.present.supplies.codices[0]?.uses ?? 0).toBe(codex.uses - 1);
        expect(S.undo(cast).present).toEqual(fight);
        until(cast.present, "defend");
        expect(cast.present.enemy.health).toBe(fight.enemy.health - 6);
        defend(cast.present, "evade");
        until(cast.present, "defend");
        expect(cast.present.enemy.health).toBe(fight.enemy.health - 6);
    });
}

test("Sorrow Chord offers Tenacious at the first drop below ten and applies the chosen resource", () => {
    const armourItem = S.applyAugment(find("armour", "BEAST FUR"), "armour", find("augments", "SORROW CHORD"));
    const fight = start(2, 376, "BONE SPLINTER", hero({ health: 10, armourItem, armour: armourItem.armour }));
    until(fight, "defend");
    S.defend(fight, "take");
    S.advance(fight);
    expect(fight.pending[0].name).toBe("Tenacious");
    const gained = S.transition(S.timeline(fight), "Choose spirit", state => S.chooseResource(state, "spirit"));
    expect(gained.present.hero.spirit).toBe(42);
    expect(gained.present.hero.stamina).toBe(40);
    expect(S.undo(gained).present.pending[0].name).toBe("Tenacious");
    expect(gained.present.usages.tenacious.count).toBe(1);
});

test("SIEGEBREAKER gives Obsidian Ram a failed-parry window, bypass damage, and a next-attack bonus", () => {
    const shield = S.applyAugment(weapon("SCALED SHIELD"), "weapon", find("augments", "SIEGEBREAKER"));
    const fight = start(2, 376, "BONE SPLINTER", hero({ might: 2 }), [], shield);
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, dice([1, 1]));
    expect(S.reviewRerollOptions(fight).some(offer => offer.id === "obsidianRam")).toBe(true);
    const used = S.transition(S.timeline(fight), "Obsidian Ram", state => S.rerollDice(state, [0, 1], dice([3, 3, 6, 6]), "obsidianRam"));
    expect(used.present.lastRoll.total).toBe(13);
    expect(used.present.enemy.health).toBe(fight.enemy.health - 6);
    expect(used.present.usages.obsidianRam.count).toBe(1);
    expect(S.undo(used).present).toEqual(fight);
    until(used.present, "attack");
    S.strike(used.present, action(used.present, "BRITTLE EDGE"));
    S.advance(used.present, dice([3, 3]));
    expect(used.present.lastRoll.total).toBe(9);
});

test("Plumed Mantle restores both resources on a successful free evade", () => {
    const armourItem = S.applyAugment(find("armour", "BEAST FUR"), "armour", find("augments", "PLUMED MANTLE"));
    const fight = start(2, 376, "BONE SPLINTER", hero({ armourItem }));
    until(fight, "defend");
    defend(fight, "evade");
    expect(fight.freeEvade).toBe(true);
    expect(fight.hit).toBe(false);
    expect([fight.hero.stamina, fight.hero.spirit]).toEqual([41, 41]);
});

test("Obsidian Ram and Shield Bash use the accepted reroll after Shadow Luck", () => {
    for (const id of ["obsidianRam", "shieldBash"]) {
        const base = weapon("SCALED SHIELD");
        const shield = id === "obsidianRam" ? S.applyAugment(base, "weapon", find("augments", "SIEGEBREAKER")) : base;
        const fight = start(2, 376, "BONE SPLINTER", hero({ might: 2, agility: 2, passives: ["Shadow Luck"] }), ["dark"], shield);
        until(fight, "defend");
        S.defend(fight, "parry");
        S.advance(fight, dice([1, 1]));
        const rerolled = S.transition(S.timeline(fight), id, state => S.rerollDice(state, [0, 1], dice([1, 2]), id));
        expect(rerolled.present.lastRoll.total).toBeLessThan(rerolled.present.rollReview.difficulty);
        expect(rerolled.present.attackModifier).toBe(0);
        expect(rerolled.present.enemy.health).toBe(fight.enemy.health);
        const corrected = S.transition(rerolled, "Shadow Luck", state =>
            S.replaceReviewedDie(state, "shadowLuck", 0, undefined, dice([])));
        const accepted = S.transition(corrected, "Accept parry", state => S.advance(state, dice(id === "obsidianRam" ? [3, 3] : [])));
        expect(accepted.present.hit).toBe(false);
        expect(accepted.present.attackModifier).toBe(1);
        expect(accepted.present.enemy.health).toBe(fight.enemy.health - (id === "obsidianRam" ? 4 : 0));
        expect(accepted.present.usages[id].count).toBe(1);
        expect(S.undo(accepted).present).toEqual(corrected.present);
        expect(S.redo(S.undo(accepted)).present).toEqual(accepted.present);
        S.advance(rerolled.present, dice([]));
        expect(rerolled.present.hit).toBe(true);
        expect(rerolled.present.attackModifier).toBe(0);
        expect(rerolled.present.enemy.health).toBe(fight.enemy.health);
    }
});

test("Rebound can complete a Shield Bash or Obsidian Ram reroll successfully", () => {
    for (const id of ["shieldBash", "obsidianRam"]) {
        const base = weapon("SCALED SHIELD");
        const shield = id === "obsidianRam" ? S.applyAugment(base, "weapon", find("augments", "SIEGEBREAKER")) : base;
        const fight = start(2, 376, "LION’S LEAP", hero({ agility: 2 }), ["wind"], shield);
        until(fight, "defend");
        S.defend(fight, "parry");
        S.advance(fight, dice([1, 1]));
        S.rerollDice(fight, [0, 1], dice([1, 1]), id);
        const rebound = S.reviewSuccessOptions(fight).find(option => option.id === "rebound");
        const applied = S.transition(S.timeline(fight), "Rebound", state =>
            S.acceptWithAbility(state, "rebound", dice(id === "obsidianRam" ? [5, 5] : [])));
        expect(applied.present.hit).toBe(false);
        expect(applied.present.hero.stamina).toBe(40 - rebound.cost);
        expect(applied.present.attackModifier).toBe(1);
        expect(applied.present.enemy.health).toBe(fight.enemy.health - (id === "obsidianRam" ? 6 : 0));
        expect(S.undo(applied).present).toEqual(fight);
    }
});

test("Quickdraw swaps to a carried pistol during combat and Undo restores the original loadout", () => {
    const inventory = [find("inventory", "WITCHFINDER’S BRACE")];
    const weapons = [weapon("VIBORA NEGRA"), weapon("LEADER OF THE PACK"), weapon("BONE SPLINTER")];
    const fight = ready(start(2, 376, weapons[0], hero({ weapons, inventory })));
    strike(fight, "STAGGER SHOT", low);
    ready(fight);
    const options = S.gearSelections(fight, "quickdraw");
    expect(options.map(option => option.label)).toEqual(["Swap VIBORA NEGRA for LEADER OF THE PACK"]);
    const swapped = S.transition(S.timeline(fight), "Quickdraw", state => S.useGearAbility(state, "quickdraw", high, options[0].id));
    const current = swapped.present;
    expect(current.loadout[0].name).toBe("LEADER OF THE PACK");
    expect(current.usages.staggerShot.count).toBe(1);
    expect(current.supplies.inventory).toEqual(inventory);
    expect(S.supportedActions(current).some(move => move.name === "STAGGER SHOT")).toBe(false);
    expect(S.gearAbilities(current).some(ability => ability.id === "quickdraw")).toBe(false);
    expect(S.undo(swapped).present).toEqual(fight);
    const redone = S.redo(S.undo(swapped));
    expect(redone.present.loadout[0].name).toBe("LEADER OF THE PACK");
    expect(strike(current, "RIPSHOT ROUND", low).packets).toEqual([3]);
    const withoutBrace = ready(start(2, 376, weapons[0], hero({ weapons })));
    expect(() => S.useGearAbility(withoutBrace, "quickdraw", high, options[0].id)).toThrow("unavailable");
});

test("Moon-touched Relic casts the printed 2d6+3 Tidal Pool and boosts only the next round’s defence", () => {
    const item = find("inventory", "MOON-TOUCHED RELIC");
    const character = hero({ inventory: [item] });
    const dry = ready(start(2, 376, "RIME SPEAR", character));
    expect(() => S.useSupply(dry, "inventory", 0)).toThrow("elements");
    const fight = ready(start(2, 376, "RIME SPEAR", character, ["water"]));
    const cast = S.transition(S.timeline(fight), "Use Moon-touched Relic", state => S.useSupply(state, "inventory", 0));
    expect(cast.present.hero.spirit).toBe(37);
    expect(cast.present.supplies.inventory[0].uses).toBe(item.uses - 1);
    expect(S.undo(cast).present).toEqual(fight);
    until(cast.present, "heroDamage");
    S.advance(cast.present, dice([2, 3]));
    expect(S.advance(cast.present).packets).toEqual([8]);
    S.advance(cast.present);
    expect(cast.present.enemy.counters.drenched).toBe(2);
    until(cast.present, "defend");
    defend(cast.present, "parry", dice([1, 1]));
    expect(cast.present.lastRoll.total).toBe(9);
    until(cast.present, "attack");
    strike(cast.present, "COLD TOUCH", low);
    until(cast.present, "defend");
    defend(cast.present, "evade", dice([1, 1]));
    expect(cast.present.lastRoll.total).toBe(8);
});

test("Mattila’s Eye spends a charge and one spirit for the on-hit resource choice", () => {
    const item = find("inventory", "MATTILA’S EYE");
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [item] })));
    const cast = S.transition(S.timeline(fight), "Use Mattila’s Eye", state => S.useSupply(state, "inventory", 0));
    expect(cast.present.hero.spirit).toBe(39);
    expect(cast.present.supplies.inventory[0]?.uses ?? 0).toBe(item.uses - 1);
    until(cast.present, "heroDamage");
    S.advance(cast.present);
    const result = S.advance(cast.present);
    expect(result.after).toBe(result.before);
    S.advance(cast.present);
    expect(cast.present.pending[0].rewards).toEqual({ spirit: 6, stamina: 5 });
    const chose = S.transition(cast, "Restore stamina", state => S.chooseResource(state, "stamina"));
    expect(chose.present.hero.stamina).toBe(45);
    expect(S.undo(chose).present.pending[0].name).toBe("Improved Concentration");
});

test("Vulture Feathers’ Scavenge preserves the last inventory charge on six only", () => {
    const talisman = S.applyAugment(find("talismans", "PALESTONE STRENGTH"), "talisman", find("augments", "VULTURE FEATHERS"));
    const item = find("inventory", "CORRUPTED BLOOD");
    for (const face of [5, 6]) {
        const fight = ready(start(2, 376, "BONE SPLINTER", hero({ talismans: [talisman], inventory: [item] })));
        const used = S.transition(S.timeline(fight), "Use Corrupted Blood", state => S.useSupply(state, "inventory", 0, dice([face])));
        expect(used.present.hero.health).toBe(fight.hero.health + 2);
        expect(used.present.hero.stamina).toBe(fight.hero.stamina + 6);
        expect(used.present.supplies.inventory[0]?.uses ?? 0).toBe(Number(face === 6));
        expect(() => S.useSupply(used.present, "inventory", 0)).toThrow("this round");
        expect(S.undo(used).present).toEqual(fight);
    }
});

test("Powder Roll asks which equipped pistol to restore when both have spent uses", () => {
    const powder = find("inventory", "POWDER ROLL");
    const character = hero({ talents: ["Dual Wielding"], inventory: [powder] });
    const fight = ready(start(2, 376, "VIBORA NEGRA", character, [], weapon("LEADER OF THE PACK")));
    strike(fight, "STAGGER SHOT", low);
    ready(fight);
    strike(fight, "RIPSHOT ROUND", low);
    expect(() => S.useSupply(fight, "inventory", 0)).toThrow("Choose an equipped pistol");
    const options = S.supplyTargets(fight, powder);
    expect(options.map(option => option.label)).toEqual(["VIBORA NEGRA", "LEADER OF THE PACK"]);
    S.useSupply(fight, "inventory", 0, high, { target: options[1].id });
    expect(fight.usages.staggerShot.count).toBe(1);
    expect(fight.usages.ripshotRound).toBeUndefined();
});

test("Flourish spends the attack to select a carried weapon of the same type, once per fight", () => {
    const inventory = [find("inventory", "CAPTAIN’S CAPE")];
    const weapons = [weapon("RIME SPEAR"), weapon("CUETZPAL SPINE"), weapon("BONE SPLINTER")];
    const fight = start(2, 376, weapons[0], hero({ weapons, inventory }));
    expect(S.gearAbilities(fight).some(option => option.id === "flourish")).toBe(false);
    ready(fight);
    expect(S.gearSelections(fight, "flourish").map(option => option.label)).toEqual(["Swap RIME SPEAR for CUETZPAL SPINE"]);
    const history = S.transition(S.timeline(fight), "Flourish", state =>
        S.useGearAbility(state, "flourish", high, S.gearSelections(state, "flourish")[0].id));
    const swapped = history.present;
    expect(swapped.phase).toBe("roundEnd");
    expect(swapped.loadout[0].name).toBe(weapons[1].name);
    expect(swapped.enemy.health).toBe(fight.enemy.health);
    expect(swapped.supplies.inventory).toEqual(inventory);
    expect(S.undo(history).present).toEqual(fight);
    expect(S.redo(S.undo(history)).present).toEqual(swapped);
    ready(swapped);
    expect(S.gearAbilities(swapped).some(option => option.id === "flourish")).toBe(false);
    expect(strike(swapped, "SKEWER", low).packets.length).toBeGreaterThan(0);
});

test("Storm Caller offers one pre-combat choice and runs the selected spell at its printed timing", () => {
    const inventory = [find("inventory", "SHAMAN’S NOSE-RING")];
    for (const spell of ["Storm Claw", "Wind Bullets", "Wind Rush"]) {
        const initial = start(2, 376, "RIME SPEAR", hero({ inventory }), ["wind"]);
        expect(S.gearSelections(initial, "stormCaller").map(option => option.id)).toEqual(["Storm Claw", "Wind Bullets", "Wind Rush"]);
        const fight = useGear(initial, "stormCaller", spell);
        expect(S.gearAbilities(fight).some(option => option.id === "stormCaller")).toBe(false);
        if (spell === "Wind Rush") {
            until(fight, "defend");
            const active = useGear(fight, "windRush");
            const before = active.enemy.health;
            defend(active, "evade", dice([1, 1, 6, 6]));
            expect(active.hero.spirit).toBe(38);
            expect(active.enemy.health).toBe(before - 6);
        } else if (spell === "Wind Bullets") {
            ready(fight);
            rollDamage(fight, "COLD TOUCH", low);
            S.useDamageAddon(fight, "windBullets");
            expect(fight.hero.spirit).toBe(37);
            expect(S.advance(fight).packets).toEqual([6]);
            expect(fight.usages.windBullets.count).toBe(1);
        } else {
            ready(fight);
            S.strike(fight, action(fight, "Storm Claw"));
            expect(fight.phase).toBe("heroDamage");
            S.advance(fight, high);
            expect(S.advance(fight).packets).toEqual([12]);
            expect(fight.hero.spirit).toBe(38);
        }
        expect(S.supportedActions(fight).some(option => option.name === "Storm Claw")).toBe(spell === "Storm Claw");
        expect(S.gearSelections(fight, "stormCaller")).toEqual([]);
    }
    const withoutWind = useGear(start(2, 376, "RIME SPEAR", hero({ inventory })), "stormCaller", "Storm Claw");
    ready(withoutWind);
    expect(() => S.strike(withoutWind, action(withoutWind, "Storm Claw"))).toThrow("elements");
});

test("Echo of Stillness cancels a hero threshold once per adventure and keeps later counters", () => {
    const character = hero({ passives: ["Echo of Stillness"] });
    const fight = start(2, 376, "RIME SPEAR", character);
    S.addCounters(fight, "enemy", "bleed", 6);
    expect(S.canEchoStillness(fight)).toBe(false);
    S.advance(fight);
    S.addCounters(fight, "hero", "curse", 6);
    S.addCounters(fight, "hero", "curse", 1);
    const history = S.transition(S.timeline(fight), "Echo of Stillness", S.echoStillness);
    expect(history.present.hero.counters.curse).toBe(1);
    expect(history.present.hero.conditions.curse).toBeUndefined();
    expect(history.present.hero.spirit).toBe(40);
    expect(S.undo(history).present).toEqual(fight);
    expect(S.redo(S.undo(history)).present.echoStillnessUsed).toBe(true);
    const persisted = { ...character, echoStillnessUsed: history.present.echoStillnessUsed };
    const next = start(2, 376, "RIME SPEAR", persisted);
    const restarted = S.restartCombat(history, character);
    for (const state of [next, restarted.present]) {
        S.addCounters(state, "hero", "curse", 6);
        expect(S.canEchoStillness(state)).toBe(false);
        S.advance(state);
        expect(state.hero.spirit).toBe(0);
    }
});

test("Mind Well applies once after Broken recovery and requires Water", () => {
    const talismans = [find("talismans", "LUMINAR’S PENDANT")];
    for (const elements of [[], ["water"]]) {
        const fight = start(2, 376, "RIME SPEAR", hero({ spirit: 0, talismans }), elements);
        S.advance(fight, high);
        expect(fight.phase).toBe("brokenRoll");
        until(fight, "defend");
        S.defend(fight, "take");
        until(fight, "recover");
        const recovered = S.transition(S.timeline(fight), "Round recovery", S.advance);
        expect(recovered.present.hero.spirit).toBe(elements.length ? 24 : 12);
        expect(S.undo(recovered).present.hero.spirit).toBe(0);
        S.advance(recovered.present);
        S.advance(recovered.present);
        expect(recovered.present.hero.spirit).toBe(elements.length ? 24 : 12);
    }
});

for (const name of ["SERPENTSCALE JERKIN", "RUSTED CORAZA"]) {
    test(name + " saves a lethal hit on two or higher while still taking the printed status counters", () => {
        const armourItem = find("armour", name);
        for (const face of [1, 2]) {
            const fight = start(4, 127, "RIME SPEAR", hero({ health: 1, armourItem, armour: armourItem.armour }));
            until(fight, "defend");
            while (!S.currentAttack(fight).name.startsWith("Cold Front")) {
                defend(fight, "evade");
                until(fight, "defend");
            }
            S.defend(fight, "take");
            S.advance(fight);
            while (!fight.pending.length && fight.phase === "applyEnemyDamage") S.advance(fight);
            expect(fight.pending[0].kind).toBe("resilient");
            const saved = S.transition(S.timeline(fight), "Resilient", state => S.advance(state, dice([face])));
            expect(saved.present.hero.health).toBe(face === 1 ? 0 : 1);
            expect(saved.present.hero.counters).toMatchObject({ frost: 1, drenched: 2 });
            expect(saved.present.usages.resilient.count).toBe(1);
            expect(S.undo(saved).present).toEqual(fight);
        }
    });
}

for (const [name, id, reduction, retaliation] of [
    ["RUSTED CORAZA", "deflection", 1, 3],
    ["CASTILIAN LION-GUARD", "ascendantGuard", 2, 6]
]) {
    test(name + " reacts on two prone rounds, reduces incoming damage, and ignores enemy armour", () => {
        const armourItem = find("armour", name);
        let fight = start(2, 376, "RIME SPEAR", hero({ stamina: 0, armourItem, armour: armourItem.armour }));
        for (let use = 1; use <= 3; use++) {
            until(fight, "defend");
            expect(fight.prone).toBe(true);
            S.defend(fight, "take");
            expect(S.gearAbilities(fight).some(option => option.id === id)).toBe(use <= 2);
            if (use === 3) break;
            const normal = S.copy(fight);
            S.advance(normal, high);
            const hp = fight.enemy.health;
            fight = useGear(fight, id);
            expect(fight.enemy.health).toBe(hp - retaliation);
            S.advance(fight, high);
            expect(fight.hero.health).toBe(normal.hero.health + reduction);
            expect(fight.usages[id].count).toBe(use);
            until(fight, "roundStart");
            S.addCounters(fight, "hero", "frost", 6);
            S.advance(fight);
        }
    });
}

for (const name of ["SERPENTSCALE JERKIN", "AFTERLIFE CHARM", "PATHFINDER’S WAY"]) {
    test(name + " supplies one Charm reroll per fight across defence and original damage dice", () => {
        const armourItem = find("armour", name);
        const talismans = armourItem ? [] : [find("talismans", name)];
        const character = hero({ armourItem, talismans });
        const fight = start(2, 376, "RIME SPEAR", character);
        until(fight, "defend");
        S.defend(fight, "parry");
        S.advance(fight, low);
        const rerolled = S.transition(S.timeline(fight), "Use Charm", state => S.replaceReviewedDie(state, "charm", 0, undefined, high));
        expect(rerolled.present.lastRoll.dice).toEqual([6, 1]);
        expect(S.undo(rerolled).present.lastRoll.dice).toEqual([1, 1]);
        until(rerolled.present, "attack");
        rollDamage(rerolled.present, "COLD TOUCH", low);
        expect(S.damageDiceOptions(rerolled.present).some(option => option.id === "charm")).toBe(false);

        const damage = ready(start(2, 376, "RIME SPEAR", character));
        rollDamage(damage, "COLD TOUCH", low);
        S.modifyDamageDice(damage, "charm", 0, [1], high);
        expect(S.damagePools(damage)[0].dice).toEqual([1, 3, 1]);
    });
}

test("Siren’s Song remains charged but unavailable after its first reroll in a fight", () => {
    const item = find("inventory", "SIREN’S SONG");
    const fight = start(2, 376, "RIME SPEAR", hero({ inventory: [item] }));
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, low);
    S.replaceReviewedDie(fight, "supply:0", 0, undefined, high);
    until(fight, "attack");
    strike(fight, "COLD TOUCH", low);
    until(fight, "defend");
    expect(fight.supplies.inventory[0].uses).toBe(item.uses - 1);
    expect(S.availableRollSupplies(fight, "charmSupply")).toEqual([]);
    expect(() => S.useSupply(fight, "inventory", 0, high, { review: true, die: 0 })).toThrow("once per fight");
});

test("Second Skin and Sacred Salts clear hero counters without clearing enemy counters", () => {
    const salts = find("inventory", "SACRED SALTS");
    const secondSkin = find("armour", "SECOND SKIN");
    for (const armourItem of [secondSkin, null]) {
        const inventory = armourItem ? [] : [salts];
        const fight = start(2, 376, "RIME SPEAR", hero({ health: 10, armourItem, armour: armourItem?.armour ?? 0, inventory }));
        until(fight, "defend");
        S.addCounters(fight, "hero", "bleed", 2);
        S.addCounters(fight, "hero", "venom", 3);
        S.addCounters(fight, "enemy", "curse", 1);
        const clean = state => armourItem ? S.useGearAbility(state, "purification", high) : S.useSupply(state, "inventory", 0, high);
        const history = S.transition(S.timeline(fight), "Purification", clean);
        const cleared = history.present;
        expect(Object.values(cleared.hero.counters)).toEqual(Array(6).fill(0));
        expect(cleared.enemy.counters.curse).toBe(1);
        expect(S.undo(history).present.hero.counters).toMatchObject({ bleed: 2, venom: 3 });
        if (!armourItem) {
            expect(cleared.supplies.inventory).toEqual([]);
            continue;
        }
        expect(() => clean(cleared)).toThrow("unavailable");
        S.defend(cleared, "take");
        S.advance(cleared);
        expect(cleared.hero.health).toBeLessThan(10);
        S.chooseResource(cleared, "stamina");
        expect(cleared.hero.stamina).toBe(42);
        expect(cleared.usages.tenacious.count).toBe(1);
    }
});

test("Order of Death consumes its charge at ten enemy health, ignoring armour, and is undoable", () => {
    const inventory = [find("inventory", "ORDER OF DEATH")];
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory })));
    expect(() => S.useSupply(fight, "inventory", 0)).toThrow("10 enemy health");
    while (fight.enemy.health > 10) {
        const move = action(fight, "COLD TOUCH");
        S.strike(fight, move);
        until(fight, "heroDamage");
        S.advance(fight, high);
        S.advance(fight);
        ready(fight);
    }
    const history = S.transition(S.timeline(fight), "Execution", state => S.useSupply(state, "inventory", 0));
    expect(history.present.enemy.health).toBe(0);
    expect(history.present.supplies.inventory).toEqual([]);
    expect(S.undo(history).present).toEqual(fight);
});

test("Jade Spiders’ Ravenous Swarm negates one hit and delivers bypass damage before reducing armour", () => {
    const talismans = [find("talismans", "JADE SPIDERS")];
    const fight = start(2, 376, "RIME SPEAR", hero({ talismans }));
    until(fight, "defend");
    S.defend(fight, "take");
    const swarm = useGear(fight, "ravenousSwarm");
    expect(swarm.enemy.health).toBe(fight.enemy.health - 3);
    expect(swarm.enemy.armour).toBe(fight.enemy.armour - 1);
    expect(S.advance(swarm).after).toBe(fight.hero.health);
    expect(swarm.usages.ravenousSwarm.count).toBe(1);
});

test("Challenge supplies apply their printed bonus or automatic pass and consume a charge", () => {
    for (const item of C.inventory.filter(value =>
        ["OBSIDIAN FIGURINE", "JADE PETALS", "DARKWATER WORT", "SERPENT’S TONGUE"].includes(value.name))) {
        const character = hero({ will: 2, might: 2, inventory: [item] });
        const attribute = ["JADE PETALS", "DARKWATER WORT"].includes(item.name) ? "will" : "might";
        const challenge = S.startChallenge(character, attribute, 6, 0, low);
        expect(challenge.result.total).toBe(4);
        if (attribute === "will") {
            expect(S.challengeOptions(character, S.startChallenge(character, "might", 6, 0, low))).toEqual([]);
        }
        const applied = S.transition(S.timeline(challenge), item.name, state => S.helpChallenge(state, character, "0"));
        expect(applied.present.inventory[0]?.uses ?? 0).toBe(item.uses - 1);
        if (item.name === "OBSIDIAN FIGURINE") {
            expect(applied.present.automatic).toBe(item.name);
            expect(applied.present.result.total).toBe(4);
        } else expect(applied.present.result.total).toBe(6);
        expect(S.undo(applied).present.inventory[0].uses).toBe(item.uses);
        expect(S.redo(S.undo(applied)).present).toEqual(applied.present);
    }
});

test("Echo of Knowing guarantees a challenge once across rolls and tracks the adventure use", () => {
    const character = hero({ passives: ["Echo of Knowing"] });
    const challenge = S.startChallenge(character, "will", 20, 0, low);
    const applied = S.transition(S.timeline(challenge), "Echo of Knowing", state => S.helpChallenge(state, character, "echo"));
    expect(applied.present.automatic).toBe("Echo of Knowing");
    expect(applied.present.result.total).toBeLessThan(20);
    expect(S.undo(applied).present.echoKnowingUsed).toBe(false);
    const nextHero = { ...character, echoKnowingUsed: applied.present.echoKnowingUsed };
    const next = S.startChallenge(nextHero, "might", 20, 0, low);
    expect(S.challengeOptions(nextHero, next)).toEqual([]);
});

test("Pounce rerolls the entire evade check with a one-point bonus and is limited to once per fight", () => {
    const talismans = [find("talismans", "SHADOW HEART")];
    const fight = start(2, 376, "RIME SPEAR", hero({ agility: 2, talismans }));
    until(fight, "defend");
    S.defend(fight, "evade");
    S.advance(fight, dice([1, 1]));
    const history = S.transition(S.timeline(fight), "Pounce", state => S.rerollDice(state, [0, 1], dice([1, 3]), "pounce"));
    expect(history.present.lastRoll.total).toBe(7);
    expect(history.present.hit).toBe(false);
    expect(history.present.usages.pounce.count).toBe(1);
    expect(S.undo(history).present.lastRoll.dice).toEqual([1, 1]);
    until(history.present, "defend");
    S.defend(history.present, "evade");
    S.advance(history.present, low);
    expect(S.reviewRerollOptions(history.present).some(offer => offer.id === "pounce")).toBe(false);
});

test("Rhythmic Strike banks four rerolls and Perfect Beat refunds an evade on doubles", () => {
    const talismans = [find("talismans", "DRUMMER’S BONE")];
    const fight = start(2, 376, "RIME SPEAR", hero({ talismans }));
    until(fight, "defend");
    expect(fight.rhythmicRerolls).toBe(4);
    const freeEvades = fight.freeEvades;
    S.defend(fight, "evade");
    S.advance(fight, dice([2, 3]));
    S.replaceReviewedDie(fight, "rhythmicStrike", 0, undefined, dice([3]));
    expect(fight.lastRoll.dice).toEqual([3, 3]);
    expect(fight.rhythmicRerolls).toBe(3);
    S.advance(fight);
    expect(fight.freeEvades).toBe(freeEvades);
    until(fight, "defend");
    defend(fight, "parry");
    until(fight, "attack");
    rollDamage(fight, "COLD TOUCH", low);
    for (const index of [0, 1, 2]) S.modifyDamageDice(fight, "rhythmicStrike", 0, [index], high);
    expect(S.damagePools(fight)[0].dice).toEqual([3, 3, 3]);
    expect(S.damageDiceOptions(fight).some(option => option.id === "rhythmicStrike")).toBe(false);
});

test("Swallowed Sun’s Eclipse costs three Spirit, hits at Will plus one, and adds three with Dark", () => {
    const talismans = [find("talismans", "SWALLOWED SUN")];
    for (const elements of [[], ["dark"]]) {
        const fight = ready(start(2, 376, "RIME SPEAR", hero({ talismans }), elements));
        const attack = action(fight, "ECLIPSE");
        expect(attack.dice).toBe("4d3+1");
        S.strike(fight, attack);
        S.advance(fight, dice([1, 1]));
        expect(fight.lastRoll.total).toBe(9);
        expect(fight.phase).toBe("heroDamage");
        S.advance(fight, low);
        expect(S.advance(fight)).toMatchObject({ packets: [5 + 3 * elements.length], bypass: true });
        expect(fight.hero.spirit).toBe(37);
        ready(fight);
        expect(() => S.strike(fight, action(fight, "ECLIPSE"))).toThrow("once per fight");
    }
});

test("Divine Destiny restores six health and adds two to only the next defence check", () => {
    const fight = start(2, 376, "RIME SPEAR", hero({ agility: 5, passives: ["Divine Destiny"] }));
    const active = useGear(fight, "divineDestiny");
    expect(active.hero.health).toBe(fight.hero.health + 6);
    expect(S.gearAbilities(active).some(option => option.id === "divineDestiny")).toBe(false);
    until(active, "defend");
    defend(active, "parry", dice([1, 1]));
    expect(active.lastRoll.total).toBe(9);
    expect(active.hit).toBe(false);
    until(active, "attack");
    strike(active, "COLD TOUCH", low);
    until(active, "defend");
    defend(active, "evade", dice([1, 1]));
    expect(active.lastRoll.total).toBe(7);
});

test("Webbed Spores adds three to a bleed action before armour once per fight", () => {
    const item = find("inventory", "WEBBED SPORES");
    const fight = ready(start(2, 376, "CUETZPAL SPINE", hero({ inventory: [item] })));
    rollDamage(fight, "PUNCTURE", () => 0.35);
    const baseline = S.copy(fight);
    const offer = S.damageAddons(fight).find(option => option.id === "supply:0");
    expect(offer.label).toBe("WEBBED SPORES · Add 3 damage");
    const used = S.transition(S.timeline(fight), "Pox Fungus", state => S.useDamageAddon(state, offer.id));
    expect(used.present.supplies.inventory[0].uses).toBe(2);
    const before = S.advance(baseline);
    const after = S.advance(used.present);
    expect(after.armour).toBe(2);
    expect(after.packets[0]).toBe(before.packets[0] + 3);
    expect(before.after - after.after).toBe(3);
    S.advance(used.present);
    expect(used.present.enemy.counters.bleed).toBe(1);
    ready(used.present);
    rollDamage(used.present, "PUNCTURE", low);
    expect(S.damageAddons(used.present).some(option => option.id === "supply:0")).toBe(false);
    expect(S.undo(used).present).toEqual(fight);
    expect(S.redo(S.undo(used)).present.usages.poxFungus.count).toBe(1);
});

test("Pox Fungus recognises a venom coating while an uncoated frost action stays ineligible", () => {
    const spores = find("inventory", "WEBBED SPORES");
    const coat = find("inventory", "BLIGHTFLY EGGS");
    const plain = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [spores] })));
    rollDamage(plain, "COLD TOUCH", low);
    expect(S.damageAddons(plain)).toEqual([]);
    expect(() => S.useSupply(plain, "inventory", 0)).toThrow("bleed or venom action");

    const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [spores, coat] })));
    S.useSupply(fight, "inventory", 1, high, { target: "COLD TOUCH" });
    rollDamage(fight, "COLD TOUCH", low);
    expect(S.damageAddons(fight)).toEqual([]);
    S.advance(fight);
    ready(fight);
    rollDamage(fight, "COLD TOUCH", low);
    S.useDamageAddon(fight, "supply:0");
    expect(S.advance(fight).packets).toEqual([6]);
    expect(fight.enemy.counters.venom).toBe(2);
});

for (const name of ["TOXIC POWDER", "CROAKER’S MAW"]) {
    test(name + " applies one bypass health loss at each round end and cannot be used twice", () => {
        const item = find("inventory", name);
        const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [item] })));
        const history = S.transition(S.timeline(fight), "Poison Cloud", state => S.useSupply(state, "inventory", 0));
        const active = history.present;
        expect(active.enemy.health).toBe(fight.enemy.health);
        expect(active.supplies.inventory[0].uses).toBe(item.uses - 1);
        expect(S.undo(history).present).toEqual(fight);
        for (let rounds = 1; rounds <= 2; rounds++) {
            S.endStrike(active);
            S.advance(active);
            expect(active.enemy.health).toBe(fight.enemy.health - rounds);
            ready(active);
            expect(() => S.useSupply(active, "inventory", 0)).toThrow("once per fight");
        }
    });
}

test("Fire Aura from a talisman, augment, or carried item adds a bypass point on doubles", () => {
    const feather = S.applyAugment(find("talismans", "PALESTONE STRENGTH"), "talisman", find("augments", "PHOENIX FEATHER"));
    const embers = find("inventory", "PHOENIX EMBERS");
    for (const [talismans, inventory] of [
        [[find("talismans", "SWALLOWED SUN")], []], [[feather], []], [[], [embers]]
    ]) {
        for (const entry of [376, 492]) {
            const character = hero({ talismans, inventory });
            const fight = ready(start(2, entry, "RIME SPEAR", character, ["fire"]));
            const cast = S.transition(S.timeline(fight), "Fire Aura", state =>
                inventory.length ? S.useSupply(state, "inventory", 0) : S.useGearAbility(state, "fireAura"));
            expect(cast.present.hero.spirit).toBe(35);
            if (inventory.length) expect(cast.present.supplies.inventory[0].uses).toBe(embers.uses - 1);
            const result = strike(cast.present, "COLD TOUCH", high);
            expect(cast.present.enemy.health).toBe(result.after - Number(entry === 376));
            expect(S.undo(cast).present).toEqual(fight);
        }
    }
});

for (const item of C.inventory.filter(record => ["AMANITA CAPS", "BLIGHTFLY EGGS", "SCARLET GROWTH"].includes(record.name))) {
    test(item.name + " at Book " + item.book + " §" + item.entry + " coats only the selected move for the fight", () => {
        const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [item] })));
        const status = item.name === "AMANITA CAPS" ? "bleed" : "venom";
        expect(S.supplyTargets(fight, item).map(option => option.id)).toEqual(["COLD TOUCH", "SKEWER"]);
        const used = S.transition(S.timeline(fight), "Coat Cold Touch", state =>
            S.useSupply(state, "inventory", 0, high, { target: "COLD TOUCH" }));
        expect(S.undo(used).present).toEqual(fight);
        strike(used.present, "SKEWER", low);
        expect(used.present.enemy.counters[status]).toBe(0);
        ready(used.present);
        strike(used.present, "COLD TOUCH", low);
        expect(used.present.enemy.counters[status]).toBe(1);
        ready(used.present);
        strike(used.present, "COLD TOUCH", low);
        expect(used.present.enemy.counters[status]).toBe(2);
    });
}

test("A newer coating preserves a legacy combat’s existing bleed coating", () => {
    const inventory = [find("inventory", "AMANITA CAPS"), find("inventory", "BLIGHTFLY EGGS")];
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory })));
    S.useSupply(fight, "inventory", 0, high, { target: "COLD TOUCH" });
    fight.itemActionStatuses["COLD TOUCH"] = "bleed";
    strike(fight, "COLD TOUCH", low);
    ready(fight);
    const venom = fight.supplies.inventory.findIndex(item => item.name === "BLIGHTFLY EGGS");
    S.useSupply(fight, "inventory", venom, high, { target: "COLD TOUCH" });
    strike(fight, "COLD TOUCH", low);
    expect(fight.enemy.counters).toMatchObject({ bleed: 2, venom: 1 });
});

test("Singing Whetstone adds one to the selected weapon for the rest of the fight", () => {
    const item = find("inventory", "SINGING WHETSTONE");
    const character = hero({ inventory: [item], talents: ["Dual Wielding"] });
    const fight = S.start(character, encounter(2, 376), [weapon("BONE SPLINTER"), weapon("WOLFEN TOOTH")], [], "PUNCTURE");
    ready(fight);
    S.useSupply(fight, "inventory", 0, high, { target: "WOLFEN TOOTH" });
    expect(strike(fight, "BRITTLE EDGE", low).packets).toEqual([2]);
    ready(fight);
    expect(strike(fight, "PUNCTURE", low).packets).toEqual([3]);
});

for (const item of C.inventory.filter(record => record.name === "LAST BULLET")) {
    test("Last Bullet at §" + item.entry + " uses its charge on a misfire and bypasses armour on three", () => {
        for (const face of [2, 3]) {
            const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [item] })));
            const used = S.transition(S.timeline(fight), "One Shot", state => S.useSupply(state, "inventory", 0, dice([face])));
            expect(used.present.enemy.health).toBe(fight.enemy.health - (face === 3 ? 10 : 0));
            expect(used.present.supplies.inventory).toEqual([]);
            expect(S.undo(used).present).toEqual(fight);
            expect(S.redo(S.undo(used)).present.enemy.health).toBe(used.present.enemy.health);
        }
    });
}

test("Thunder Scales removes lightning from both sides, pays Spirit and bypasses armour on both packets", () => {
    const item = find("inventory", "THUNDER SCALES");
    const armourItem = find("armour", "CASTILIAN LION-GUARD");
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [item], armourItem, armour: armourItem.armour })));
    S.addCounters(fight, "hero", "lightning", 1);
    S.addCounters(fight, "enemy", "lightning", 2);
    const cast = S.transition(S.timeline(fight), "Chain Lightning", state => S.useSupply(state, "inventory", 0, high));
    expect(cast.present.hero.spirit).toBe(37);
    expect(cast.present.hero.health).toBe(fight.hero.health - 3);
    expect(cast.present.enemy.health).toBe(fight.enemy.health - 9);
    expect(cast.present.hero.counters.lightning).toBe(0);
    expect(cast.present.enemy.counters.lightning).toBe(0);
    expect(S.undo(cast).present).toEqual(fight);
});

test("Volatile Mix follows all three Fickle Fates bands and spends a charge after each outcome", () => {
    const item = find("inventory", "VOLATILE MIX");
    for (const [face, health, restore] of [[2, -1, 0], [3, 4, 0], [5, 4, 2]]) {
        const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [item], armour: 4 })));
        const used = S.transition(S.timeline(fight), "Fickle Fates", state =>
            S.useSupply(state, "inventory", 0, dice(face <= 2 ? [face] : [face, 6])));
        expect(used.present.hero.health).toBe(fight.hero.health + health);
        expect(used.present.hero.stamina).toBe(40 + restore);
        expect(used.present.hero.spirit).toBe(40 + restore);
        expect(used.present.supplies.inventory[0].uses).toBe(item.uses - 1);
        expect(S.undo(used).present).toEqual(fight);
    }
});

for (const item of C.inventory.filter(record => record.name === "STEEL MORION")) {
    test("Steel Morion at Book " + item.book + " §" + item.entry + " reduces a carried hit by three", () => {
        const fight = start(2, 376, "RIME SPEAR", hero({ inventory: [item] }));
        until(fight, "defend");
        expect(S.gearAbilities(fight).some(option => option.id === "glancingBlow")).toBe(false);
        S.defend(fight, "take");
        const reduced = useGear(fight, "glancingBlow");
        const plain = S.advance(fight);
        const guarded = S.advance(reduced);
        expect(guarded.after - plain.after).toBe(3);
        until(reduced, "defend");
        S.defend(reduced, "take");
        expect(S.gearAbilities(reduced).some(option => option.id === "glancingBlow")).toBe(false);
    });
}

test("Drowned Salts restores four stamina and gives both sides drenched counters once", () => {
    const item = find("inventory", "DROWNED SALTS");
    const fight = start(2, 376, "RIME SPEAR", hero({ inventory: [item] }));
    const result = useGear(fight, "stingingStupor");
    expect(result.hero.stamina).toBe(44);
    expect(result.hero.counters.drenched).toBe(2);
    expect(result.enemy.counters.drenched).toBe(2);
    expect(result.supplies.inventory[0]).toEqual(item);
    expect(() => S.useGearAbility(result, "stingingStupor")).toThrow("unavailable");
});

for (const item of C.inventory.filter(record => record.name === "JADE AND OPAL BEADS")) {
    test("Jade and Opal Beads at §" + item.entry + " spends a charge and three Spirit only with Wind", () => {
        for (const elements of [[], ["wind"]]) {
            const fight = ready(start(2, 376, "RIME SPEAR", hero({ inventory: [item] }), elements));
            rollDamage(fight, "COLD TOUCH", low);
            expect(S.damageAddons(fight).some(option => option.id === "supply:0")).toBe(Boolean(elements.length));
            if (!elements.length) continue;
            const cast = S.transition(S.timeline(fight), "Wind Bullets", state => S.useDamageAddon(state, "supply:0"));
            expect(cast.present.hero.spirit).toBe(37);
            expect(cast.present.supplies.inventory[0].uses).toBe(item.uses - 1);
            expect(S.advance(cast.present).packets).toEqual([6]);
            expect(S.undo(cast).present).toEqual(fight);
        }
    });
}

test("Souls Unbound adds three damage with Wind without consuming a carried item", () => {
    const talismans = [find("talismans", "SOULS UNBOUND")];
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ talismans }), ["wind"]));
    rollDamage(fight, "COLD TOUCH", low);
    S.useDamageAddon(fight, "windBullets");
    expect(fight.hero.spirit).toBe(37);
    expect(S.advance(fight).packets).toEqual([6]);
    ready(fight);
    rollDamage(fight, "COLD TOUCH", low);
    expect(S.damageAddons(fight).some(option => option.id === "windBullets")).toBe(false);
});

test("Brittle Papers must be cast before combat and deals two bypass damage when a Wind weapon move is used", () => {
    const codex = find("codices", "BRITTLE PAPERS");
    const fight = start(2, 376, "CHIMING STAFF", hero({ codices: [codex], will: 1 }), ["wind"]);
    const cast = S.transition(S.timeline(fight), "Boon of Wind", state => S.useSupply(state, "codices", 0));
    expect(cast.present.hero.spirit).toBe(38);
    expect(cast.present.supplies.codices[0].uses).toBe(codex.uses - 1);
    expect(S.undo(cast).present).toEqual(fight);
    ready(fight);
    expect(() => S.useSupply(fight, "codices", 0)).toThrow("before combat");
    const active = ready(cast.present);
    strike(active, "HARMONIOUS", low);
    expect(active.enemy.health).toBe(37);
    ready(active);
    S.strike(active, action(active, "SKY MANTRA"));
    expect(active.enemy.health).toBe(35);
    S.advance(active, low);
    expect(active.phase).toBe("roundEnd");
});

test("Xiuh’s Eye retaliates through armour only when the hero loses health and respects Fire immunity", () => {
    const talismans = [find("talismans", "XIUH’S EYE")];
    for (const [entry, elements, armour, expected] of [
        [376, ["fire"], 0, 1], [376, ["fire"], 10, 0], [492, ["fire"], 0, 0], [376, [], 0, 0]
    ]) {
        const fight = start(2, entry, "RIME SPEAR", hero({ talismans, armour }), elements);
        until(fight, "defend");
        const active = elements.length ? useGear(fight, "flameShield") : fight;
        if (elements.length) expect(active.hero.spirit).toBe(37);
        else expect(() => S.useGearAbility(active, "flameShield")).toThrow("unavailable");
        S.defend(active, "take");
        S.advance(active, high);
        expect(active.enemy.health).toBe(fight.enemy.health - expected);
    }
});

test("Bloodfire’s Conflagration applies its bypass ticks in exactly the following two rounds", () => {
    const character = hero({ talismans: [find("talismans", "BLOODFIRE")] });
    const fight = ready(start(2, 376, "RIME SPEAR", character, ["fire"]));
    const move = action(fight, "CONFLAGRATION");
    expect(move.dice).toBe("2d6");
    S.strike(fight, move);
    S.advance(fight, dice([2, 2]));
    expect(fight.lastRoll.total).toBe(9);
    S.advance(fight, high);
    const result = S.advance(fight);
    expect(result.packets).toEqual([12]);
    expect(fight.hero.spirit).toBe(35);
    while (fight.pending.length) S.advance(fight);
    S.advance(fight);
    expect(fight.enemy.health).toBe(result.after);
    for (const ticks of [1, 2, 2]) {
        ready(fight);
        expect(() => S.strike(fight, move)).toThrow("once per fight");
        S.endStrike(fight);
        S.advance(fight, high);
        expect(fight.enemy.health).toBe(result.after - 3 * ticks);
    }
});

for (const talisman of C.talismans.filter(record => record.name === "DARKWATER PENDANT")) {
    test("Darkwater Pendant at §" + talisman.entry + " adds two to an evade and pays its reward only on success", () => {
        for (const [agility, success] of [[1, false], [3, true]]) {
            const fight = start(2, 376, "RIME SPEAR", hero({ talismans: [talisman], agility }));
            until(fight, "defend");
            const used = useGear(fight, "shadowLeap");
            defend(used, "evade", dice(success ? [1, 1, 6] : [1, 1]));
            expect(used.hit).toBe(!success);
            expect(used.hero.spirit).toBe(36);
            expect(used.hero.stamina).toBe(success ? 43 : 40);
            expect(used.enemy.health).toBe(fight.enemy.health - (success ? 3 : 0));
            expect(used.usages.shadowLeap.count).toBe(1);
        }
    });
}

test("Beyond the Grave can replace a Broken die before damage and its Spirit survives recovery", () => {
    const fight = start(2, 376, "RIME SPEAR", hero({ spirit: 0, passives: ["Beyond the Grave"] }));
    S.advance(fight);
    S.advance(fight, dice([1, 2, 3, 4, 6]));
    expect(fight.brokenDamage).toBe(3);
    const replaced = S.transition(S.timeline(fight), "Beyond the Grave", state => S.replaceBrokenDie(state, "beyondTheGrave", 1));
    const state = replaced.present;
    expect(state.lastRoll.dice).toEqual([1, 6, 3, 4, 6]);
    expect(state.brokenDamage).toBe(1);
    expect([state.hero.health, state.hero.stamina, state.hero.spirit]).toEqual([42, 42, 2]);
    expect(S.brokenDiceOptions(state)).toEqual([]);
    expect(S.undo(replaced).present).toEqual(fight);
    S.advance(state);
    expect(state.hero.health).toBe(41);
    until(state, "defend");
    defend(state);
    until(state, "recover");
    S.advance(state);
    expect(state.hero.spirit).toBe(14);
});

test("Shadow Luck only replaces a one on the Broken roll and only while Dark is present", () => {
    for (const elements of [[], ["dark"]]) {
        const fight = start(2, 376, "RIME SPEAR", hero({ spirit: 0, passives: ["Shadow Luck"] }), elements);
        S.advance(fight);
        S.advance(fight, dice([1, 2, 1, 3, 4]));
        const options = S.brokenDiceOptions(fight);
        expect(options.length).toBe(elements.length);
        if (!elements.length) continue;
        expect(options[0].indices).toEqual([0, 2]);
        S.replaceBrokenDie(fight, "shadowLuck", 0);
        expect(() => S.replaceBrokenDie(fight, "shadowLuck", 1)).toThrow("valid Broken die");
        S.replaceBrokenDie(fight, "shadowLuck", 2);
        expect(fight.brokenDamage).toBe(2);
        expect(fight.hero.spirit).toBe(4);
        expect(S.brokenDiceOptions(fight)).toEqual([]);
    }
});

test("Errant Seeker opens with Hunter’s Mark and swaps one chosen element for three Spirit", () => {
    const talismans = [find("talismans", "ERRANT SEEKER")];
    const fight = start(2, 376, "RIME SPEAR", hero({ talismans }), ["earth", "wind"]);
    const before = fight.enemy.health;
    S.advance(fight, high);
    expect(fight.enemy.health).toBe(before - 3);
    expect(fight.pending[0]).toMatchObject({ name: "Hunter’s Mark", side: "enemy", remaining: 1 });
    S.chooseCounter(fight, "venom");
    expect(fight.enemy.counters.venom).toBe(1);
    const flux = S.transition(S.timeline(fight), "Elemental Flux", state => S.elementalFlux(state, "wind", "fire"));
    expect(flux.present.elements).toEqual(["earth", "fire"]);
    expect(flux.present.hero.spirit).toBe(43);
    expect(S.canElementalFlux(flux.present)).toBe(false);
    expect(S.undo(flux).present).toEqual(fight);
    until(flux.present, "defend");
    defend(flux.present);
    until(flux.present, "attack");
    S.endStrike(flux.present);
    until(flux.present, "defend");
    expect(flux.present.pending).toEqual([]);
    expect(flux.present.enemy.health).toBe(before - 3);
});

test("Splintered Web requires Earth, reduces damage by four and boosts the next round’s defence", () => {
    const character = hero({ talismans: [find("talismans", "BLIGHTED SPINNERET")] });
    for (const elements of [[], ["earth"]]) {
        const fight = start(2, 376, "RIME SPEAR", character, elements);
        until(fight, "defend");
        S.defend(fight, "take");
        if (!elements.length) {
            expect(() => S.useGearAbility(fight, "splinteredWeb")).toThrow("unavailable");
            continue;
        }
        const used = useGear(fight, "splinteredWeb");
        expect(used.enemy.health).toBe(fight.enemy.health - 3);
        const hit = S.advance(used);
        expect(hit.packets).toEqual([1]);
        until(used, "defend");
        defend(used, "parry", dice([1, 2]));
        expect(used.lastRoll.total).toBe(10);
        expect(used.hit).toBe(false);
        until(used, "attack");
        S.endStrike(used);
        until(used, "defend");
        defend(used, "evade", dice([1, 2]));
        expect(used.lastRoll.total).toBe(9);
    }
});

test("Bloodfeather Harness reduces frost and curse with Fire and gives armour and damage at ten HP", () => {
    const armourItem = find("armour", "BLOODFEATHER HARNESS");
    for (const [health, elements] of [[10, ["fire"]], [11, []]]) {
        const character = hero({ health, armourItem, armour: armourItem.armour });
        const fight = ready(start(2, 376, "RIME SPEAR", character, elements));
        for (const status of ["frost", "curse", "bleed"]) S.addCounters(fight, "hero", status, 2);
        expect(fight.hero.counters).toMatchObject({ frost: elements.length ? 1 : 2, curse: elements.length ? 1 : 2, bleed: 2 });
        expect(S.effectiveArmour(fight, "hero")).toBe(armourItem.armour + Number(health <= 10));
        expect(strike(fight, "COLD TOUCH", low).packets).toEqual([3 + Number(health <= 10)]);
    }
});

test("Chitterbone Charm gives Agile Sniper’s three damage to one ranged attack only", () => {
    const talismans = [find("talismans", "CHITTERBONE CHARM")];
    const character = hero({ talismans });
    const fight = start(4, 369, "TANGLEBOW", character);
    until(fight, "defend");
    defend(fight, "evade");
    until(fight, "attack");
    rollDamage(fight, "VINE SHOT", low);
    const base = S.damagePools(fight)[0].total;
    const history = S.transition(S.timeline(fight), "Agile Sniper", state => S.useDamageAddon(state, "agileSniper"));
    expect(S.advance(history.present).packets).toEqual([base + 3]);
    until(history.present, "defend");
    defend(history.present, "evade");
    until(history.present, "attack");
    rollDamage(history.present, "VINE SHOT", low);
    expect(S.damageAddons(history.present).some(option => option.id === "agileSniper")).toBe(false);
    expect(S.undo(history).present).toEqual(fight);
});

test("Gibbous Heart’s Blood Mark increases each side’s actual bleed threshold damage to seven", () => {
    const talisman = S.applyAugment(find("talismans", "PALESTONE STRENGTH"), "talisman", find("augments", "GIBBOUS HEART"));
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ talismans: [talisman] })));
    for (const side of ["hero", "enemy"]) {
        S.addCounters(fight, side, "bleed", 6);
        const result = S.advance(fight);
        expect(result).toMatchObject({ side, packets: [7], bypass: true });
        expect(S.targetOf(fight, side).counters.bleed).toBe(0);
    }
});

test("Vampiric Hide refunds an evade only when the roll shows a double", () => {
    const armourItem = S.applyAugment(find("armour", "BEAST FUR"), "armour", find("augments", "VAMPIRIC HIDE"));
    const fight = start(2, 376, "RIME SPEAR", hero({ armourItem }));
    until(fight, "defend");
    const evades = fight.freeEvades;
    defend(fight, "evade", dice([2, 2]));
    expect(fight.freeEvades).toBe(evades);
    until(fight, "defend");
    defend(fight, "evade", dice([3, 4]));
    expect(fight.freeEvades).toBe(evades - 1);
});

test("Umbral Spine’s Rime Guard reduces one hit and only retaliates with Dark", () => {
    const armourItem = S.applyAugment(find("armour", "BEAST FUR"), "armour", find("augments", "UMBRAL SPINE"));
    for (const elements of [[], ["dark"]]) {
        const fight = start(2, 376, "RIME SPEAR", hero({ armourItem }), elements);
        until(fight, "defend");
        S.defend(fight, "take");
        const used = useGear(fight, "rimeGuard");
        expect(used.enemy.counters.frost).toBe(1);
        expect(used.enemy.health).toBe(fight.enemy.health - (elements.length ? 3 : 0));
        expect(S.advance(used).packets).toEqual([2]);
        expect(used.usages.rimeGuard.count).toBe(1);
    }
});

test("Poison Cloud stays on the selected opponent when the hero changes targets", () => {
    const inventory = [find("inventory", "TOXIC POWDER")];
    const fight = start(2, 204, "RIME SPEAR", hero({ inventory }));
    until(fight, "defend", low);
    const before = fight.enemy.targets.map(target => target.health);
    S.selectTarget(fight, 0);
    S.useSupply(fight, "inventory", 0);
    S.selectTarget(fight, 1);
    S.defend(fight, "take");
    until(fight, "recover", low);
    expect(fight.enemy.targets.map(target => target.health)).toEqual([before[0] - 1, before[1]]);
});

test("The First Spark rerolls one or all dice on two checks and cannot reroll a third", () => {
    const talismans = [find("talismans", "THE FIRST SPARK")];
    const fight = start(2, 376, "RIME SPEAR", hero({ talismans }));
    until(fight, "defend");
    S.defend(fight, "parry");
    S.advance(fight, low);
    const first = S.transition(S.timeline(fight), "Elder’s Foresight", state => S.rerollDice(state, [0], high, "eldersForesight"));
    expect(first.present.lastRoll.dice).toEqual([6, 1]);
    until(first.present, "attack");
    S.strike(first.present, action(first.present, "COLD TOUCH"));
    S.advance(first.present, low);
    const second = S.transition(first, "Elder’s Foresight", state => S.rerollDice(state, [0, 1], high, "eldersForesight"));
    expect(second.present.lastRoll.dice).toEqual([6, 6]);
    expect(second.present.phase).toBe("heroDamage");
    expect(S.undo(second).present.usages.eldersForesight.count).toBe(1);
    until(second.present, "defend");
    S.defend(second.present, "evade");
    S.advance(second.present, high);
    expect(S.reviewRerollOptions(second.present).some(offer => offer.id === "eldersForesight")).toBe(false);
});

test("Cursed Eye starts the hero with two frost from carried gear or a legacy passive record", () => {
    const tear = find("inventory", "SORCERER’S TEAR");
    expect(S.isCursedItem(tear)).toBe(true);
    expect(S.isCursedItem(find("inventory", "SINGING WHETSTONE"))).toBe(false);
    for (const character of [
        hero({ inventory: [tear] }),
        hero({ stash: [tear] }),
        hero({ passives: ["Cursed Eye"] }),
        hero({ inventory: [tear], passives: ["Cursed Eye"] })
    ]) expect(start(2, 376, "RIME SPEAR", character).hero.counters.frost).toBe(2);
});

test("Explorer’s Journal grants Pictography while carried and leaves learned talents intact", () => {
    const journal = find("inventory", "EXPLORER’S JOURNAL");
    const character = hero({ inventory: [journal], talents: ["Insight"] });
    expect(S.effectiveTalents(character)).toEqual(["Insight", "Pictography"]);
    expect(start(2, 376, "RIME SPEAR", character).talents).toEqual(["Insight", "Pictography"]);
    expect(character.talents).toEqual(["Insight"]);
    const stashed = { ...character, inventory: [], stash: [journal] };
    expect(S.effectiveTalents(stashed)).toEqual(["Insight"]);
    expect(start(2, 376, "RIME SPEAR", stashed).talents).toEqual(["Insight"]);
});

test("Inking Set spends one use to create one zero-barter codex copy and leaves the original intact", () => {
    const ink = find("inventory", "INKING SET");
    const original = find("codices", "ROTTED BARK");
    const character = hero({ inventory: [{ ...ink, uses: 1 }], codices: [S.copy(original)] });
    S.transcribeCodex(character, 0, 0);
    expect(character.inventory).toEqual([]);
    expect(character.codices).toEqual([original, { ...original, uses: 1, barter: 0 }]);
    const fight = start(2, 376, "RIME SPEAR", character);
    S.useSupply(fight, "codices", 1);
    expect(fight.supplies.codices).toEqual([original]);
    expect(fight.hero.spirit).toBe(37);
    expect(S.effectiveArmour(fight, "hero")).toBe(2);
    const full = hero({ inventory: [S.copy(ink)], codices: Array(6).fill(original) });
    expect(() => S.transcribeCodex(full, 0, 0)).toThrow("full");
    expect(full.inventory[0].uses).toBe(ink.uses);
});

test("Amber Vessel becomes a carried augment, stays there after an invalid bind, and is consumed by a valid bind", () => {
    const vessel = find("inventory", "AMBER VESSEL");
    const augment = find("augments", "BITTER LEGACY");
    const character = hero({ inventory: [S.copy(vessel)], weapons: [weapon("RIME SPEAR")],
        talismans: [find("talismans", "PALESTONE STRENGTH")] });
    S.preserveAugment(character, 0, augment);
    expect(character.inventory[0]).toMatchObject({ name: augment.name, preservedAugment: true, uses: 1 });
    expect(() => S.bindAugment(character, "talisman", 0, augment, C.talismans, 0)).toThrow("requirements");
    expect(character.inventory[0].name).toBe(augment.name);
    S.bindAugment(character, "weapon", 0, augment, C.talismans, 0);
    expect(character.inventory).toEqual([]);
    expect(character.weapons[0].augments).toContain(augment.name);
    character.spirit = 0;
    const fight = start(2, 376, character.weapons[0], character);
    S.advance(fight);
    S.advance(fight, dice([3, 4, 5, 6, 6]));
    S.advance(fight);
    expect(fight.enemy.health).toBe(36);
    expect(fight.enemy.counters.drenched).toBe(2);
});

test("Artificer Arm applies the Book 3 acquisition rule for armour, equipment, and one-counter bleed", () => {
    const character = hero({ passives: ["Artificer Arm"], talents: ["Dual Wielding"] });
    expect(() => start(2, 376, "BONE SPLINTER", character, [], weapon("SCALED SHIELD"))).toThrow("prevents shields");
    expect(() => start(2, 376, "BONE SPLINTER", character, [], weapon("WOLFEN TOOTH"))).toThrow("dual wielding");
    const fight = start(2, 376, "RIME SPEAR", character);
    expect(S.effectiveArmour(fight, "hero")).toBe(1);
    S.addCounters(fight, "hero", "bleed", 1);
    expect(fight.hero.counters.bleed).toBe(0);
    S.addCounters(fight, "hero", "bleed", 2);
    expect(fight.hero.counters.bleed).toBe(2);
});

test("Blood Stoked spends the chosen bleed counters for damage this round only", () => {
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ passives: ["Blood Stoked"] })));
    S.addCounters(fight, "hero", "bleed", 3);
    const spent = useGear(fight, "bloodStoked", "bleed:2");
    expect(spent.hero.counters.bleed).toBe(1);
    expect(strike(spent, "COLD TOUCH", low).packets).toEqual([5]);
    ready(spent);
    expect(strike(spent, "COLD TOUCH", low).packets).toEqual([3]);
    expect(S.gearAbilities(spent).some(option => option.id === "bloodStoked")).toBe(false);
});

test("Lashed by Fire costs two health and lets the hero choose six stamina or Spirit once", () => {
    const fight = start(2, 376, "RIME SPEAR", hero({ passives: ["Lashed by Fire"], armour: 4 }));
    for (const stat of ["stamina", "spirit"]) {
        const used = useGear(fight, "lashedByFire");
        expect(used.hero.health).toBe(fight.hero.health - 2);
        S.chooseResource(used, stat);
        expect(used.hero[stat]).toBe(46);
        expect(S.gearAbilities(used).some(option => option.id === "lashedByFire")).toBe(false);
    }
});

test("Memory of Light heals 2d3+2, then removes two selected hero counters", () => {
    const fight = start(2, 376, "RIME SPEAR", hero({ passives: ["Memory of Light"] }));
    S.addCounters(fight, "hero", "bleed", 2);
    S.addCounters(fight, "hero", "curse", 1);
    S.addCounters(fight, "enemy", "curse", 1);
    const used = useGear(fight, "memoryOfLight", undefined, dice([1, 6]));
    expect(used.hero.health).toBe(fight.hero.health + 6);
    S.chooseCounter(used, "bleed");
    S.chooseCounter(used, "curse");
    expect(used.hero.counters).toMatchObject({ bleed: 1, curse: 0 });
    expect(used.enemy.counters.curse).toBe(1);
    expect(S.gearAbilities(used).some(option => option.id === "memoryOfLight")).toBe(false);
});

test("Starlit Champion counts the invoked elements and lets the hero choose the opening resource", () => {
    const fight = start(2, 376, "RIME SPEAR", hero({ passives: ["Starlit Champion"] }));
    S.invoke(fight, find("invocations", "INVOCATION OF THE KRAKEN"));
    const before = fight.hero.health;
    const opened = S.transition(S.timeline(fight), "Start round", state => S.advance(state));
    expect(opened.present.hero.health).toBe(before + 2);
    const chose = S.transition(opened, "Restore Spirit", state => S.chooseResource(state, "spirit"));
    expect(chose.present.hero.spirit).toBe(42);
    expect(S.undo(chose).present.pending[0].name).toBe("Starlit Champion");
});

test("Zealous Fire restores stamina equal to this round’s actual post-armour health loss", () => {
    const fight = start(2, 376, "RIME SPEAR", hero({ passives: ["Zealous Fire"], armour: 2 }));
    expect(S.gearAbilities(fight).some(option => option.id === "zealousFire")).toBe(false);
    until(fight, "defend");
    S.defend(fight, "take");
    const hit = S.advance(fight);
    const used = useGear(fight, "zealousFire");
    expect(used.hero.spirit).toBe(38);
    expect(used.hero.stamina).toBe(40 + hit.before - hit.after);
    expect(S.gearAbilities(used).some(option => option.id === "zealousFire")).toBe(false);
});

test("Adept and Sacred Wisdom lower real codex costs to a minimum of one; Sacred Wisdom grants Will once", () => {
    const codex = find("codices", "ROTTED BARK");
    for (const passives of [[], ["Glyph of the Adept"], ["M Glyph: Wisdom"], ["Glyph: Adept", "Master Glyph of Sacred Wisdom"]]) {
        const character = hero({ will: 5, codices: [codex] });
        for (const passive of passives) S.recordPassive(character, passive);
        if (passives.some(name => name.includes("Wisdom"))) expect(character.will).toBe(6);
        const fight = start(2, 376, "RIME SPEAR", character);
        S.useSupply(fight, "codices", 0);
        expect(fight.hero.spirit).toBe(37 + passives.length);
    }
    const character = hero({ passives: ["M Glyph: Wisdom"], will: 5 });
    S.removePassive(character, "Master Glyph of Sacred Wisdom");
    S.recordPassive(character, "Master Glyph of Sacred Wisdom");
    expect(character.will).toBe(5);
});

test("Diviner grants Insight and rerolls selected Will challenge dice once with Undo and Redo", () => {
    const character = hero({ will: 3 });
    S.recordPassive(character, "Glyph of the Diviner");
    expect(character.talents).toEqual(["Insight"]);
    const roll = S.startChallenge(character, "will", 10, 1, dice([2, 4]));
    const changed = S.transition(S.timeline(roll), "Diviner", state => S.helpChallenge(state, character, "diviner", [0], dice([6])));
    expect(changed.present.result).toEqual({ dice: [6, 4], total: 14, modifier: 4, modified: [0] });
    expect(S.challengeOptions(character, changed.present)).toEqual([]);
    expect(S.redo(S.undo(changed)).present).toEqual(changed.present);
    const sameFace = S.transition(S.timeline(roll), "Diviner", state => S.helpChallenge(state, character, "diviner", [1], dice([4])));
    expect(sameFace.present.result).toMatchObject({ dice: [2, 4], modified: [1], modifier: 4 });
    expect(S.undo(sameFace).present.result.modified).toBeUndefined();
    expect(S.challengeOptions(character, S.startChallenge(character, "agility", 10, 0, low))).toEqual([]);
});

test("Worker and Predator grant permanent stamina separately and Stalker and Predator share the first free move", () => {
    const character = hero();
    S.recordPassive(character, "Glyph of the Worker");
    S.recordPassive(character, "Master Glyph of the Predator");
    S.recordPassive(character, "Glyph: Stalker");
    S.removePassive(character, "Glyph of the Worker");
    S.recordPassive(character, "Glyph: Worker");
    expect([character.stamina, character.maxStamina, character.talents]).toEqual([42, 12, ["Forager"]]);
    const fight = ready(start(2, 376, "RIME SPEAR", character));
    strike(fight, "COLD TOUCH", low);
    expect(fight.hero.stamina).toBe(42);
    ready(fight);
    strike(fight, "COLD TOUCH", low);
    expect(fight.hero.stamina).toBe(40);
});

test("Tides adds Water and discounts a Water spell while Reflection grants a chosen talent", () => {
    for (const name of ["Glyph: Tides", "Master Glyph of Reflection"]) {
        const character = hero({ inventory: [find("inventory", "MOON-TOUCHED RELIC")] });
        if (name.includes("Reflection")) {
            expect(S.passiveTalentChoices(character, name)).toEqual(["Forager", "Insight", "Pictography"]);
            expect(() => S.recordPassive(character, name)).toThrow("Choose a talent");
        }
        S.recordPassive(character, name, "Pictography");
        expect(character.talents).toEqual(name.includes("Reflection") ? ["Pictography"] : []);
        const fight = start(2, 376, "RIME SPEAR", character);
        S.invoke(fight, find("invocations", "INVOCATION OF WIND"));
        expect(fight.elements).toEqual(["wind", "water"]);
        ready(fight);
        S.useSupply(fight, "inventory", 0);
        expect(fight.hero.spirit).toBe(name.includes("Reflection") ? 37 : 38);
    }
});

test("Spirit Talk allows two pre-combat invocations only in the confirmed Book 3 jungle-city scene", () => {
    const character = hero({ passives: ["Spirit Talk", "Shattered Soul"] });
    const wind = find("invocations", "INVOCATION OF WIND");
    const flame = find("invocations", "INVOCATION OF FIRE");
    for (const [book, entry, scene, second] of [[2, 376, true, false], [3, 498, false, false], [3, 498, true, true]]) {
        const fight = S.start(character, encounter(book, entry), [weapon("RIME SPEAR"), null], [], null, C.talismans, { spiritTalk: scene });
        S.invoke(fight, wind, dice([6]));
        expect(S.canInvoke(fight)).toBe(second);
        if (!second) continue;
        const two = S.transition(S.timeline(fight), "Second invocation", state => S.invoke(state, flame, dice([1])));
        expect(two.present.elements).toEqual(["wind", "fire"]);
        expect(two.present.hero.health).toBe(fight.hero.health - 1);
        expect(S.canInvoke(two.present)).toBe(false);
        expect(S.undo(two).present.elements).toEqual(["wind"]);
    }
});

test("Moon Limb raises current and maximum Spirit once and applies opening frost to both sides", () => {
    const character = hero();
    S.recordPassive(character, "Moon Limb");
    expect([character.spirit, character.maxSpirit]).toEqual([41, 11]);
    const fight = start(2, 376, "RIME SPEAR", character);
    expect([fight.hero.counters.frost, fight.enemy.counters.frost]).toEqual([1, 1]);
    S.recordPassive(character, "moon limb");
    expect(character.spirit).toBe(41);
});

test("Scar of Sacrifice records the permanent health gain and trades selected counters for bypass damage", () => {
    const character = hero({ armour: 5 });
    S.recordPassive(character, "Scar of Sacrifice");
    expect([character.health, character.maxHealth]).toEqual([42, 22]);
    const fight = start(2, 376, "RIME SPEAR", character);
    S.addCounters(fight, "hero", "bleed", 2);
    S.addCounters(fight, "hero", "curse", 2);
    const active = useGear(fight, "scarOfSacrifice", "bleed:2");
    S.chooseAdditionalCounter(active, "curse");
    S.chooseAdditionalCounter(active);
    expect(active.hero.health).toBe(39);
    expect(active.hero.counters).toMatchObject({ bleed: 0, curse: 1 });
    expect(S.gearAbilities(active).some(ability => ability.id === "scarOfSacrifice")).toBe(false);
});

test("Brotula Roe spends a single Insight use without learning a permanent talent", () => {
    const roe = find("inventory", "BROTULA ROE");
    const h = hero({ inventory: [S.copy(roe)] });
    S.useBrotulaRoe(h, 0);
    expect(h.inventory[0].uses).toBe(roe.uses - 1);
    expect(S.effectiveTalents(h)).toEqual([]);
    S.useBrotulaRoe(h, 0);
    expect(h.inventory).toEqual([]);
    expect(() => S.useBrotulaRoe(h, 0)).toThrow("carried");
});

test("Fool’s Glamour pays the full printed cost and removes the traded gems", () => {
    const gems = find("inventory", "EVERBRIGHT GEMS");
    for (const cost of [1, 12, 25]) {
        const h = hero({ inventory: [gems] });
        expect(() => S.redeemFoolsGlamour(h, 0, -1)).toThrow("printed barter value");
        expect(S.redeemFoolsGlamour(h, 0, cost)).toBe(cost);
        expect(h.inventory).toEqual([]);
    }
});

test("Echo of Holding saves one named item or codex once per adventure and leaves Cursed Eye untouched", () => {
    const tear = find("inventory", "SORCERER’S TEAR");
    const codex = find("codices", "ROTTED BARK");
    const h = hero({ inventory: [tear], codices: [codex], passives: ["Echo of Holding"] });
    expect(() => S.narrativeLoss(h, "inventory", 0, true)).toThrow("cannot be removed");
    expect(S.canEchoHolding(h)).toBe(true);
    const saved = S.transition(S.timeline(h), "Echo of Holding", state => S.narrativeLoss(state, "codices", 0, true));
    expect(saved.present.codices).toEqual([codex]);
    expect(S.canEchoHolding(saved.present)).toBe(false);
    expect(S.canEchoHolding(S.undo(saved).present)).toBe(true);
    expect(() => S.narrativeLoss(saved.present, "codices", 0, true)).toThrow("already been used");
    S.narrativeLoss(saved.present, "codices", 0);
    expect(saved.present.codices).toEqual([]);
});

test("Awakened Vigour offers either resource when recovering from both prone and Broken", () => {
    const h = hero({ spirit: 0, stamina: 0, passives: ["Awakened Vigour"] });
    const fight = start(2, 376, "RIME SPEAR", h);
    until(fight, "defend");
    S.defend(fight, "take");
    until(fight, "recover");
    S.advance(fight);
    expect(fight.pending[0].options.map(option => option.id)).toEqual(["stamina", "spirit"]);
    const chosen = S.transition(S.timeline(fight), "Recover Spirit", state => S.chooseStrikeEffect(state, "spirit"));
    expect([chosen.present.hero.stamina, chosen.present.hero.spirit]).toEqual([12, 13]);
    expect(chosen.present.usages.awakenedVigour.count).toBe(1);
    expect(S.undo(chosen).present).toEqual(fight);
});

test("Tidebrand is offered on a hit against a sodden opponent and applies its random damage and venom", () => {
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ passives: ["Tidebrand"] })));
    S.addCounters(fight, "enemy", "drenched", 6);
    S.advance(fight);
    rollDamage(fight, "COLD TOUCH", low);
    const active = S.transition(S.timeline(fight), "Tidebrand", state => S.useDamageAddon(state, "tidebrand", high));
    expect(active.present.hero.spirit).toBe(38);
    expect(S.advance(active.present).packets).toEqual([6]);
    expect(active.present.enemy.counters.venom).toBe(1);
    expect(S.undo(active).present).toEqual(fight);
});

test("Mountain Skin charges the local four for Tanned Rockhide and five for Titan’s Heart", () => {
    const rockhide = find("codices", "TANNED ROCKHIDE");
    const titan = find("talismans", "TITAN’S HEART");
    for (const elements of [[], ["earth"]]) {
        const bookTwo = start(2, 376, "RIME SPEAR", hero({ codices: [rockhide] }), elements);
        const bookOne = start(2, 376, "RIME SPEAR", hero({ talismans: [titan] }), elements);
        expect(S.findAbility(C.abilities, "Mountain Skin", rockhide).cost).toBe("4 spirit, ms");
        expect(S.findAbility(C.abilities, "Mountain Skin", titan).cost).toBe("5 spirit, ms");
        const cast = S.transition(S.timeline(bookTwo), "Mountain Skin from codex", state => S.useSupply(state, "codices", 0));
        const equipped = useGear(bookOne, "mountainSkin");
        expect(cast.present.hero.spirit).toBe(36);
        expect(equipped.hero.spirit).toBe(35);
        expect(S.effectiveArmour(cast.present, "hero")).toBe(elements.length ? 8 : 4);
        expect(S.effectiveArmour(equipped, "hero")).toBe(elements.length ? 8 : 4);
        expect(S.undo(cast).present).toEqual(bookTwo);
    }
});

test("All Book 2 Stone Skin codices grant the correct armour for the current round", () => {
    for (const codex of C.codices.filter(item => item.book === 2 && item.details.includes("STONE SKIN"))) {
        for (const elements of [[], ["earth"]]) {
            const fight = start(2, 376, "RIME SPEAR", hero({ armour: 1, codices: [codex] }), elements);
            S.useSupply(fight, "codices", 0);
            expect(S.effectiveArmour(fight, "hero")).toBe(elements.length ? 5 : 3);
            expect(fight.hero.spirit).toBe(37);
            ready(fight);
            S.endStrike(fight);
            until(fight, "roundStart");
            expect(S.effectiveArmour(fight, "hero")).toBe(1);
        }
    }
});

test("Gnawing Hands auto-parries, applies one bleed and shares its use limit with a transcription", () => {
    const original = find("codices", "OBSIDIAN VERSE");
    const h = hero({ codices: [original], inventory: [S.copy(find("inventory", "INKING SET"))] });
    S.transcribeCodex(h, 0, 0);
    const fight = start(2, 376, "RIME SPEAR", h, ["earth"]);
    until(fight, "defend");
    S.useSupply(fight, "codices", 1);
    expect(fight.enemy.counters.bleed).toBe(1);
    expect([fight.phase, fight.response, fight.hit]).toEqual(["afterDefence", "parry", false]);
    expect(fight.hero.spirit).toBe(37);
    until(fight, "attack");
    S.endStrike(fight);
    until(fight, "defend");
    expect(() => S.useSupply(fight, "codices", 0)).toThrow("once per fight");
});

test("Stone Breaker lowers armour in exactly the two rounds after a successful Will attack", () => {
    const codex = find("codices", "DEEP STRATUM");
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ codices: [codex] }), ["earth"]));
    S.useSupply(fight, "codices", 0);
    expect(fight.hero.spirit).toBe(37);
    until(fight, "roundEnd");
    expect([fight.enemy.health, S.effectiveArmour(fight, "enemy")]).toEqual([38, 2]);
    for (const armour of [0, 0, 2]) {
        ready(fight);
        expect(S.effectiveArmour(fight, "enemy")).toBe(armour);
        S.endStrike(fight);
    }
});

test("Tidal Harvest and Viper’s Sting use their printed elements, costs, counters, and armour handling", () => {
    for (const [name, elements, rolled, bypass, counters] of [
        ["SUNKEN PRAYER", ["water"], 5, true, 0],
        ["BOILED SNAKESKIN", ["earth"], 2, false, 2]
    ]) {
        const item = find("codices", name);
        const h = hero({ codices: [item] });
        const blocked = ready(start(2, 376, "RIME SPEAR", h));
        expect(() => S.useSupply(blocked, "codices", 0)).toThrow("required elements");
        const fight = ready(start(2, 376, "RIME SPEAR", h, elements));
        S.addCounters(fight, "enemy", "drenched", 3);
        S.useSupply(fight, "codices", 0);
        expect(fight.hero.spirit).toBe(37);
        until(fight, "heroDamage");
        S.advance(fight, low);
        const result = S.advance(fight);
        expect(result).toMatchObject({ packets: [rolled], bypass });
        expect(fight.enemy.counters.venom).toBe(counters);
    }
});

test("Poison Shot auto-hits with Earth, bypasses armour, and applies two venom", () => {
    const h = hero({ codices: [find("codices", "FROG-SPIT LEATHER")] });
    const fight = ready(start(2, 376, "RIME SPEAR", h, ["earth"]));
    S.useSupply(fight, "codices", 0);
    expect(fight.phase).toBe("heroDamage");
    expect(fight.hero.spirit).toBe(38);
    S.advance(fight, high);
    expect(S.advance(fight)).toMatchObject({ packets: [6], bypass: true });
    expect(fight.enemy.counters.venom).toBe(2);
});

test("Grounding clears only hero lightning and Spirited Missiles restores one d3 ammo with Wind", () => {
    const grounding = find("codices", "BLACKENED COPAL");
    const grounded = start(2, 376, "RIME SPEAR", hero({ codices: [grounding] }), ["earth"]);
    S.addCounters(grounded, "hero", "lightning", 6);
    S.addCounters(grounded, "enemy", "lightning", 2);
    S.useSupply(grounded, "codices", 0);
    expect(grounded.hero.counters.lightning).toBe(0);
    expect(grounded.enemy.counters.lightning).toBe(2);
    expect(grounded.pending).toEqual([]);
    expect(grounded.hero.spirit).toBe(37);

    const missiles = find("codices", "BRANDED PINE");
    const fight = start(2, 376, "TANGLEBOW", hero({ codices: [missiles] }), ["wind"]);
    const before = fight.ammo;
    S.useSupply(fight, "codices", 0, high);
    expect(fight.ammo).toBe(before + 3);
    expect(fight.hero.spirit).toBe(37);
    expect(fight.usages["BRANDED PINE"].count).toBe(1);
    const withoutBow = start(2, 376, "RIME SPEAR", hero({ codices: [missiles] }), ["wind"]);
    expect(() => S.useSupply(withoutBow, "codices", 0)).toThrow("ranged weapon");
});

test("Woven Blood’s Ripple Guard needs Water and cannot reduce incoming damage below one", () => {
    const fight = start(1, 412, "WOVEN BLOOD", hero(), ["water"]);
    until(fight, "defend");
    S.defend(fight, "take");
    const guarded = useGear(fight, "rippleGuard");
    expect(guarded.hero.spirit).toBe(36);
    expect(S.advance(guarded).packets).toEqual([1]);
});

test("Uplift auto-hits through armour and restores four stamina for one Spirit", () => {
    const fight = ready(start(2, 376, "HALE SONNET", hero(), ["wind"]));
    S.strike(fight, action(fight, "UPLIFT"));
    expect(fight.phase).toBe("heroDamage");
    S.advance(fight, high);
    expect(S.advance(fight)).toMatchObject({ packets: [3], bypass: true });
    S.advance(fight);
    expect([fight.hero.spirit, fight.hero.stamina]).toEqual([39, 44]);
});

test("Night Shards keeps 4d3 and adds damage for a legal five or six replacement when cursed", () => {
    for (const cursed of [false, true]) {
        const h = hero({ passives: ["Beyond the Grave"] });
        const fight = start(2, 376, "STAFF OF LAMENT", h, ["dark"]);
        if (cursed) {
            S.addCounters(fight, "enemy", "curse", 6);
            S.advance(fight);
        }
        ready(fight);
        const move = action(fight, "NIGHT SHARDS");
        expect(move.dice).toBe("4d3");
        rollDamage(fight, "NIGHT SHARDS", low);
        S.modifyDamageDice(fight, "beyondTheGrave", 0, [0]);
        expect(S.advance(fight).packets).toEqual([cursed ? 11 : 9]);
    }
});

test("Printed Spirit Talk, glyph abbreviations, and rules continued at a page break are indexed", () => {
    expect(S.findAbility(C.abilities, "Spirit Talk", { book: 3, entry: 120 })).toMatchObject({ page: 42, cost: "-" });
    expect(S.findAbility(C.abilities, "Glyph: Diviner", { book: 2, entry: 500 })).toMatchObject({ name: "Glyph of the Diviner" });
    expect(S.findAbility(C.abilities, "M Glyph: Wisdom", { book: 4, entry: 395 })).toMatchObject({ name: "Master Glyph of Sacred Wisdom" });
    expect(S.findAbility(C.abilities, "Tidal Harvest", { book: 2, page: 187 }).text).toContain("for each drenched counter");
    expect(S.findAbility(C.abilities, "Reposition", { book: 3, page: 197 }).text).toContain("Requires wind to be present.");
});

for (const [weaponName, moveName, faces, rolled] of [
    ["TITAN’S WARHEAD", "BLUNT HEAD", [5, 6], 8],
    ["BONE SPLINTER", "BRITTLE EDGE", [5, 6], 4]
]) {
    test(moveName + " converts rolled fives and sixes to its printed replacement face", () => {
        const fight = ready(start(2, 376, weaponName));
        expect(strike(fight, moveName, dice(faces)).packets).toEqual([rolled]);
    });
}

test("Blind Rage applies bleed and venom and costs one health after a successful hit", () => {
    const fight = ready(start(2, 376, "PALE NEEDLE"));
    expect(strike(fight, "BLIND RAGE", low).packets).toEqual([4]);
    expect(fight.enemy.counters).toMatchObject({ bleed: 1, venom: 1 });
    expect([fight.hero.stamina, fight.hero.health]).toEqual([37, 39]);
});

for (const [name, move, attackTotal] of [
    ["TITAN’S WARHEAD", "BLUDGEON", 10],
    ["BONE GRAVE", "OVERSWING", 10],
    ["LAMENTO", "OVERSWING", 10],
    ["HALE SONNET", "HEAVEN’S FALL", 9]
]) {
    test(name + " applies the printed attack penalty and damage formula for " + move, () => {
        const fight = ready(start(2, 376, name));
        const printed = action(fight, move);
        S.strike(fight, printed);
        S.advance(fight, dice([2, 3]));
        expect(fight.lastRoll.total).toBe(attackTotal);
        S.advance(fight, low);
        const damage = S.advance(fight);
        const base = S.roll(printed.dice, low).total;
        expect(damage.packets).toEqual([base + (move === "HEAVEN’S FALL" ? 0 : 6)]);
    });
}

test("Brine requires Water and applies two drenched counters after damage", () => {
    const dry = ready(start(2, 376, "CORAL’S MERCY"));
    expect(() => S.strike(dry, action(dry, "BRINE"))).toThrow("required elements");
    const fight = ready(start(2, 376, "CORAL’S MERCY", hero(), ["water"]));
    expect(strike(fight, "BRINE", low).packets).toEqual([3]);
    expect(fight.enemy.counters.drenched).toBe(2);
});

test("Nimble Blade grants one evade and Pensive Strike refunds stamina on their rolled sixes", () => {
    const fight = ready(start(2, 376, "MIDNIGHT EDGE"));
    const before = fight.freeEvades;
    strike(fight, "NIMBLE BLADE", high);
    expect(fight.freeEvades).toBe(before + 1);
    ready(fight);
    const stamina = fight.hero.stamina;
    strike(fight, "PENSIVE STRIKE", high);
    expect(fight.hero.stamina).toBe(stamina);
    ready(fight);
    strike(fight, "PENSIVE STRIKE", low);
    expect(fight.hero.stamina).toBe(stamina - 1);
});

test("Piercing ignores one point of armour and Puncture applies an extra bleed on six", () => {
    const piercing = ready(start(2, 376, "BONE SPEAR"));
    expect(strike(piercing, "PIERCING", high)).toMatchObject({ packets: [6], armour: 1, before: 38, after: 33 });
    const puncture = ready(start(2, 376, "CUETZPAL SPINE"));
    strike(puncture, "PUNCTURE", high);
    expect(puncture.enemy.counters.bleed).toBe(2);
});

test("Storm Claw uses the previous round’s successful Wind Rush and loses the bonus after that round", () => {
    for (const name of ["TATTERED SKIN", "SWIFT WILDS"]) {
        const claw = find("codices", name);
        const rush = find("codices", "RAGGED STRIPS");
        const fight = start(2, 376, "RIME SPEAR", hero({ codices: [claw, rush] }), ["wind"]);
        until(fight, "defend");
        S.useSupply(fight, "codices", 1);
        defend(fight, "evade", high);
        expect(fight.enemy.health).toBe(32);
        expect(fight.hero.spirit).toBe(38);
        ready(fight);
        S.useSupply(fight, "codices", 0);
        expect(fight.phase).toBe("heroDamage");
        S.advance(fight, low);
        expect(S.advance(fight).packets).toEqual([8]);
        ready(fight);
        const index = fight.supplies.codices.findIndex(card => card.name === name);
        if (index < 0) continue;
        S.useSupply(fight, "codices", index);
        S.advance(fight, low);
        expect(S.advance(fight).packets).toEqual([2]);
    }
});

test("Mountain Fleece prevents the printed frost counters before they can cause Frozen", () => {
    const armourItem = find("armour", "MOUNTAIN FLEECE");
    const h = hero({ armourItem, armour: armourItem.armour });
    const fight = start(4, 127, "RIME SPEAR", h);
    until(fight, "defend");
    while (!S.currentAttack(fight).name.startsWith("Cold Front")) {
        defend(fight, "evade");
        until(fight, "defend");
    }
    S.defend(fight, "take");
    S.advance(fight);
    while (fight.phase === "applyEnemyDamage") S.advance(fight);
    expect(fight.hero.counters).toMatchObject({ frost: 0, drenched: 2 });
    expect(fight.pending.some(effect => effect.status === "frost")).toBe(false);
});

test("Relentless Stagger pays two and grants the next parry bonus only after last round’s Reposition", () => {
    for (const repositioned of [false, true]) {
        const fight = start(2, 376, "PELIAN SPEAR", hero(), ["wind"]);
        until(fight, "defend");
        defend(fight, "evade");
        if (repositioned) S.reposition(fight);
        ready(fight);
        S.strike(fight, action(fight, "RELENTLESS STAGGER"));
        S.advance(fight, dice([1, 1]));
        expect(fight.lastRoll.total).toBe(9);
        S.advance(fight, low);
        S.advance(fight);
        while (fight.pending.length) S.advance(fight);
        expect(fight.hero.stamina).toBe(repositioned ? 37 : 38);
        until(fight, "defend");
        defend(fight, "parry", dice([1, 2]));
        expect(fight.lastRoll.total).toBe(repositioned ? 11 : 9);
        expect(fight.hit).toBe(!repositioned);
    }
});

for (const [name, move, venom] of [
    ["HUNTER’S SIGHT", "DEBILITATING SHOT", 1],
    ["SILENT KILLERS", "NATURE’S STING", 2]
]) {
    test(move + " applies the glossary’s venom after a successful ranged evade", () => {
        const fight = start(2, 376, name);
        const ammo = fight.ammo;
        until(fight, "defend");
        defend(fight, "evade");
        until(fight, "attack");
        expect(strike(fight, move, low).bypass).toBe(true);
        expect(fight.enemy.counters.venom).toBe(venom);
        expect(fight.ammo).toBe(ammo - 1);
    });
}

test("Crimson Skull-Head requires Dark and adds two curse per qualifying damage die", () => {
    const fight = ready(start(2, 376, "SANGUINE GRASP", hero(), ["dark"]));
    const hit = strike(fight, "CRIMSON SKULL-HEAD", dice([5, 4]));
    expect(hit.packets).toEqual([12]);
    expect(fight.hero.stamina).toBe(36);
    expect(fight.enemy.counters.curse).toBe(2);
});

test("Tenacious on Mutilator’s Claw uses the local crossing threshold and grants the chosen resource once", () => {
    const item = find("talismans", "MUTILATOR’S CLAW");
    const fight = start(2, 376, "RIME SPEAR", hero({ health: 6, talismans: [item] }));
    expect(fight.hero.health).toBe(12);
    until(fight, "defend");
    S.defend(fight, "take");
    S.advance(fight);
    expect(fight.hero.health).toBe(7);
    expect(fight.pending[0].name).toBe("Tenacious");
    S.chooseResource(fight, "spirit");
    expect(fight.hero.spirit).toBe(42);
    expect(fight.usages.tenacious.count).toBe(1);
});

test("Dual Wield retains both printed off-hand attacks across the Book 2, 3 and 4 definitions", () => {
    for (const [name, moves] of [
        ["VIBORA NEGRA", ["STAGGER SHOT", "EXPLOSIVE SHOT"]],
        ["SPLINTERED SONG", ["ECHO SLASH", "REVERB STRIKE"]],
        ["LEADER OF THE PACK", ["RIPSHOT ROUND", "UNSTABLE KNOCKBACK"]]
    ]) {
        const h = hero({ talents: ["Dual Wielding"] });
        for (const move of moves) {
            const fight = ready(start(2, 376, "BONE SPLINTER", h, ["wind", "dark"], weapon(name)));
            const equipped = action(fight, move);
            expect(equipped.offHand).toBe(true);
            expect(strike(fight, move, low).packets[0]).toBeGreaterThan(0);
        }
    }
});

test("Savage Counter spends one free evade and replaces the red attack on both printed weapon sources", () => {
    for (const name of ["APOCALYPTO", "SHATTERED MALICE"]) {
        const fight = start(1, 412, name);
        until(fight, "defend");
        const before = [fight.freeEvades, fight.hero.health, fight.enemy.health];
        S.useSavageCounter(fight);
        expect(fight.freeEvades).toBe(before[0] - 1);
        until(fight, "roundEnd");
        expect(fight.hero.health).toBe(before[1]);
        expect(fight.enemy.health).toBeLessThan(before[2]);
    }
});

test("Casting Wind Rush on a failed evade still primes Storm Claw and Celestial Cyclone", () => {
    for (const name of ["Storm Claw", "CELESTIAL CYCLONE"]) {
        const usesStorm = name === "Storm Claw";
        const h = hero({ agility: 1, codices: [find("codices", usesStorm ? "TATTERED SKIN" : "RAGGED STRIPS"),
            ...(usesStorm ? [find("codices", "RAGGED STRIPS")] : [])] });
        const fight = start(2, 376, usesStorm ? "RIME SPEAR" : "VEIL PIERCER", h, ["wind"]);
        fight.hero.health = 40;
        until(fight, "defend");
        S.useSupply(fight, "codices", usesStorm ? 1 : 0);
        defend(fight, "evade", low);
        expect(fight.hit).toBe(true);
        expect(fight.enemy.health).toBe(38);
        ready(fight);
        if (usesStorm) {
            S.useSupply(fight, "codices", 0);
            S.advance(fight, low);
            expect(S.advance(fight).packets).toEqual([8]);
        } else expect(strike(fight, name, low).packets).toEqual([5]);
    }
});

test("Scavenge also preserves a charged invocation item on six", () => {
    const carrier = S.applyAugment(find("talismans", "PALESTONE STRENGTH"), "talisman", find("augments", "VULTURE FEATHERS"));
    const charm = find("inventory", "EARTH CHARM");
    for (const face of [5, 6]) {
        const fight = start(2, 376, "RIME SPEAR", hero({ talismans: [carrier], inventory: [charm] }));
        S.invoke(fight, find("invocations", "INVOCATION OF WIND"), dice([face]), 0);
        expect(fight.elements).toEqual(["wind", "earth"]);
        expect(fight.supplies.inventory[0]?.uses ?? 0).toBe(charm.uses - Number(face !== 6));
    }
});

test("Beyond the Grave can change Fickle Fates before its outcome, with no extra roll or charge on Undo and Redo", () => {
    const item = find("inventory", "VOLATILE MIX");
    const fight = ready(start(2, 376, "RIME SPEAR", hero({ passives: ["Beyond the Grave"], inventory: [item] })));
    const rolled = S.transition(S.timeline(fight), "Use Volatile Mix", state => S.useSupply(state, "inventory", 0, dice([1])));
    expect(rolled.present.heroRollReview).toMatchObject({ label: "Fickle Fates", result: { dice: [1], total: 1 } });
    expect(rolled.present.supplies.inventory[0].uses).toBe(item.uses);
    expect(rolled.present.hero.health).toBe(40);
    const chosen = S.transition(rolled, "Beyond the Grave", state => S.changeHeroEffectDie(state, "beyondTheGrave", 0));
    expect(chosen.present.heroRollReview.result.dice).toEqual([6]);
    expect(chosen.present.usages.beyondTheGrave).toBeUndefined();
    const applied = S.transition(chosen, "Resolve Fickle Fates", state => S.acceptHeroEffectRoll(state, dice([6])));
    expect(applied.present.heroRollReview).toBeUndefined();
    expect(applied.present.supplies.inventory[0].uses).toBe(item.uses - 1);
    expect([applied.present.hero.health, applied.present.hero.spirit, applied.present.hero.stamina]).toEqual([46, 44, 44]);
    expect(applied.present.usages.beyondTheGrave.count).toBe(1);
    expect(S.undo(applied).present).toEqual(chosen.present);
    expect(S.redo(S.undo(applied)).present).toEqual(applied.present);
});

test("Separate Lightning Whip dice can use both Shadow Luck replacements before resolving counters", () => {
    const fight = ready(start(2, 376, "SERPENT’S TIDE", hero({ passives: ["Shadow Luck"] }), ["wind", "dark"]));
    S.strike(fight, action(fight, "LIGHTNING WHIP"));
    until(fight, "heroDamage");
    S.advance(fight, dice([2, 2, 1, 3, 4, 1]));
    expect(fight.heroRollReview.result.dice).toEqual([1, 3, 4, 1]);
    expect(fight.heroRollReview.options[0].indices).toEqual([0, 3]);
    S.changeHeroEffectDie(fight, "shadowLuck", 0);
    expect(() => S.changeHeroEffectDie(fight, "shadowLuck", 0)).toThrow("available die");
    S.changeHeroEffectDie(fight, "shadowLuck", 3);
    S.acceptHeroEffectRoll(fight, () => { throw Error("The saved roll should be reused"); });
    expect(fight.bonusDamageDice).toEqual([6, 3, 4, 6]);
    expect(fight.usages.shadowLuck.count).toBe(2);
    expect(S.advance(fight).packets).toEqual([5]);
    S.advance(fight);
    expect(fight.enemy.counters.lightning).toBe(2);
});

test("Beyond the Grave can prevent a failed Resilient check without rerolling opponent damage", () => {
    const armourItem = find("armour", "SERPENTSCALE JERKIN");
    const h = hero({ armourItem, armour: armourItem.armour, health: 1, passives: ["Beyond the Grave"] });
    const fight = start(2, 376, "RIME SPEAR", h);
    until(fight, "defend");
    S.defend(fight, "take");
    S.advance(fight);
    S.advance(fight, dice([1]));
    expect(fight.heroRollReview.label).toBe("Resilient");
    expect(fight.pending[0].kind).toBe("resilient");
    S.changeHeroEffectDie(fight, "beyondTheGrave", 0);
    const damage = S.acceptHeroEffectRoll(fight, () => { throw Error("The saved roll should be reused"); });
    expect(damage.after).toBe(3);
    expect(fight.usages.resilient.count).toBe(1);
    expect(fight.enemy.counters.venom).toBe(0);
});

test("Champion’s Favour grants Shadow Luck only on Dark hero effect rolls", () => {
    const talisman = S.applyAugment(find("talismans", "PALESTONE STRENGTH"), "talisman", find("augments", "CHAMPION’S FAVOUR"));
    const item = find("inventory", "LAST BULLET");
    for (const [elements, face, givesChoice] of [[[], 1, false], [["dark"], 1, true], [["dark"], 2, false]]) {
        const h = hero({ talismans: [talisman], inventory: [item] });
        const fight = ready(start(2, 376, "RIME SPEAR", h, elements));
        S.useSupply(fight, "inventory", 0, dice([face]));
        expect(Boolean(fight.heroRollReview)).toBe(givesChoice);
        if (givesChoice) {
            S.changeHeroEffectDie(fight, "shadowLuck", 0);
            S.acceptHeroEffectRoll(fight);
            expect(fight.enemy.health).toBe(28);
            expect([fight.hero.stamina, fight.hero.spirit]).toEqual([42, 42]);
        } else expect(fight.enemy.health).toBe(38);
    }
});
