import { expect, test } from "bun:test";
import "../app/src/main/assets/catalog.js";
import "../app/src/main/assets/engine.js";

const S = globalThis.Sunfall;
const { encounters, weapons, armour, inventory, augments, journal, codices } = globalThis.sunfallCatalog;
const enemy = (book, entry) => encounters.find(item => item.book === book && item.entry === entry);
const loaded = (opponent, hero = S.createHero()) => {
    const required = opponent.book === 2 && opponent.entry === 68 ? weapons.find(item => item.name === "ESPADA DE DIOS") :
        opponent.book === 4 && opponent.entry === 369 ? weapons.find(item => item.kind.includes("(RANGED)") && item.ammo) : null;
    return S.start(hero, opponent, [required, null], []);
};
const d1 = () => 0;
const d6 = () => .99;

test("catalog includes the verified missing entries and all encounter phase tables", () => {
    expect(encounters).toHaveLength(139);
    expect(encounters.reduce((sum, enemy) => sum + enemy.phases.length, 0)).toBe(142);
    expect([1, 2, 3, 4].map(book => encounters.filter(enemy => enemy.book === book)
        .reduce((sum, enemy) => sum + enemy.rules.length, 0))).toEqual([45, 73, 101, 131]);
    expect(weapons).toHaveLength(100);
    expect(weapons.filter(item => ["MONKEY SAY", "MONKEY DO"].includes(item.name))).toHaveLength(2);
    expect(weapons.some(item => item.name === "MALICE SQUALL")).toBe(false);
    expect(armour.find(item => item.name.includes("MIRROR"))).toMatchObject({ armour: 2, health: 2 });
    expect(armour.find(item => item.name === "CASTILIAN LION-GUARD")).toMatchObject({ armour: 2, health: 1 });
    expect(inventory.find(item => item.name === "CRIMSON SCALE").uses).toBe(3);
    expect(augments).toHaveLength(24);
    expect(journal).toHaveLength(63);
    expect(enemy(4, 182).rules.find(rule => rule.name === "Bring the Thunder").text).toContain("quelled");
});

for (const opponent of encounters) {
    for (const rule of opponent.rules) {
        const title = `Book ${opponent.book} §${opponent.entry} ${opponent.name} / ${rule.name}`;
        const effect = S.enemyAbility(rule);
        if (effect.type === "manual") {
            // Specific encounter branches are exercised in the regression tests below.
            test(title + " [encounter handler and source]", () => {
                expect(rule.name.trim().length).toBeGreaterThan(0);
                expect(rule.text.trim().length).toBeGreaterThan(10);
                expect(S.enemyRuleHandled(opponent, rule)).toBe(true);
                if (rule.marker) expect(rule.marker).toMatch(/^\*+$/);
            });
            continue;
        }
        test(title + " [execution]", () => {
            const hero = S.createHero();
            if (effect.keyword) hero.keywords.push(effect.keyword);
            // Isolate one printed rule so other abilities on the same attack cannot mask a failure.
            const isolated = { ...opponent, health: opponent.health || 30, rules: [rule] };
            const fight = loaded(isolated, hero);
            const linked = opponent.actions.findIndex(action => S.enemyRuleMatches(rule, action));
            if (effect.type === "immune") {
                for (const status of effect.statuses) {
                    S.addCounters(fight, "enemy", status, 6);
                    expect(S.targetOf(fight, "enemy").counters[status]).toBe(0);
                }
                expect(fight.pending).toEqual([]);
            }
            if (effect.type === "setup") {
                if (effect.health != null) expect(fight.enemy.health).toBe(effect.health);
                if (effect.armour != null) expect(fight.enemy.armour).toBe(effect.armour);
            }
            if (effect.type === "initialCounters") expect(fight.hero.counters[effect.status]).toBe(effect.amount);
            if (effect.type === "initialCondition") expect(fight.hero.conditions[effect.status]).toBe(true);
            if (effect.type === "hit") {
                expect(effect.allAttacks || linked >= 0).toBe(true);
                fight.attackIndex = Math.max(linked, 0);
                fight.phase = "enemyDamage";
                fight.enemy.actions[fight.attackIndex].damage = "2";
                fight.hero.armour = 3;
                if (effect.condition) fight.hero.conditions[effect.condition] = true;
                fight.hero.counters.bleed = effect.damagePerCounter ? 3 : 0;
                fight.enemy.health -= 8;
                const before = fight.enemy.health;
                const result = S.advance(fight, d1);
                expect(result.after).toBe(20 - Math.max(0, 2 + (effect.damagePerCounter ? 3 : 0) - (effect.bypass ? 0 : 3)));
                const counters = {};
                for (const grant of effect.counters) {
                    counters[grant.status] = (counters[grant.status] ?? 0) +
                        Number(grant.amount.split("d")[0]);
                }
                for (const [status, amount] of Object.entries(counters)) expect(fight.hero.counters[status]).toBe(amount);
                if (effect.loss) expect([fight.hero.stamina, fight.hero.spirit]).toEqual([10 - effect.loss, 10 - effect.loss]);
                if (effect.heal) expect(fight.enemy.health).toBe(Math.min(fight.enemy.maxHealth, before + S.roll(effect.heal, d1).total));
                if (effect.defence) expect(fight.defencePenalties.at(-1)).toMatchObject({
                    increase: effect.defence.increase, from: 2, through: 1 + effect.defence.rounds
                });
            }
            if (effect.type === "roundEnd") {
                if (!effect.nonRed && !effect.each) expect(linked).toBeGreaterThanOrEqual(0);
                fight.attackIndex = effect.nonRed ? opponent.actions.findIndex(action => action.parry != null) : Math.max(0, linked);
                expect(fight.attackIndex).toBeGreaterThanOrEqual(0);
                fight.phase = "roundEnd";
                fight.enemy.health -= 8;
                const before = fight.enemy.health;
                S.advance(fight, d1);
                if (effect.status) expect(fight.hero.counters[effect.status]).toBe(effect.amount);
                if (effect.damage) expect(fight.enemy.health).toBe(Math.max(0, before - S.roll(effect.damage, d1).total));
                if (effect.heal) expect(fight.enemy.health).toBe(Math.min(fight.enemy.maxHealth, before + S.roll(effect.heal, d1).total));
            }
        });
    }
}

test("saved current health sets the combat baseline while gear raises HP once", () => {
    const hero = S.createHero();
    hero.health = 11;
    hero.armourItem = { name: "Armour", health: 2 };
    hero.talismans = [{ name: "Talisman", health: 3 }];
    const fight = loaded(enemy(1, 74), JSON.parse(JSON.stringify(hero)));
    expect(fight.hero.health).toBe(16);
    expect(fight.baseline.health).toBe(16);
    expect(fight.hero.maxHealth).toBe(25);
    S.damage(fight, "hero", 16, true);
    S.advance(fight);
    expect(fight.hero.health).toBe(16);
    expect(hero.health).toBe(11);
});

test("Walking Tower uses the supplied health and gives a free attack on Slow Recovery", () => {
    const tower = enemy(1, 232);
    expect(() => loaded(tower)).toThrow("remaining health");
    const fight = loaded({ ...tower, health: 18 });
    expect(fight.enemy.maxHealth).toBe(18);
    fight.cursor = 1;
    S.advance(fight);
    S.advance(fight);
    S.advance(fight);
    expect(fight.phase).toBe("attack");
    expect(fight.hero.health).toBe(20);
});

test("each Swarm rolls one die for armour against damage", () => {
    for (const entry of [83, 100, 124]) {
        const fight = loaded(enemy(3, entry));
        fight.phase = "applyHeroDamage";
        fight.strike = { name: "Test strike" };
        fight.lastRoll = { total: 8, dice: [4, 4] };
        expect(S.advance(fight, d6)).toMatchObject({ armour: 6, after: fight.enemy.maxHealth - 2 });
    }
});

test("Rime Spiders skip Swarm after Leaping Fangs was parried", () => {
    const fight = loaded(enemy(1, 27));
    fight.phase = "enemySelect";
    fight.cursor = 3;
    fight.previousAvoided = true;
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Many Legs");
    fight.cursor = 3;
    fight.previousAvoided = false;
    fight.phase = "enemySelect";
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Swarm");
});

test("hounds track damage and counters separately and the survivor heals before phase two", () => {
    const fight = loaded(enemy(2, 230));
    S.addCounters(fight, "enemy", "frost", 2);
    S.selectTarget(fight, 1);
    S.damage(fight, "enemy", 13, true);
    S.selectTarget(fight, 0);
    S.damage(fight, "enemy", 40, true);
    expect(fight.enemy.targets.map(target => [target.health, target.counters.frost])).toEqual([[0, 2], [32, 0]]);
    expect(fight.enemyPhase).toBe(1);
    fight.phase = "enemySelect";
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Bloodied Dash");
});

test("defeating Itzcuantli’s first head removes its attack packet", () => {
    const fight = loaded(enemy(2, 310));
    S.damage(fight, "enemy", 22, true);
    fight.phase = "enemySelect";
    fight.cursor = 3;
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Gnashing Bite");
    expect(S.enemyDamageSpec(fight).amounts).toEqual([4]);
});

test("Yoatzin transitions on Falling Debris and Battering Ram", () => {
    const hero = S.createHero();
    hero.attrition = 4;
    const fight = loaded(enemy(4, 146), hero);
    fight.phase = "roundEnd";
    fight.attackIndex = 1;
    S.advance(fight, d1);
    expect(fight.enemyPhase).toBe(1);
    fight.phase = "enemySelect";
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Headstrong Obsidian");
    fight.phase = "roundEnd";
    fight.attackIndex = 4;
    S.advance(fight, d6);
    expect(fight.enemyPhase).toBe(0);
});

test("Itzpapalotl shifts sequence, removes an element and returns after a successful Will check", () => {
    const fight = loaded(enemy(4, 281));
    fight.phase = "roundEnd";
    fight.attackIndex = 4;
    fight.hit = true;
    S.advance(fight);
    expect(fight.enemyPhase).toBe(1);
    fight.phase = "enemyDamage";
    fight.attackIndex = 6;
    fight.elements = ["earth", "fire"];
    S.removeEncounterElement(fight, "earth");
    expect(fight.elements).toEqual(["fire"]);
    fight.phase = "enemySelect";
    fight.cursor = 3;
    S.advance(fight, d6);
    expect(fight.enemyPhase).toBe(0);
});

test("Tonalnan is reborn with cleared counters, no overflow damage and a shorter attack cycle", () => {
    const fight = loaded(enemy(2, 492));
    S.addCounters(fight, "enemy", "frost", 3);
    S.damage(fight, "enemy", 80, true);
    expect(fight.enemy.health).toBe(25);
    expect(fight.enemy.counters.frost).toBe(0);
    fight.phase = "enemySelect";
    fight.cursor = 2;
    S.advance(fight);
    expect(S.currentAttack(fight).name).toBe("Burning Plunge");
});

test("Gale Guardian reflects actual damage through armour", () => {
    const fight = loaded(enemy(1, 96));
    fight.hero.armour = 9;
    S.damage(fight, "enemy", 0, false);
    expect(fight.hero.health).toBe(20);
    S.damage(fight, "enemy", 2, true);
    expect(fight.hero.health).toBe(19);
});

test("inventory and codex charges are separate per round and restored by undo", () => {
    const hero = S.createHero();
    hero.health = 11;
    hero.inventory = [{ ...inventory.find(item => item.name === "HEALING POULTICE"), uses: 1 }];
    hero.codices = [{ ...codices.find(item => item.name === "FLAYED SCRIPT"), uses: 2 }];
    const fight = loaded(enemy(1, 74), hero);
    fight.phase = "defend";
    expect(() => S.useSupply(fight, "codices", 0)).toThrow("elements");
    expect(fight.supplies.codices[0].uses).toBe(2);
    fight.elements = ["wind"];
    let history = S.timeline(fight);
    history = S.transition(history, "Use potion", state => S.useSupply(state, "inventory", 0));
    expect(history.present.supplies.inventory).toEqual([]);
    expect(history.present.hero.health).toBe(17);
    expect(() => S.useSupply(history.present, "inventory", 0)).toThrow("already used");
    history = S.transition(history, "Read codex", state => S.useSupply(state, "codices", 0));
    expect(history.present.supplies.codices[0].uses).toBe(1);
    history = S.transition(history, "Next round", state => { state.round++; });
    history = S.transition(history, "Read codex again", state => S.useSupply(state, "codices", 0));
    expect(history.present.supplies.codices).toEqual([]);
    expect(S.undo(history).present.supplies.codices[0].uses).toBe(1);
    history = S.undo(S.undo(S.undo(S.undo(history))));
    expect(history.present.hero.health).toBe(11);
    expect(history.present.supplies.inventory[0].uses).toBe(1);
    expect(S.redo(history).present.supplies.inventory).toEqual([]);
});

test("charged combat abilities exhaust and undo restores their charge", () => {
    const fight = loaded(enemy(1, 74));
    const ability = { name: "Surge", id: "surge", limit: "charges", charges: 2, target: "hero", stat: "stamina", change: 1 };
    const once = S.transition(S.timeline(fight), "Surge", state => S.useAbility(state, ability));
    const twice = S.transition(once, "Surge", state => S.useAbility(state, ability));
    expect(twice.present.hero.stamina).toBe(12);
    expect(S.available(twice.present, ability)).toBe(false);
    expect(() => S.useAbility(twice.present, ability)).toThrow("limit");
    expect(S.available(S.undo(twice).present, ability)).toBe(true);
});

test("queued bleed bursts once and applies the later counter after the threshold", () => {
    const fight = loaded(enemy(1, 74));
    S.addCounters(fight, "hero", "bleed", 6);
    S.addCounters(fight, "hero", "bleed", 1);
    expect(fight.pending).toHaveLength(1);
    expect(S.advance(fight)).toMatchObject({ after: 14, bypass: true });
    expect(fight.hero.counters.bleed).toBe(1);
    expect(fight.pending).toEqual([]);
    S.addCounters(fight, "hero", "bleed", 5);
    S.advance(fight);
    expect(fight.hero.health).toBe(8);
});

test("curse empties spirit and blocks further curse counters for the fight", () => {
    const fight = loaded(enemy(1, 74));
    S.addCounters(fight, "hero", "curse", 6);
    S.advance(fight);
    expect(fight.hero.spirit).toBe(0);
    expect(fight.hero.conditions.curse).toBe(true);
    S.addCounters(fight, "hero", "curse", 6);
    expect(fight.hero.counters.curse).toBe(0);
    S.advance(fight);
    expect(fight.phase).toBe("brokenRoll");
});

test("sodden evades spend both resources without using a free evade", () => {
    const fight = loaded(enemy(1, 74));
    S.addCounters(fight, "hero", "drenched", 6);
    S.advance(fight);
    S.advance(fight);
    S.advance(fight);
    S.defend(fight, "evade");
    expect([fight.hero.stamina, fight.hero.spirit, fight.freeEvades]).toEqual([8, 8, 2]);
    S.addCounters(fight, "hero", "drenched", 3);
    expect(fight.hero.counters.drenched).toBe(0);
});

test("frost grants a one-attack bonus that expires even when the attack is skipped", () => {
    const fight = loaded(enemy(1, 74));
    fight.cursor = 1;
    S.addCounters(fight, "enemy", "frost", 6);
    S.advance(fight);
    S.advance(fight);
    S.advance(fight);
    S.advance(fight);
    expect(fight.phase).toBe("attack");
    expect(fight.frozenAttackBonus).toBe(1);
    fight.phase = "roundEnd";
    fight.cursor = 1;
    for (let index = 0; index < 5; index++) S.advance(fight);
    S.defend(fight, "parry");
    S.advance(fight, d1);
    expect(fight.lastRoll.total).toBe(4);
});

test("frost forces prone at the next start and clears after recovery", () => {
    const fight = loaded(enemy(1, 74));
    S.addCounters(fight, "hero", "frost", 6);
    S.advance(fight);
    expect(fight.hero.stamina).toBe(0);
    S.advance(fight);
    expect(fight.prone).toBe(true);
    expect(() => S.useAbility(fight, { id: "test", target: "hero", stat: "health", change: 1 })).toThrow("prone");
    fight.phase = "recover";
    S.advance(fight);
    expect(fight.hero.stamina).toBe(8);
    expect(fight.hero.conditions.frost).toBe(false);
    S.addCounters(fight, "hero", "frost", 6);
    expect(fight.pending).toHaveLength(1);
});

test("lightning uses current armour as damage, including an equipped shield", () => {
    const hero = S.createHero();
    hero.armour = 3;
    hero.weapons = [{ kind: "SWORD", hands: 1, actions: [] }];
    const shield = { kind: "SHIELD", hands: 1, armour: 2, actions: [] };
    const fight = S.start(hero, enemy(1, 74), [hero.weapons[0], shield], []);
    S.addCounters(fight, "hero", "lightning", 6);
    expect(S.advance(fight)).toMatchObject({ packets: [5], after: 15, bypass: true });
    expect(fight.hero.counters.lightning).toBe(0);
    S.addCounters(fight, "hero", "lightning", 6);
    S.advance(fight);
    expect(fight.hero.health).toBe(10);
});

test("poison reduces attack damage or hero recovery and normally cannot stack", () => {
    const fight = loaded(enemy(1, 74));
    for (const side of ["hero", "enemy"]) {
        S.addCounters(fight, side, "venom", 6);
        S.advance(fight);
        S.addCounters(fight, side, "venom", 2);
        expect(fight[side].counters.venom).toBe(0);
    }
    S.advance(fight);
    S.advance(fight);
    S.defend(fight, "take");
    expect(S.advance(fight)).toMatchObject({ packets: [3], after: 17 });
    Object.assign(fight, { prone: true, broken: true, phase: "recover" });
    S.advance(fight);
    expect([fight.hero.stamina, fight.hero.spirit]).toEqual([6, 6]);
});

test("Lethal Venom lets Tezcatlipoca apply multiple poison stacks", () => {
    const fight = loaded(enemy(4, 259));
    for (let stack = 0; stack < 2; stack++) {
        S.addCounters(fight, "hero", "venom", 6);
        S.advance(fight);
    }
    expect(fight.poisonStacks).toBe(2);
    expect(fight.hero.conditions.venom).toBe(true);
    expect(fight.hero.counters.venom).toBe(0);
});

test("Last Breath averts the first defeat and prevents healing item use", () => {
    const hero = S.createHero();
    hero.passives.push("Last Breath");
    hero.inventory.push(inventory.find(item => item.name === "HEALING POULTICE"));
    const fight = loaded(enemy(1, 74), hero);
    fight.phase = "attack";
    S.damage(fight, "hero", 40, true);
    expect(fight.hero.health).toBe(1);
    expect(() => S.useSupply(fight, "inventory", 0)).toThrow("Last Breath");
    expect(fight.supplies.inventory[0].uses).toBe(3);
    S.damage(fight, "hero", 40, true);
    expect(fight.hero.health).toBe(0);
});

for (const augment of augments) {
    test(augment.name + " attaches to eligible gear with its printed effect", () => {
        const effect = S.augmentEffect(augment);
        const items = {
            ARMOUR: ["armour", { name: "Coat" }],
            TALISMAN: ["talisman", { name: "Charm", health: 1 }],
            WEAPON: ["weapon", { name: "Sword", kind: "SWORD", actions: [] }],
            SHIELD: ["weapon", { name: "Shield", kind: "SHIELD", actions: [] }],
            "RANGED WEAPON": ["weapon", { name: "Bow", kind: "BOW (RANGED)", actions: [] }]
        };
        for (const [kind, [slot, item]] of Object.entries(items)) {
            const eligible = effect.targets.includes(kind) || (kind === "RANGED WEAPON" && effect.targets.includes("WEAPON"));
            if (!eligible) {
                expect(() => S.applyAugment(item, slot, augment)).toThrow("requirements");
                continue;
            }
            const modified = S.applyAugment(item, slot, augment);
            expect(modified.augments).toEqual([augment.name]);
            if (effect.ability) expect(modified.actions ?? modified.traits).toContainEqual({ name: effect.ability });
            if (effect.health) expect(modified.health).toBe(item.health + effect.health);
            if (effect.damage) expect(modified.damageBonus).toBe(effect.damage);
            expect(item.augments).toBeUndefined();
        }
    });
}

test("Tlachtli uses agility, scores rings and uses might to score from the end zone", () => {
    const hero = { ...S.createHero(), agility: 3 };
    const match = S.startTlachtli(hero, { agility: 3, might: 2 }, 6);
    const win = () => {
        const rolls = [d6(), d6(), d6(), d1(), d1(), d1()];
        S.tlachtliRoll(match, () => rolls.shift());
        S.tlachtliResolve(match);
    };
    win();
    expect(match.zone).toBe(1);
    const ring = [d6(), d6(), d6(), d1(), d1(), .2];
    S.tlachtliRoll(match, () => ring.shift());
    S.tlachtliResolve(match);
    expect(match.points).toEqual([4, 0]);
    expect(match.zone).toBe(2);
    const brawl = [d6(), d1(), d1(), d1()];
    S.tlachtliRoll(match, () => brawl.shift());
    expect(match.dice.map(dice => dice.length)).toEqual([2, 2]);
    S.tlachtliReroll(match, 1, d6);
    S.tlachtliResolve(match);
    expect(match.points).toEqual([6, 0]);
    expect([match.zone, match.rerolls, match.winner]).toEqual([0, 2, 0]);
});

test("Tlachtli can award both players a ring and roll off without another ring award", () => {
    const match = S.startTlachtli({ agility: 3, might: 2, will: 2 }, { agility: 3, might: 2 }, 4);
    match.zone = -1;
    S.tlachtliRoll(match, d1);
    S.tlachtliResolve(match);
    expect(match.points).toEqual([4, 4]);
    expect(match.tie).toBe(true);
    S.tlachtliRoll(match, d6);
    S.tlachtliResolve(match);
    expect(match.points).toEqual([4, 4]);
    expect(match.winner).toBeNull();
});

function onHit(book, entry, name, hero = S.createHero()) {
    const fight = loaded(enemy(book, entry), hero);
    fight.attackIndex = fight.enemy.actions.findIndex(action => action.name.startsWith(name));
    expect(fight.attackIndex).toBeGreaterThanOrEqual(0);
    fight.phase = "defend";
    S.defend(fight, "take");
    return fight;
}

test("Eye Storm executes each of its three effects", () => {
    const searing = onHit(2, 356, "Eye Storm");
    searing.hero.armour = 7;
    expect(S.advance(searing, d1)).toMatchObject({ bypass: true, after: 18 });
    const lashing = onHit(2, 356, "Eye Storm");
    S.advance(lashing, () => .4);
    expect(lashing.hero.counters.bleed).toBe(2);
    const draining = onHit(2, 356, "Eye Storm");
    S.advance(draining, d6);
    expect([draining.hero.stamina, draining.hero.spirit]).toEqual([8, 8]);
});

test("Crushing Roots checks Might and doubles the printed damage on failure", () => {
    expect(S.advance(onHit(2, 475, "Crushing Roots"), d1).packets).toEqual([10]);
    expect(S.advance(onHit(2, 475, "Crushing Roots"), d6).packets).toEqual([5]);
});

test("Melted Clone stacks and damages the hero at round end even through armour", () => {
    const fight = onHit(3, 291, "Melted Clone");
    fight.hero.armour = 8;
    S.advance(fight);
    expect(fight.clones).toBe(1);
    fight.phase = "roundEnd";
    S.advance(fight);
    expect(fight.hero.health).toBe(19);
});

test("Sunken Echoes spawn and Insight lets the hero pay to dispel them", () => {
    const hero = S.createHero();
    hero.talents.push("Insight");
    const fight = onHit(2, 180, "Sunken Echoes", hero);
    S.advance(fight);
    expect(fight.echoes).toBe(1);
    fight.phase = "roundEnd";
    S.advance(fight);
    expect(fight.hero.health).toBe(18);
    S.dispelEcho(fight);
    expect([fight.echoes, fight.hero.stamina, fight.hero.spirit]).toEqual([0, 9, 9]);
});

test("Echolocation increases the later Sonic Burst", () => {
    const fight = onHit(3, 351, "Echolocation");
    S.advance(fight);
    fight.attackIndex = fight.enemy.actions.findIndex(attack => attack.name.startsWith("Sonic Burst"));
    fight.phase = "enemyDamage";
    expect(S.advance(fight)).toMatchObject({ packets: [7] });
});

test("Digestive Acids and Impalement repeat on failed escape rolls", () => {
    const acids = onHit(3, 511, "Digestive Acids");
    expect(S.advance(acids, d1)).toMatchObject({ after: 19, bypass: true });
    expect(S.advance(acids, d1)).toMatchObject({ after: 17, bypass: true });
    expect(acids.pending).toHaveLength(1);
    S.advance(acids, d6);
    expect(acids.pending).toHaveLength(0);
    const spikes = onHit(4, 119, "Impalement");
    S.advance(spikes, d1);
    expect(spikes.hero.counters.bleed).toBe(1);
    S.advance(spikes, d1);
    expect(spikes.hero.counters.bleed).toBe(3);
    S.advance(spikes, d6);
    expect(spikes.pending).toHaveLength(0);
});

test("Ledge Leaper rolls three checks and applies two counters per failure", () => {
    const fight = onHit(4, 337, "Ledge Leaper");
    const rolls = [0, 0, .99, .99, 0, 0];
    S.advance(fight, () => rolls.shift());
    expect(fight.hero.counters).toMatchObject({ frost: 2, lightning: 2 });
});

test("Avalanche Smash scales with surviving guardians and prevents next round's parry", () => {
    const fight = onHit(4, 408, "Avalanche Smash");
    S.damage(fight, "enemy", 30, true);
    S.advance(fight, d6);
    expect(fight.lastRoll.dice).toEqual([3, 3]);
    expect(S.advance(fight)).toMatchObject({ bypass: true, after: 14 });
    expect(fight.parryBlocked).toBe(2);
});

test("Black Ice applies frost and defence difficulty without health damage", () => {
    const fight = onHit(4, 127, "Black Ice");
    S.advance(fight, d1);
    expect(fight.hero.health).toBe(20);
    expect(fight.hero.counters.frost).toBe(2);
    expect(fight.defencePenalties).toEqual([{ modes: ["parry", "evade"], increase: 1, from: 2, through: 2 }]);
});

test("Treasure Blind affects the next two rounds", () => {
    const fight = onHit(4, 260, "Treasure Blind");
    S.advance(fight, d1);
    expect(fight.defencePenalties[0]).toMatchObject({ from: 2, through: 3, increase: 1 });
});

test("Whispering Chorus and Crushing Tentacles end the round after their challenge", () => {
    const whisper = onHit(3, 502, "Whispering Chorus");
    expect(S.advance(whisper, d1)).toMatchObject({ after: 18, bypass: true });
    expect([whisper.phase, whisper.hero.stamina, whisper.hero.spirit]).toEqual(["roundEnd", 8, 8]);
    const tentacles = onHit(4, 431, "Crushing Tentacles");
    S.advance(tentacles, d6);
    expect(tentacles.phase).toBe("roundEnd");
    expect(tentacles.hero.health).toBe(20);
});

test("Break the Cycle accepts Diviner’s chosen Will rerolls and Echo of Knowing, with gear barred", () => {
    const character = { ...S.createHero(), will: 4, passives: ["Glyph: Diviner", "Echo of Knowing"],
        inventory: [inventory.find(item => item.name === "JADE PETALS")] };
    const opponent = enemy(4, 281);
    const fight = loaded(opponent, character);
    fight.phase = "enemySelect";
    fight.enemyPhase = 1;
    fight.cursor = 3;
    const values = [0, 0.5];
    const rolled = S.transition(S.timeline(fight), "Break the Cycle", state => S.advance(state, () => values.shift()));
    expect(rolled.present.heroRollReview).toMatchObject({ challenge: { target: 13, attribute: "will" }, result: { dice: [1, 4], total: 9 } });
    expect(rolled.present.heroRollReview.challenge.options.map(option => option.id)).toEqual(["echo", "diviner"]);
    const rerolled = S.transition(rolled, "Diviner", state => S.helpHeroEffectChallenge(state, "diviner", [0], d6));
    expect(rerolled.present.heroRollReview.result.total).toBe(14);
    expect(rerolled.present.heroRollReview.challenge.options.map(option => option.id)).toEqual(["echo"]);
    const noDraw = () => { throw Error("Unexpected extra die"); };
    const succeeds = S.transition(rerolled, "Accept", state => S.acceptHeroEffectRoll(state, noDraw));
    expect([succeeds.present.enemyPhase, succeeds.present.hero.counters.curse]).toEqual([0, 0]);
    expect(succeeds.present.echoKnowingUsed).toBeUndefined();
    const automatic = S.transition(rolled, "Echo", state => S.helpHeroEffectChallenge(state, "echo"));
    const echoed = S.transition(automatic, "Accept", state => S.acceptHeroEffectRoll(state, noDraw));
    expect([echoed.present.enemyPhase, echoed.present.echoKnowingUsed]).toEqual([0, true]);
    expect(S.undo(echoed).present).toEqual(automatic.present);
    expect(S.redo(S.undo(echoed)).present).toEqual(echoed.present);
    const failed = S.transition(rolled, "Accept failure", state => S.acceptHeroEffectRoll(state, noDraw));
    expect([failed.present.enemyPhase, failed.present.hero.counters.curse]).toEqual([1, 2]);
});

test("Maddened Flurry offers the printed Agility challenge before adding damage", () => {
    const character = { ...S.createHero(), agility: 2, passives: ["Shadow Luck"] };
    const fight = S.start(character, enemy(2, 499), [null, null], ["dark"]);
    S.advance(fight, d1);
    S.advance(fight, () => 0.55);
    expect(S.currentAttack(fight).name).toContain("Maddened Flurry");
    S.defend(fight, "take");
    const faces = [0, 0.2];
    S.advance(fight, () => faces.shift());
    expect(fight.heroRollReview.challenge).toMatchObject({ target: 9, attribute: "agility" });
    S.changeHeroEffectDie(fight, "shadowLuck", 0);
    expect(S.acceptHeroEffectRoll(fight, d1)).toMatchObject({ packets: [6], after: 14 });
});

test("Only Beyond the Grave can replace a die used to select an enemy attack", () => {
    const character = { ...S.createHero(), passives: ["Beyond the Grave", "Shadow Luck"] };
    const fight = S.start(character, enemy(2, 499), [null, null], ["dark"]);
    S.advance(fight, d1);
    const rolled = S.transition(S.timeline(fight), "Roll attack", state => S.advance(state, d1));
    expect(rolled.present.attackIndex).toBeNull();
    expect(rolled.present.heroRollReview).toMatchObject({ label: "Enemy attack selection", result: { dice: [1] },
        options: [{ id: "beyondTheGrave", indices: [0] }] });
    expect(rolled.present.heroRollReview.options).toHaveLength(1);
    const changed = S.transition(rolled, "Beyond the Grave", state => S.changeHeroEffectDie(state, "beyondTheGrave", 0));
    const resolved = S.transition(changed, "Accept attack", state => S.acceptHeroEffectRoll(state, () => { throw Error("Unexpected extra roll"); }));
    expect(S.currentAttack(resolved.present).name).toBe("Pistol Shot");
    expect(resolved.present.usages.beyondTheGrave.count).toBe(1);
    expect(S.undo(resolved).present).toEqual(changed.present);
    expect(S.redo(S.undo(resolved)).present).toEqual(resolved.present);
});

test("A carried challenge item can prevent Crushing Tentacles’ damage and spends only one charge", () => {
    const figurine = inventory.find(item => item.name === "OBSIDIAN FIGURINE");
    const character = { ...S.createHero(), inventory: [figurine], passives: ["Glyph: Diviner"] };
    const fight = onHit(4, 431, "Crushing Tentacles", character);
    const rolled = S.transition(S.timeline(fight), "Might challenge", state => S.advance(state, d1));
    expect(rolled.present.heroRollReview.challenge.options.map(option => option.id)).toEqual(["item:0"]);
    const used = S.transition(rolled, "Use figurine", state => S.helpHeroEffectChallenge(state, "item:0"));
    expect(used.present.supplies.inventory[0].uses).toBe(figurine.uses);
    const resolved = S.transition(used, "Accept", state => S.acceptHeroEffectRoll(state, d1));
    expect([resolved.present.hero.health, resolved.present.phase]).toEqual([20, "roundEnd"]);
    expect(resolved.present.supplies.inventory[0].uses).toBe(figurine.uses - 1);
    expect(resolved.present.supplyUsed.inventory).toBe(1);
    expect(S.undo(resolved).present).toEqual(used.present);
    expect(S.redo(S.undo(resolved)).present).toEqual(resolved.present);
});

test("Tezcahua restores only inventory and codex charges spent in this fight after an outside gear edit", () => {
    const mushrooms = { ...inventory.find(item => item.name === "DRIED MUSHROOMS"), uses: 1 };
    const figurine = inventory.find(item => item.name === "OBSIDIAN FIGURINE");
    const bark = { ...codices.find(item => item.name === "ROTTED BARK"), uses: 1 };
    const character = { ...S.createHero(), health: 4, inventory: [mushrooms, figurine], codices: [bark] };
    const fight = S.start(character, enemy(3, 355), [null, null], ["earth"]);
    S.advance(fight, d1);
    S.advance(fight, d1);
    const stored = S.transition(S.timeline(fight), "Use inventory and codex", state => {
        S.useSupply(state, "inventory", 0, d1);
        S.useSupply(state, "codices", 0, d1);
    });
    expect(stored.present.supplies.inventory).toEqual([figurine]);
    expect(stored.present.supplies.codices).toEqual([]);
    const external = { ...character, inventory: [], codices: [] };
    const restored = S.restoreClearedCombat(S.clearCombat(stored), external);
    expect(restored.present.supplies.inventory).toEqual([]);
    const defeated = S.transition(restored, "Defeat", state => {
        S.defend(state, "take");
        S.advance(state, d1);
        S.advance(state, d1);
    });
    expect(defeated.present.outcome).toBe("Defeat");
    expect(defeated.present.supplies.inventory).toEqual([mushrooms]);
    expect(defeated.present.supplies.codices).toEqual([bark]);
    expect(S.undo(defeated).present.supplies.inventory).toEqual([]);
    expect(S.redo(S.undo(defeated)).present.supplies.inventory).toEqual([mushrooms]);
});

test("Soul Burn reviews the hero’s reflection check and resulting damage separately", () => {
    const hero = { ...S.createHero(), special: ["Smoked Mirror"], passives: ["Shadow Luck"] };
    const opponent = enemy(3, 127);
    const fight = S.start(hero, opponent, [null, null], ["dark"]);
    fight.attackIndex = 2;
    fight.phase = "defend";
    S.defend(fight, "take");
    S.advance(fight, d1);
    expect(fight.heroRollReview.label).toBe("Soul Burn reflection");
    S.changeHeroEffectDie(fight, "shadowLuck", 0);
    const damage = [0, 0.99];
    S.acceptHeroEffectRoll(fight, () => damage.shift());
    expect(fight.heroRollReview.label).toBe("Soul Burn reflected damage");
    S.changeHeroEffectDie(fight, "shadowLuck", 0);
    S.acceptHeroEffectRoll(fight, d1);
    expect(fight.hero.health).toBe(20);
    expect(fight.enemy.health).toBe(opponent.health - 9);
    expect(fight.usages.shadowLuck.count).toBe(2);
});

test("Crushing Grip rolls eight dice and sums just the 1s and 2s", () => {
    const fight = onHit(3, 423, "Crushing Grip");
    const faces = [0, .2, .4, .6, .8, .9, .9, .9];
    S.advance(fight, () => faces.shift());
    expect(S.advance(fight)).toMatchObject({ packets: [3], bypass: true, after: 17 });
});

test("persistent codices retain the card and reset their use restriction after the fight", () => {
    const hero = S.createHero();
    hero.codices.push(codices.find(item => item.name === "OBSIDIAN VERSE"));
    const opponent = enemy(1, 74);
    const fight = S.start(hero, opponent, [null, null], ["earth"]);
    fight.cursor = 1;
    S.advance(fight);
    S.advance(fight);
    const previous = S.timeline(fight);
    const cast = S.transition(previous, "Gnawing Hands", state => S.useSupply(state, "codices", 0));
    expect(cast.present.hero.spirit).toBe(7);
    expect(cast.present.response).toBe("parry");
    expect(cast.present.enemy.counters.bleed).toBe(1);
    expect(cast.present.supplies.codices).toHaveLength(1);
    cast.present.round++;
    cast.present.phase = "defend";
    expect(() => S.useSupply(cast.present, "codices", 0)).toThrow("once per fight");
    expect(S.undo(cast).present.usages).toEqual({});
    const newFight = S.start(hero, opponent, [null, null], ["earth"]);
    newFight.attackIndex = 1;
    newFight.phase = "defend";
    expect(S.useSupply(newFight, "codices", 0)).toBe(true);
});

test("Frog-spit Leather pays Spirit, consumes a use and rolls an automatic poison hit", () => {
    const hero = S.createHero();
    hero.codices.push(codices.find(item => item.name === "FROG-SPIT LEATHER"));
    const fight = S.start(hero, enemy(1, 74), [null, null], ["earth"]);
    fight.phase = "attack";
    S.useSupply(fight, "codices", 0);
    expect(fight.hero.spirit).toBe(8);
    expect(fight.phase).toBe("heroDamage");
    expect(fight.supplies.codices[0].uses).toBe(2);
    S.advance(fight, d6);
    expect(S.advance(fight)).toMatchObject({ packets: [6], bypass: true });
    expect(fight.enemy.counters.venom).toBe(2);
});

test("Uplift hits automatically, spends Spirit and restores Stamina", () => {
    const weapon = weapons.find(item => item.name === "HALE SONNET");
    const fight = S.start(S.createHero(), enemy(1, 74), [weapon, null], weapon.actions.find(action => action.name === "UPLIFT").elements);
    fight.phase = "attack";
    const uplift = S.supportedActions(fight).find(action => action.name === "UPLIFT");
    S.strike(fight, uplift);
    expect(fight.phase).toBe("heroDamage");
    expect(fight.hero.spirit).toBe(9);
    S.advance(fight, d1);
    expect(S.advance(fight)).toMatchObject({ bypass: true });
    S.advance(fight);
    expect(fight.hero.stamina).toBe(14);
});

test("Solar Flare requires two evades and pays the cost of each separately", () => {
    const fight = onHit(2, 492, "Solar Flare");
    expect(S.currentAttack(fight).evadeChecks).toEqual([7, 7]);
    Object.assign(fight, { phase: "defend", response: null, hit: false, freeEvades: 1 });
    let history = S.timeline(fight);
    history = S.transition(history, "First evade", state => S.defend(state, "evade"));
    history = S.advanceActionRolls(history, d6);
    expect([history.present.phase, history.present.freeEvades, history.present.hero.stamina, history.present.hero.spirit])
        .toEqual(["defend", 0, 10, 10]);
    history = S.transition(history, "Second evade", state => S.defend(state, "evade"));
    history = S.advanceActionRolls(history, d1);
    expect([history.present.phase, history.present.hero.stamina, history.present.hero.spirit]).toEqual(["enemyDamage", 9, 9]);
    expect(S.advance(S.copy(history.present))).toMatchObject({ packets: [10], after: 10 });
    const beforeSecond = S.undo(S.undo(history)).present;
    expect([beforeSecond.phase, beforeSecond.evadeChecksMade, beforeSecond.hero.stamina]).toEqual(["defend", 1, 10]);
    const both = S.advanceActionRolls(S.transition(S.timeline(beforeSecond), "Second evade",
        state => S.defend(state, "evade")), d6);
    expect(both.present.hero.health).toBe(20);
    expect(both.present.hit).toBe(false);
});

test("Charmer rerolls selected dice twice per combat and undo restores the prior roll and charge", () => {
    const hero = S.createHero();
    hero.special.push("Snake-charmer’s Flute");
    const fight = loaded(enemy(1, 495), hero);
    const parry = state => {
        state.attackIndex = state.enemy.actions.findIndex(attack => attack.parry != null);
        state.phase = "defend";
        S.defend(state, "parry");
        S.advance(state, d1);
    };
    parry(fight);
    expect(fight.phase).toBe("reviewRoll");
    const twice = S.transition(S.timeline(fight), "Charmer", state => S.rerollDice(state, [1], d6));
    expect(twice.present.lastRoll.dice).toEqual([1, 6]);
    expect(twice.present.usages.charmer.count).toBe(1);
    const restored = S.undo(twice).present;
    expect(restored.lastRoll.dice).toEqual([1, 1]);
    expect(restored.usages.charmer).toBeUndefined();
    const spent = twice.present;
    parry(spent);
    S.rerollDice(spent, [0, 1], d6);
    expect(spent.usages.charmer.count).toBe(2);
    parry(spent);
    expect(spent.phase).not.toBe("reviewRoll");
});

test("Nature’s Dance accepts any selected evade dice once for each check", () => {
    const hero = S.createHero();
    hero.special.push("Snake-charmer’s Flute");
    const fight = loaded(enemy(3, 507), hero);
    fight.attackIndex = 0;
    fight.phase = "defend";
    S.defend(fight, "evade");
    S.advance(fight, d1);
    expect(fight.rollReview.offer.name).toBe("Nature’s Dance");
    S.rerollDice(fight, [0, 1], d6);
    expect(fight.lastRoll.dice).toEqual([6, 6]);
    expect(fight.hit).toBe(false);
    expect(() => S.rerollDice(fight, [1], d6)).toThrow();
    fight.phase = "defend";
    S.defend(fight, "evade");
    S.advance(fight, d1);
    expect(fight.phase).toBe("reviewRoll");
});

test("Spanish war-suit applies its stat block, blocks other abilities and restores the hero when broken", () => {
    const hero = S.createHero();
    Object.assign(hero, { health: 11, armour: 2, agility: 3 });
    const fight = S.start(hero, enemy(4, 419), [null, null], [], null, [], { warSuit: true });
    expect(fight.hero).toMatchObject({ health: 12, maxHealth: 12, armour: 4, agility: 4, might: 6 });
    expect(S.canInvoke(fight)).toBe(false);
    expect(S.supportedActions(fight).map(attack => attack.name)).toEqual(["War-suit strike"]);
    expect(() => S.useSupply(fight, "inventory", 0)).toThrow("war-suit");
    S.addCounters(fight, "hero", "frost", 6);
    expect(fight.hero.counters.frost).toBe(0);
    fight.phase = "attack";
    S.strike(fight, S.supportedActions(fight)[0]);
    S.advance(fight, d6);
    S.advance(fight, d1);
    expect(fight.lastRoll.total).toBe(4);
    expect(fight.hero.stamina).toBe(10);
    let history = S.timeline(fight);
    history = S.transition(history, "Destroy war-suit", state => S.damage(state, "hero", 14, true));
    expect(history.present.pending[0].kind).toBe("exitWarSuit");
    history = S.transition(history, "Leave war-suit", S.advance);
    expect(history.present.hero).toMatchObject({ health: 11, armour: 2, agility: 3, might: 2 });
    expect(history.present.warSuit).toBeUndefined();
    expect(S.undo(history).present.warSuit).toBeDefined();
});

test("Citalli’s sixth spray lights the effigy and the new move repeats", () => {
    const fight = loaded(enemy(4, 133));
    for (let count = 0; count < 6; count++) {
        fight.phase = "roundEnd";
        fight.attackIndex = 2;
        S.advance(fight, d1);
    }
    expect(fight.enemy.ignited).toBe(true);
    for (let count = 0; count < 2; count++) {
        fight.phase = "enemySelect";
        S.advance(fight);
        expect(S.currentAttack(fight).name).toContain("Effigy of Flame");
        fight.phase = "roundEnd";
        S.advance(fight, d1);
    }
    expect(fight.enemy.health).toBe(114);
});

test("Skin Work consumes one skin at each threshold before status effects apply", () => {
    const fight = loaded(enemy(3, 498));
    for (const status of ["bleed", "lightning", "frost", "venom", "bleed"]) {
        S.addCounters(fight, "enemy", status, 6);
        S.advance(fight);
    }
    expect(fight.enemy.health).toBe(94);
    expect(fight.enemy.skins).toBe(0);
    expect(fight.enemy.armour).toBe(0);
    expect(fight.enemy.conditions.venom).toBeUndefined();
});

test("encounter outcomes preserve explicit retries and direct defeat instructions", () => {
    expect(enemy(2, 180).resolution.retries).toBe(2);
    expect(enemy(3, 291).resolution).toMatchObject({ retries: 0, defeat: "If you are defeated, turn to 114." });
});

test("Cracking the Carapace lets the player choose whether to lower armour", () => {
    const fight = loaded(enemy(2, 30));
    S.damage(fight, "enemy", 1, true);
    fight.phase = "roundEnd";
    S.advance(fight);
    const before = fight.enemy.armour;
    const history = S.timeline(fight);
    const kept = S.transition(history, "Keep armour", state => S.chooseCarapace(state, false));
    const lowered = S.transition(history, "Lower armour", state => S.chooseCarapace(state, true));
    expect(kept.present.enemy.armour).toBe(before);
    expect(lowered.present.enemy.armour).toBe(before - 1);
    expect(S.undo(lowered).present.pending[0].kind).toBe("carapace");
});

test("Breath of Silence lets the player remove any two opponent counters", () => {
    const fight = onHit(2, 232, "Breath of Silence");
    S.addCounters(fight, "enemy", "bleed", 3);
    S.addCounters(fight, "enemy", "frost", 1);
    S.advance(fight, d1);
    expect(fight.pending[0]).toMatchObject({ kind: "cleanseEnemy", remaining: 2 });
    S.removeEnemyCounter(fight, "frost");
    S.removeEnemyCounter(fight, "bleed");
    expect(fight.enemy.counters).toMatchObject({ bleed: 2, frost: 0 });
    expect(fight.pending).toEqual([]);
});

for (const entry of [297, 483]) {
    test("Unravelling Darkness adds attachment on failure only at §" + entry, () => {
        const fight = loaded(enemy(2, entry));
        S.damage(fight, "enemy", 85 - 19, true);
        expect(fight.pending.map(effect => effect.limit)).toEqual([40, 20]);
        let history = S.timeline(fight);
        history = S.transition(history, "Will challenge at 40", state => S.advance(state, d1));
        history = S.transition(history, "Will challenge at 20", state => S.advance(state, d6));
        expect(history.present.attachment).toBe(1);
        expect(S.undo(S.undo(history)).present.attachment).toBe(0);
        S.damage(history.present, "enemy", 1, true);
        expect(history.present.pending).toEqual([]);
    });
}

test("Perilous Pruning uses the weakened Corpse Crown table", () => {
    const crown = enemy(2, 297);
    expect(crown.armour).toBe(1);
    expect(crown.actions[0]).toMatchObject({ name: "Lashing Limbs", evade: 6, damage: "5" });
});

test("Blood Hunter requires Espada de Dios and forbids other weapons and items", () => {
    const opponent = enemy(2, 68);
    expect(() => S.start(S.createHero(), opponent, [null, null], [])).toThrow("Espada de Dios");
    const fight = loaded(opponent);
    fight.phase = "defend";
    expect(() => S.useSupply(fight, "inventory", 0)).toThrow("encounter");
    expect(S.supportedActions(fight).map(action => action.name)).toEqual(["SLASHING EDGE", "FAITHFUL GUARD"]);
});

test("ranged adversary ends in defeat when the last shot leaves the opponent alive", () => {
    const opponent = enemy(4, 369);
    expect(() => S.start(S.createHero(), opponent, [null, null], [])).toThrow("ranged weapon");
    const fight = loaded(opponent);
    Object.assign(fight, { phase: "roundEnd", ammo: 0 });
    S.advance(fight);
    expect(fight.outcome).toBe("Defeat");
    expect(fight.enemy.health).toBeGreaterThan(0);
});

test("song reroll charges count individual selected dice", () => {
    const hero = S.createHero();
    hero.special.push("Snake-charmer’s Flute");
    const fight = loaded(enemy(3, 127), hero);
    const rollAttack = () => {
        fight.phase = "attack";
        S.strike(fight, { name: "Strike", cost: 0, attribute: "might", dice: "1d6" });
        S.advance(fight, d1);
    };
    rollAttack();
    expect(fight.rollReview.offer.name).toBe("A Song of Fire");
    S.rerollDice(fight, [0, 1], d6);
    rollAttack();
    expect(fight.rollReview.offer.remaining).toBe(1);
    expect(() => S.rerollDice(fight, [0, 1], d6)).toThrow();
    S.rerollDice(fight, [1], d6);
    rollAttack();
    expect(fight.phase).not.toBe("reviewRoll");
});

test("Mire Dancer and Sharp Mind offer only the printed die faces", () => {
    const hero = S.createHero();
    hero.special.push("Silent Waders");
    const fights = [loaded(enemy(4, 443), hero), S.start(hero, enemy(3, 498), [null, null], [], null, [], { stingroot: true })];
    for (const [index, fight] of fights.entries()) {
        fight.attackIndex = 0;
        fight.phase = "defend";
        S.defend(fight, "evade");
        const rolls = [d1(), d6()];
        S.advance(fight, () => rolls.shift());
        expect(fight.rollReview.offer.maxFace).toBe(index + 1);
        expect(() => S.rerollDice(fight, [1], d6)).toThrow();
        S.rerollDice(fight, [0], d6);
        expect(fight.lastRoll.dice).toEqual([6, 6]);
    }
});

test("a printed health threshold ends Moctezuma’s fight before zero", () => {
    const opponent = enemy(4, 443);
    expect(opponent.resolution.stopHealth).toBe(10);
    const fight = loaded(opponent);
    S.damage(fight, "enemy", 190, true);
    expect(S.combatEnded(fight)).toBe(true);
    S.advance(fight);
    expect(fight.outcome).toBe("Victory");
});

for (const opponent of encounters) {
    for (const [index, attack] of opponent.actions.entries()) {
        test(`Book ${opponent.book} §${opponent.entry} ${opponent.name} / ${attack.name} resolves its attack row`, () => {
            const fight = loaded({ ...opponent, health: opponent.health || 30 }, { ...S.createHero(), health: 100 });
            fight.attackIndex = index;
            fight.phase = "enemyDamage";
            fight.hit = true;
            const spec = S.enemyDamageSpec(fight);
            const openings = ["Slow Recovery (*)", "Bestial Cry (*)", "Break the Cycle (***)"];
            if (openings.includes(attack.name)) {
                fight.phase = "enemySelect";
                fight.enemyPhase = opponent.phases.length - 1;
                fight.cursor = index - opponent.phases.at(-1);
                S.advance(fight, d6);
                expect(fight.phase).toBe("afterDefence");
            } else {
                expect(spec.type).not.toBe("manual");
                S.advance(fight, d1);
                if (fight.phase === "applyEnemyDamage") S.advance(fight, d1);
                expect(["afterDefence", "roundEnd"]).toContain(fight.phase);
                expect(fight.hero.health).toBeGreaterThanOrEqual(0);
            }
        });
    }
}
