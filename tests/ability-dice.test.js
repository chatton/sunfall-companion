import { expect, test } from "bun:test";
import "../app/src/main/assets/catalog.js";
import "../app/src/main/assets/engine.js";

const S = globalThis.Sunfall;
const { abilities, weapons, encounters, armour, talismans, codices } = globalThis.sunfallCatalog;
const opponent = { ...encounters.find(enemy => enemy.book === 1 && enemy.entry === 74), health: 60, defence: 8, armour: 2 };
const faces = (...values) => {
    let index = 0;
    return () => {
        if (index === values.length) throw Error("Unexpected die rolled");
        return (values[index++] - 0.5) / 6;
    };
};

function prepare(name, ability, options = {}) {
    const hero = { ...S.createHero(), ...options.hero };
    const weapon = weapons.find(record => record.name === name);
    const fight = S.start(hero, opponent, [weapon ?? null, null], options.elements ?? []);
    fight.phase = "attack";
    if (fight.ranged) fight.response = "evade";
    const action = S.supportedActions(fight).find(item => item.name === ability);
    expect(action).toBeDefined();
    S.strike(fight, action);
    if (fight.phase === "attackRoll") S.advance(fight, faces(6, 6));
    if (fight.phase === "reviewRoll") S.advance(fight);
    expect(fight.phase).toBe("heroDamage");
    return { fight, hero };
}

const fixedRules = {
    "BRITTLE EDGE": { raw: [5, 6], adjusted: [2, 2], total: 4, cost: 2 },
    "BLUNT HEAD": { raw: [5, 6], adjusted: [4, 4], total: 8, cost: 3 },
    "SILVER EDGE": { raw: [1, 2], adjusted: [3, 2], total: 5, cost: 3 },
    "FLAWLESS SKEWER": { raw: [1, 2], adjusted: [3, 3], total: 8, cost: 3 },
    "CRYSTAL EDGE": { raw: [1, 2], adjusted: [5, 2], total: 8, cost: 2, cursed: true }
};

for (const weapon of weapons) {
    for (const action of weapon.actions) {
        const rule = fixedRules[action.name];
        if (rule) test(weapon.name + " · " + action.name + " applies the printed substitutions", () => {
            const { fight } = prepare(weapon.name, action.name);
            if (rule.cursed) fight.enemy.conditions.curse = true;
            S.advance(fight, faces(...rule.raw));
            expect(fight.hero.stamina).toBe(10 - rule.cost);
            const modified = rule.raw.flatMap((die, index) => die !== rule.adjusted[index] ? [index] : []);
            expect(S.damagePools(fight)).toMatchObject([{ raw: rule.raw, dice: rule.adjusted, total: rule.total, modified, appliedModified: modified }]);
            expect(S.advance(fight)).toMatchObject({ packets: [rule.total], armour: 2, after: 60 - (rule.total - 2) });
        });
        if (action.name === "SKEWER") test(weapon.name + " · Skewer chooses the best set after converting 5s and 6s", () => {
            const { fight } = prepare(weapon.name, action.name);
            const diceCount = Number(action.dice.split("d")[0]);
            const first = [5, 6, 1].slice(0, diceCount);
            const second = [4, 3, 4].slice(0, diceCount);
            const history = S.transition(S.timeline(fight), "Roll damage", state => S.advance(state, faces(...first, ...second)));
            const higher = diceCount === 2 ? 7 : 11;
            expect(S.damagePools(history.present)).toMatchObject([
                { raw: first, dice: [3, 3, 1].slice(0, diceCount), total: diceCount === 2 ? 6 : 7 },
                { raw: second, dice: second, total: higher }
            ]);
            const applied = S.transition(history, "Apply damage", S.advance);
            expect(applied.present.enemy.health).toBe(60 - higher + 2);
            expect(applied.past.at(-1).result).toMatchObject({ packets: [higher], armour: 2, bypass: false });
            expect(S.undo(applied).present.enemy.health).toBe(60);
            expect(S.redo(S.undo(applied)).present.enemy.health).toBe(60 - higher + 2);
        });
    }
}

test("Flawless Skewer uses five only if Reposition was paid for the previous round", () => {
    const { fight } = prepare("PELIAN SPEAR", "FLAWLESS SKEWER", { elements: ["wind"] });
    fight.phase = "afterDefence";
    fight.response = "evade";
    fight.freeEvade = true;
    expect(S.canReposition(fight)).toBe(true);
    S.reposition(fight);
    expect(S.canReposition(fight)).toBe(false);
    expect([fight.hero.stamina, fight.hero.spirit]).toEqual([6, 9]);
    fight.round++;
    fight.phase = "heroDamage";
    S.advance(fight, faces(1, 2));
    expect(S.damagePools(fight)[0]).toMatchObject({ dice: [5, 5], total: 12 });
    expect(S.advance(fight).packets).toEqual([12]);
    expect(S.findAbility(abilities, "Reposition", { book: 3 }).cost).toBe("1 stamina + 1 spirit");
});

test("Crystal Edge leaves low dice alone against an uncursed target", () => {
    const { fight } = prepare("DARK CRYSTAL", "CRYSTAL EDGE");
    S.advance(fight, faces(1, 2));
    expect(S.damagePools(fight)[0]).toMatchObject({ dice: [1, 2], total: 3 });
    expect(S.advance(fight).packets).toEqual([3]);
});

test("Double Jab offers one optional extra die after a qualifying initial result", () => {
    const { fight } = prepare("PALE NEEDLE", "DOUBLE JAB");
    S.advance(fight, faces(5));
    expect(S.damageDiceOptions(fight).map(option => option.id)).toEqual(["doubleJab"]);
    S.modifyDamageDice(fight, "doubleJab", 0, [], faces(6));
    expect(S.damageDiceOptions(fight)).toEqual([]);
    expect(S.advance(fight).packets).toEqual([11]);
    const low = prepare("PALE NEEDLE", "DOUBLE JAB").fight;
    S.advance(low, faces(4));
    expect(S.damageDiceOptions(low)).toEqual([]);
    expect(S.advance(low).packets).toEqual([4]);
});

test("Critical Strike can override Silver Edge for selected ones once per fight", () => {
    const piece = armour.find(item => item.name === "BEAST FUR");
    const { fight } = prepare("LUNAR DANCE", "SILVER EDGE", { hero: { armourItem: piece } });
    S.advance(fight, faces(1, 1));
    expect(S.damagePools(fight)[0].dice).toEqual([3, 3]);
    S.modifyDamageDice(fight, "criticalStrike", 0, [0]);
    expect(S.damagePools(fight)[0].dice).toEqual([6, 3]);
    expect(S.damageDiceOptions(fight)).toEqual([]);
    expect(S.advance(fight).packets).toEqual([9]);
});

test("Critical Shot costs one stamina and replaces every die on an equipped bow", () => {
    const bow = weapons.find(item => item.name === "HUNTER’S SIGHT");
    const charm = talismans.find(item => item.name === "CHITTERBONE CHARM");
    const hero = { ...S.createHero(), talismans: [charm] };
    const fight = S.start(hero, opponent, [bow, null], []);
    Object.assign(fight, { phase: "attack", response: "evade" });
    const shot = S.supportedActions(fight)[0];
    S.strike(fight, shot);
    S.advance(fight, () => 0);
    const before = fight.hero.stamina;
    S.modifyDamageDice(fight, "criticalShot", 0);
    expect(fight.hero.stamina).toBe(before - 1);
    expect(S.damagePools(fight)[0].dice.every(die => die === 6)).toBe(true);
    expect(S.damageDiceOptions(fight)).toEqual([]);
    expect(S.advance(fight).bypass).toBe(true);
});

test("Harmonic Recall copies the highest die and keeps unselected dice unchanged", () => {
    const charm = talismans.find(item => item.name === "THE FIRST SPARK");
    const { fight } = prepare("HEART SEEKER", "BRITTLE EDGE", { hero: { talismans: [charm] } });
    S.advance(fight, faces(1, 4));
    S.modifyDamageDice(fight, "harmonicRecall", 0, [0]);
    expect(S.damagePools(fight)[0].dice).toEqual([4, 4]);
    expect(S.damageDiceOptions(fight)).toEqual([]);
    expect(S.advance(fight).packets).toEqual([8]);
});

test("Earth Fall spends a charge, permits one reroll and applies only the two selected dice", () => {
    const item = codices.find(item => item.name === "INFERNAL WRIT");
    const hero = { ...S.createHero(), codices: [item] };
    const fight = S.start(hero, opponent, [null, null], ["earth"]);
    fight.phase = "attack";
    S.useSupply(fight, "codices", 0);
    expect(fight.phase).toBe("heroDamage");
    expect(fight.hero.spirit).toBe(6);
    expect(fight.supplies.codices[0].uses).toBe(item.uses - 1);
    S.advance(fight, faces(1, 3, 5, 6));
    expect(() => S.advance(fight)).toThrow("Choose the damage dice");
    S.modifyDamageDice(fight, "earthFall", 0, [1], faces(4));
    expect(() => S.modifyDamageDice(fight, "earthFall", 0, [1], faces(6))).toThrow();
    S.modifyDamageDice(fight, "choose", 0, [3, 1]);
    expect(S.damagePools(fight)[0]).toMatchObject({ modified: [1], appliedDice: [6, 4], appliedModified: [1] });
    expect(S.advance(fight)).toMatchObject({ bypass: true, packets: [10], after: 50 });
});

test("Skull Tally spends one stored die to replace a defence die and updates the outcome", () => {
    const hero = { ...S.createHero(), passives: ["Skull Tally"] };
    const fight = S.start(hero, opponent, [null, null], []);
    fight.cursor = 1;
    S.advance(fight, faces(6, 4, 1));
    expect(fight.skullDice).toEqual([6, 4, 1]);
    S.advance(fight);
    S.defend(fight, "evade");
    S.advance(fight, faces(1, 2));
    expect(fight.phase).toBe("reviewRoll");
    expect(S.reviewDiceOptions(fight)).toHaveLength(3);
    S.replaceReviewedDie(fight, "skullTally", 0, 0);
    expect(fight.skullDice).toEqual([4, 1]);
    expect(fight.lastRoll).toMatchObject({ dice: [6, 2], total: 10, modified: [0] });
    S.advance(fight);
    expect(fight.hit).toBe(false);
});

test("Beyond the Grave changes a selected die and restores all three resources just once", () => {
    const { fight } = prepare("HEART SEEKER", "BRITTLE EDGE");
    fight.passives.push("Beyond the Grave");
    S.advance(fight, faces(2, 3));
    const old = { ...fight.hero };
    S.modifyDamageDice(fight, "beyondTheGrave", 0, [1]);
    expect(S.damagePools(fight)[0]).toMatchObject({ dice: [2, 6], total: 8 });
    for (const stat of ["health", "stamina", "spirit"]) expect(fight.hero[stat]).toBe(old[stat] + 2);
    expect(S.damageDiceOptions(fight)).toEqual([]);
});

test("Shadow Luck needs dark, changes only ones, and has two charges", () => {
    const { fight } = prepare("LUNAR DANCE", "SILVER EDGE");
    fight.passives.push("Shadow Luck");
    fight.phase = "defend";
    fight.attackIndex = 1;
    S.defend(fight, "evade");
    S.advance(fight, faces(1, 1));
    expect(fight.phase).not.toBe("reviewRoll");
    fight.phase = "defend";
    fight.elements = ["dark"];
    S.defend(fight, "evade");
    S.advance(fight, faces(1, 1));
    const oldStamina = fight.hero.stamina;
    S.replaceReviewedDie(fight, "shadowLuck", 0);
    expect(() => S.replaceReviewedDie(fight, "shadowLuck", 0)).toThrow();
    S.replaceReviewedDie(fight, "shadowLuck", 1);
    expect(S.reviewDiceOptions(fight)).toEqual([]);
    expect(fight.lastRoll.dice).toEqual([6, 6]);
    expect(fight.hero.stamina).toBe(oldStamina + 4);
});

test("Tainted Spirit and Mind Drench resolve the same six broken-condition dice", () => {
    const hero = { ...S.createHero(), passives: ["Tainted Spirit"], spirit: 0 };
    const weapon = { ...weapons.find(item => item.name === "HEART SEEKER"), actions: [{ name: "MIND DRENCH" }] };
    const fight = S.start(hero, opponent, [weapon, null], []);
    S.advance(fight);
    S.advance(fight, faces(1, 2, 3, 4, 5, 6));
    expect(fight.lastRoll.dice).toEqual([1, 2, 3, 4, 5, 6]);
    S.advance(fight);
    expect(fight.hero.health).toBe(17);
    expect(fight.enemy.health).toBe(58);
    expect(fight.enemy.counters.drenched).toBe(1);
});

test("Midnight Kiss charges HP per die and never rerolls the same die twice", () => {
    const { fight } = prepare("THE WHISPER", "MIDNIGHT KISS");
    S.advance(fight, () => 0);
    S.modifyDamageDice(fight, "midnightKiss", 0, [1, 2], () => 0.99);
    expect(fight.hero.health).toBe(18);
    expect(S.damagePools(fight)[0]).toMatchObject({ dice: [1, 3, 3], total: 8 });
    expect(() => S.modifyDamageDice(fight, "midnightKiss", 0, [1], () => .99)).toThrow();
    expect(S.advance(fight).packets).toEqual([8]);
    S.advance(fight);
    expect(fight.enemy.counters.bleed).toBe(1);
});

test("Poison Lash uses the printed spirit cost and only offers rerolls against poisoned opponents", () => {
    const { fight } = prepare("ACALAN’S LEG", "POISON LASH", { elements: ["earth"] });
    expect(fight.hero.spirit).toBe(6);
    S.advance(fight, faces(1, 2));
    expect(S.damageDiceOptions(fight)).toEqual([]);
    fight.enemy.conditions.venom = true;
    S.modifyDamageDice(fight, "poisonLash", 0, [0], faces(6));
    expect(S.damagePools(fight)[0]).toMatchObject({ dice: [6, 2], total: 11 });
    expect(() => S.modifyDamageDice(fight, "poisonLash", 0, [0], faces(6))).toThrow();
    expect(S.advance(fight).packets).toEqual([11]);
});

const thresholdRules = [
    { weapon: "SILENT GRIEVANCE", name: "CRIMSON ARCS", raw: [6, 5], total: 12, status: "bleed", count: 2 },
    { weapon: "LAMENTO", name: "BLEEDING EDGE", raw: [6, 5], total: 14, status: "bleed", count: 1 },
    { weapon: "FESTIVAL FLAYER", name: "BLEEDING MIND", raw: [6, 5], total: 12, status: "bleed", count: 2 },
    { weapon: "ESPADA ROTA", name: "BITING EDGE", raw: [6, 5], total: 14, status: "bleed", count: 1 },
    { weapon: "CHALCHU’S SORROW", name: "LINGERING GRIEF", raw: [6, 5], total: 13, status: "drenched", count: 1, element: "water" },
    { weapon: "BLOODFANG CANE", name: "STRIKING VISAGE", raw: [6, 5, 4], total: 15, status: "venom", count: 4, element: "earth" },
    { weapon: "SERPENT’S TIDE", name: "SURGING DASH", raw: [6, 4], total: 11, status: "drenched", count: 2, element: "water", healing: 1 },
    { weapon: "WOVEN BLOOD", name: "FEATHERED GALE", raw: [6, 5], total: 15, element: "wind", evades: 2 },
    { weapon: "APOCALYPTO", name: "EMBER SHARDS", raw: [6, 5], total: 13, status: "bleed", count: 1, element: "fire", cursed: true }
];
for (const rule of thresholdRules) {
    test(rule.name + " counts only the qualifying damage dice", () => {
        const { fight } = prepare(rule.weapon, rule.name, { elements: rule.element ? [rule.element] : [] });
        if (rule.cursed) fight.enemy.conditions.curse = true;
        S.advance(fight, faces(...rule.raw));
        expect(S.advance(fight).packets).toEqual([rule.total]);
        S.advance(fight);
        if (rule.status) expect(fight.enemy.counters[rule.status]).toBe(rule.count);
        if (rule.healing) expect(fight.hero.health).toBe(20 + rule.healing);
        if (rule.evades) expect(fight.freeEvades).toBe(2 + rule.evades);
    });
}

test("Lightning Whip rolls six separate dice against sodden enemies and grants only lightning counters", () => {
    const { fight } = prepare("SERPENT’S TIDE", "LIGHTNING WHIP", { elements: ["wind"] });
    fight.enemy.conditions.drenched = true;
    S.advance(fight, faces(4, 2, 5, 6, 4, 3, 1, 6));
    expect(fight.bonusDamageDice).toEqual([5, 6, 4, 3, 1, 6]);
    expect(S.advance(fight).packets).toEqual([7]);
    S.advance(fight);
    expect(fight.enemy.counters.lightning).toBe(3);
});

test("Black Lightning adds damage from its separate d6s while the weapon rolls d3s", () => {
    const { fight } = prepare("TAXCALAN STONE", "BLACK LIGHTNING", { elements: ["dark"] });
    S.advance(fight, faces(6, 2, 4, 6, 5, 4));
    expect(S.damagePools(fight)[0]).toMatchObject({ dice: [3, 1, 2], total: 10 });
    expect(fight.bonusDamageDice).toEqual([6, 5, 4]);
    expect(S.advance(fight).packets).toEqual([10]);
});

test("the ability catalogue is checked for printed fixed die replacements, extra dice and selected sets", () => {
    const pattern = /\b(?:any .*?\b(?:results?|rolls?)\b.*?\bbecome(?:s)? a [2345]|roll two sets of damage dice|roll an extra damage die|change (?:any\/all to|all die results to|up to three of your damage dice|any 1 result for your hero|any die roll to)|choose two die results|spend a skull die to replace a die)\b/i;
    const names = [...new Set(abilities.filter(rule => pattern.test(rule.text)).map(rule => rule.name))].sort();
    expect(names).toEqual([
        "Beyond the Grave", "Blunt Head", "Brittle Edge", "Critical Shot", "Critical Strike", "Crystal Edge", "Double Jab",
        "Earth Fall", "Flawless Skewer", "Harmonic Recall", "Shadow Luck", "Silver Edge", "Skewer", "Skull Tally"
    ]);
});
