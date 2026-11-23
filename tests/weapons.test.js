import { expect, test } from "bun:test";
import "../app/src/main/assets/catalog.js";
import "../app/src/main/assets/engine.js";

const S = globalThis.Sunfall;
const { abilities, encounters, weapons } = globalThis.sunfallCatalog;
// One row per narrative TYPE card in the four supplied PDFs. One-based PDF page numbers.
const printedCards = `1|15|12|GNARLY SHIELD|SHIELD
1|17|20|PALE NEEDLE|SPEAR
1|39|88|BONE SPLINTER|DAGGER
1|43|103|HEART SEEKER|DAGGER
1|44|104|WOLFEN TOOTH|DAGGER
1|47|114|PRIEST’S INCISOR|DAGGER
1|48|117|CHIMING STAFF|STAFF
1|54|136|BONE GRAVE|CLUB
1|66|175|RIME SPEAR|SPEAR
1|70|188|CUETZPAL SPINE|SPEAR
1|70|189|MAW JAW|CLUB
1|74|201|SCALED SHIELD|SHIELD
1|86|233|CORAL’S MERCY|DAGGER
1|105|291|SCARLET GUARD|SHIELD
1|106|292|BONE SPEAR|SPEAR
1|107|294|LUNAR DANCE|DAGGER
1|107|294|NEW MOON|SHIELD
1|110|302|XIUH’S FANG|WAND
1|117|323|SUN SPEAR|SPEAR
1|141|394|SCALED SHIELD|SHIELD
1|141|394|BLOOD HARVEST|SCYTHE
1|143|402|TITAN’S WARHEAD|SPEAR
1|145|406|THUNDER CRY|SPEAR
1|163|463|SHATTERED MALICE|CLUB
1|163|463|MIDNIGHT EDGE|DAGGER
1|173|490|WINDBLOWN OBSIDIAN|SHIELD
1|173|490|HALE SONNET|GREAT BLADE
1|178|502|WYRM PRONG|SPEAR
2|25|68|ESPADA DE DIOS|SWORD
2|26|69|CHOTRIXIA STINGER|DAGGER
2|28|77|PAVISE BUCKLER|SHIELD
2|28|77|VIBORA NEGRA|PISTOL
2|35|98|THE WHISPER|DAGGER
2|38|107|LION’S LEAP|SWORD
2|38|107|JAGUAR’S FALL|SWORD
2|54|153|TIDEBOUND MERCY|SWORD
2|75|209|STAR OF THE AGES|STAFF
2|75|210|SILENT GRIEVANCE|SWORD
2|75|210|BLOOD MOON BRIDE|SWORD
2|85|235|HUNTER’S PRIDE|SPEAR
2|89|250|HOWLING GUARD|SHIELD
2|92|257|WIND GLAIVE|SPEAR
2|92|259|ESPADA DEL ALBA|SWORD
2|93|263|MARTILLO DE SANGRE|CLUB
2|93|263|LAMENTO|SWORD
2|98|279|BITTER SPITE|DAGGER
2|111|314|VEIL PIERCER|SWORD
2|122|343|RED OATH|GREAT BLADE
2|138|388|HOWLING GUARD|SHIELD
2|139|390|UNTAMED BULWARK|SHIELD
2|147|409|SANGUINE SHIV|DAGGER
2|147|409|STAFF OF LAMENT|STAFF
2|155|431|AEGIS OF MU|SHIELD
2|155|431|DRIFTWOOD STAVE|STAFF
2|157|437|CHALCHU’S SORROW|WAND
2|169|470|SERPENT’S TIDE|SWORD
2|169|470|ANCIENT WHISPERS|SHIELD
2|170|473|FRIGID EDGE|GREAT BLADE
2|180|497|EYE SAW|GREAT BLADE
3|27|74|HUNTER’S SIGHT|BOW (RANGED)
3|29|80|TAXCALAN STONE|SHIELD
3|29|81|SILENT KILLERS|DARTS (RANGED)
3|52|144|HAND OF THE FALSE SUN|GREAT BLADE
3|54|149|PELIAN SPEAR|SPEAR
3|75|207|GRIEVOUS SPAN|BOW (RANGED)
3|96|268|SCORNFUL YIELD|SCYTHE
3|100|283|TWIN FANGS|BLOW PIPE (RANGED)
3|131|367|WOVEN BLOOD|STAFF
3|135|380|LIGHTNING ROD|STAFF
3|149|417|TORCHBEARER|STAFF
3|149|418|FESTIVAL FLAYER|SWORD
3|153|426|MONKEY SAY|FIST WEAPON
3|153|426|MONKEY DO|FIST WEAPON
3|155|436|ACALAN’S LEG|CLUB
3|155|436|ABDOMEN STINGERS|DARTS (RANGED)
3|158|443|CRADLE CLAW|SWORD
3|163|457|BRINE HOOK|DAGGER
3|167|468|SPLINTERED SONG|SWORD
3|170|475|APOCALYPTO|GREAT CLUB
3|187|510|OUTER LIMITS|SWORD
3|191|521|ESPADA ROTA|SWORD
3|191|521|GOURD SHARD|DAGGER
3|194|527|BLOODFANG CANE|STAFF
4|16|37|CEMICAN|DAGGER
4|32|80|OBSIDIAN KNUCKLES|FIST WEAPON
4|40|100|BLOOD PETALS|DARTS (RANGED)
4|41|102|TANGLEBOW|BOW (RANGED)
4|45|112|IMPALING GORE|SPEAR
4|67|165|VERDANT BULWARK|SHIELD
4|73|180|AVARICE HOARD|SHIELD
4|85|209|DARK CRYSTAL|DAGGER
4|93|229|LEADER OF THE PACK|PISTOL
4|136|331|HORIZON’S END|SHIELD
4|157|385|SANGUINE GRASP|STAFF
4|162|400|CRACKED DARKSTONE|SHIELD
4|167|410|GOLDEN QUILL|SWORD
4|168|412|NIGHTSHADE FEATHER|DAGGER
4|176|429|RECKONING|SWORD
4|176|429|HUEMAC’S WRATH|SHIELD
4|190|455|RAPTOR’S THUNDER|SPEAR`.split("\n").map(row => {
    const [book, page, entry, name, kind] = row.split("|");
    return { book: Number(book), page: Number(page), entry: Number(entry), name, kind };
});

const opponent = encounters.find(enemy => enemy.book === 1 && enemy.entry === 96);
const melee = weapons.find(card => card.name === "HEART SEEKER");
const high = () => .999;
const hero = () => ({ ...S.createHero(), might: 6, agility: 6, will: 6 });
const keyOf = ({ book, page, name }) => [book, page, name].join("/");
const byCard = new Map(weapons.map(card => [keyOf(card), card]));
const placeholders = new Set(["(+ WEAPON ABILITY)"]);

function openRound(fight) {
    if (fight.phase === "nextRound") S.advance(fight, high);
    S.advance(fight, high);
    S.advance(fight, high);
    expect(fight.phase).toBe("defend");
}

function readyAttack(card, elements = []) {
    const fight = S.start(hero(), opponent, [card, null], elements);
    openRound(fight);
    S.defend(fight, fight.ranged ? "evade" : "parry");
    S.advance(fight, high);
    while (fight.pending[0]?.kind === "strikeChoice" && fight.pending[0].optional) S.chooseStrikeEffect(fight, "skip");
    S.advance(fight, high);
    expect(fight.phase).toBe("attack");
    return fight;
}

function completeAttack(fight, action) {
    S.strike(fight, action);
    if (fight.phase === "attackRoll") S.advance(fight, high);
    expect(fight.phase).toBe("heroDamage");
    S.advance(fight, high);
    expect(fight.phase).toBe("applyHeroDamage");
    return S.advance(fight, high);
}

function manualBaseAction(card, action) {
    if (!action.dice) return null;
    const source = S.findAbility(abilities, action.name, card);
    const ranged = card.kind.includes("(RANGED)");
    const attribute = /\bmake an attack roll using (might|will)\b/i.exec(source?.text ?? "")?.[1]?.toLowerCase();
    if (!attribute && !ranged) return null;
    const costs = {};
    if (!ranged) for (const [, amount, resource] of (source?.cost ?? "").matchAll(/(\d+) (stamina|spirit|health)\b/g)) {
        costs[resource] = (costs[resource] ?? 0) + Number(amount);
    }
    return { name: action.name, dice: action.dice, elements: action.elements, costs, ranged, attribute,
        resource: attribute === "will" ? "spirit" : "stamina", weapon: true, bypass: ranged || /ignoring armour/i.test(source?.text ?? "") };
}

function freeEvade(card, elements = []) {
    const fight = S.start(hero(), opponent, [card, null], elements);
    openRound(fight);
    S.defend(fight, "evade");
    S.advance(fight, high);
    expect(fight.freeEvade).toBe(true);
    expect(fight.hit).toBe(false);
    return fight;
}

const gearAbilityCases = {
    "PERSISTENCE": { id: "persistence", spirit: 2 },
    "SACRIFICE": { id: "sacrifice", health: -2, spirit: 3 },
    "SEEING RED": { id: "seeingRed", armour: 2, counters: { bleed: 2 } },
    "BARK SHIELD": { id: "barkShield", elements: ["earth"], spirit: -3, armour: 4, counters: { bleed: 2 } },
    "CLEANSING RAIN": { id: "cleansingRain", elements: ["water"], spirit: -2, health: 4, counters: { drenched: 3 } },
    "WIND RUSH": { id: "windRush", elements: ["wind"], spirit: -2, evade: true, damage: 6 },
    "WAR CRY": { id: "warCry", attack: true, spirit: -1, stamina: 2 },
    "CREMATE": { id: "cremate", elements: ["fire"], spirit: -4, execute: true, damage: 8 },
    "FALLEN HALO": { id: "fallenHalo", healthAt: 10, elements: ["dark"], spirit: -5, absorb: 4 },
    "RIPPLE GUARD": { id: "rippleGuard", elements: ["water"], spirit: -4, incoming: 3 },
    "TURTLE": { id: "turtle", staminaAt: 0, incoming: 0 },
    "ROCK TURTLE": { id: "rockTurtle", staminaAt: 0, elements: ["earth"], incoming: 0 },
    "ENTANGLE": { id: "entangle", elements: ["water"], incoming: 0, damage: 3 },
    "SORCEROUS DEFENCE": { id: "sorcerousDefence", incoming: 0, damage: 6 },
    "WEEPING VEIL": { id: "weepingVeil", elements: ["water"], incoming: 0, sodden: true, damage: 9, stamina: 2, spirit: 2 },
    "BEDAZZLED": { id: "bedazzled", spirit: -3, incoming: 0, skip: true },
    "TOMB LIGHT": { id: "tombLight", incoming: 0, counters: { frost: 1 }, nextParry: true },
};

function exerciseGearAbility(card, ability) {
    const loadout = card.kind === "SHIELD" ? [melee, card] : [card];
    const fight = S.start({ ...hero(), health: ability.healthAt ?? 20, stamina: ability.staminaAt ?? 10 },
        opponent, loadout, ability.elements ?? []);
    if (ability.execute) fight.enemy.health = 8;
    if (ability.sodden) {
        S.addCounters(fight, "enemy", "drenched", 6);
        S.advance(fight);
    }
    openRound(fight);
    if (ability.incoming != null) S.defend(fight, "take");
    if (ability.attack) {
        S.defend(fight, "parry");
        S.advance(fight, high);
        S.advance(fight, high);
    }
    const before = S.copy(fight);
    const history = S.transition(S.timeline(fight), ability.id, state => S.useGearAbility(state, ability.id, high));
    const applied = history.present;
    const heartwood = card.name === "VERDANT BULWARK" && ability.id === "barkShield" ? 1 : 0;
    expect(applied.hero.spirit).toBe(before.hero.spirit + (ability.spirit ?? 0) + heartwood);
    expect(applied.hero.stamina).toBe(before.hero.stamina + (ability.stamina ?? 0));
    // Gale Guardian reflects the first actual damage packet back to the hero.
    expect(applied.hero.health).toBe(before.hero.health + (ability.health ?? 0) - (ability.damage && !ability.evade ? 1 : 0));
    expect(S.effectiveArmour(applied, "hero")).toBe(S.effectiveArmour(before, "hero") + (ability.armour ?? 0));
    expect(applied.enemy.counters).toMatchObject(ability.counters ?? {});
    expect(S.undo(history).present).toEqual(before);
    if (ability.evade) {
        S.defend(applied, "evade");
        let rolled = 0;
        S.advance(applied, () => rolled++ < 2 ? 0 : high());
        expect(applied.lastRoll.total).toBe(10);
        expect(applied.hit).toBe(false);
    }
    expect(applied.enemy.health).toBe(before.enemy.health - (ability.damage ?? 0));
    if (ability.incoming != null) expect(S.advance(applied, high).packets).toEqual([ability.incoming]);
    if (ability.skip) expect(applied.cursor).toBe(before.cursor + 1);
    if (ability.nextParry) expect(applied.defencePenalties).toContainEqual({ from: 2, through: 2, increase: -1, modes: ["parry"] });
    if (ability.absorb) {
        S.addCounters(applied, "hero", "bleed", 1);
        expect(applied.hero.counters.bleed).toBe(0);
        S.defend(applied, "take");
        const hit = S.advance(applied);
        expect(hit.before - hit.after).toBe(Math.max(0, 5 - hit.armour - ability.absorb));
    }
    if (ability.attack) {
        S.strike(applied, { name: "Basic Attack", cost: 1, resource: "stamina", attribute: "might", dice: "1d3" });
        S.advance(applied, () => 0);
        expect(applied.phase).toBe("heroDamage");
    }
}

const reactiveMoves = {
    "REPOSITION": card => {
        const fight = freeEvade(card, ["wind"]);
        S.reposition(fight);
        expect(fight.repositionedRound).toBe(1);
        expect([fight.hero.stamina, fight.hero.spirit]).toEqual([9, 9]);
    },
    "SAVAGE COUNTER": (card, action) => {
        const unblockable = encounters.find(enemy => enemy.book === 1 && enemy.entry === 74);
        const fight = S.start(hero(), unblockable, [card, null], action.elements);
        openRound(fight);
        const freeEvades = fight.freeEvades;
        S.useSavageCounter(fight);
        expect(fight.freeEvades).toBe(freeEvades - 1);
        expect(fight.phase).toBe("heroDamage");
        expect(fight.hero.health).toBe(20);
        S.advance(fight, high);
        expect(S.advance(fight, high).after).toBeLessThan(unblockable.health);
    },
    "SNAGGED": card => {
        const fight = S.start(hero(), opponent, [melee, card], []);
        openRound(fight);
        S.defend(fight, "parry");
        S.advance(fight, high);
        S.advance(fight, high);
        expect(fight.pending[0]?.ability.name).toBe("Snagged");
        S.advance(fight, high);
        expect(fight.attackModifier).toBe(2);
    },
    "CRIMSON SWIPE": card => {
        const fight = freeEvade(card);
        S.advance(fight, high);
        S.advance(fight, high);
        expect(fight.enemy.health).toBe(26);
        expect(fight.enemy.counters.bleed).toBe(1);
    },
    "DUAL WIELD": card => {
        const fighter = { ...hero(), talents: ["Dual Wielding"] };
        const fight = S.start(fighter, opponent, [melee, card], []);
        expect(S.equippedActions(fight)).toEqual([...melee.actions, ...card.actions]);
    },
    "PERFECT BLOCK": card => {
        const fight = S.start(hero(), opponent, [melee, card], []);
        openRound(fight);
        S.defend(fight, "parry");
        S.advance(fight, () => 0);
        S.chooseStrikeEffect(fight, "damage");
        expect(fight.enemy.health).toBe(27);
    },
    "STONE RIPPER": card => {
        const fight = freeEvade(card, ["earth"]);
        while (fight.pending.length) S.advance(fight, high);
        expect(fight.enemy.health).toBe(26);
        expect(fight.enemy.counters.venom).toBe(1);
    },
    "COLD DOMINION": card => {
        const fight = S.start({ ...hero(), stamina: 0 }, opponent, [card], ["water"]);
        S.advance(fight, high);
        expect(fight.enemy.counters.frost).toBe(1);
    },
    "HEARTWOOD": card => {
        const fight = S.start(hero(), opponent, [melee, card], []);
        S.invoke(fight, { name: "Invocation of Wind", elements: "wind" });
        expect(fight.elements).toEqual(["wind", "earth", "water"]);
    },
    "BLOOD MARK": card => {
        const fight = S.start(hero(), opponent, [card], []);
        S.addCounters(fight, "enemy", "bleed", 6);
        expect(S.advance(fight).after).toBe(21);
    },
    "IMMOVABLE MASS": card => {
        const fight = S.start(hero(), opponent, [melee, card], []);
        openRound(fight);
        expect(S.canDefend(fight, "evade")).toBe(false);
    },
    "WINNOW THE WEAK": card => {
        const fight = readyAttack(card, ["dark"]);
        S.addCounters(fight, "enemy", "bleed", 4);
        const move = S.supportedActions(fight).find(action => ["ARTERIAL SNARE", "OATH BREAKER"].includes(action.name));
        S.strike(fight, move);
        S.advance(fight, () => 0);
        expect(fight.rollReview.offer.id).toBe("winnowTheWeak");
        expect(fight.lastRoll.total).toBe(9 + (move.name === "ARTERIAL SNARE" ? -1 : 0));
        S.rerollDice(fight, [0], high);
        expect(fight.lastRoll.dice).toEqual([6, 1]);
        expect(fight.phase).toBe("heroDamage");
    },
    "SHIELD BASH": card => {
        const fight = S.start({ ...hero(), agility: 4 }, opponent, [melee, card], []);
        openRound(fight);
        S.defend(fight, "parry");
        S.advance(fight, () => 0);
        expect(fight.rollReview.offer.id).toBe("shieldBash");
        S.rerollDice(fight, [0, 1], high);
        expect(fight.hit).toBe(false);
        expect(fight.attackModifier).toBe(1);
    },
    "FALLING EDGE": card => {
        const fight = S.start({ ...hero(), agility: 4 }, opponent, [card], ["wind"]);
        openRound(fight);
        S.defend(fight, "evade");
        S.advance(fight, () => 0);
        S.chooseStrikeEffect(fight, "damage", high);
        expect(fight.enemy.health).toBe(25);
        expect(fight.enemy.counters.bleed).toBe(2);
    },
    "STONE BLOCK": card => {
        const fight = S.start(hero(), opponent, [melee, card], ["earth"]);
        openRound(fight);
        S.defend(fight, "parry");
        S.advance(fight, () => 0);
        S.chooseStrikeEffect(fight, "damage");
        expect(fight.enemy.health).toBe(25);
    },
    "STANCE BREAK": card => {
        const fight = S.start(hero(), opponent, [card], []);
        openRound(fight);
        S.defend(fight, "parry");
        S.advance(fight, high);
        S.chooseStrikeEffect(fight, "break");
        S.advance(fight, high);
        S.strike(fight, { name: "Basic Attack", attribute: "might", dice: "1d3" });
        S.advance(fight, high);
        expect(fight.lastRoll.total).toBe(20);
        expect(fight.hero.stamina).toBe(9);
    },
    "IRON REBOUND": card => {
        const fight = S.start({ ...hero(), agility: 4 }, opponent, [card], []);
        openRound(fight);
        S.defend(fight, "parry");
        S.advance(fight, () => 0);
        S.chooseStrikeEffect(fight, "rebound", high);
        expect(fight.enemy.health).toBe(25);
        expect(fight.hero.stamina).toBe(9);
        expect(fight.phase).toBe("enemyDamage");
    },
    "REBOUND": card => {
        const fight = S.start({ ...hero(), agility: 4 }, opponent, [card], ["wind"]);
        openRound(fight);
        S.defend(fight, "parry");
        S.advance(fight, () => 0);
        expect(S.reviewSuccessOptions(fight)[0]).toMatchObject({ name: "Rebound", cost: 2 });
        S.acceptWithAbility(fight, "rebound");
        expect(fight.hit).toBe(false);
        expect(fight.hero.stamina).toBe(8);
        expect(fight.usages.rebound.count).toBe(1);
    },
    "SPIRIT DRAIN": card => {
        const fight = S.start({ ...hero(), health: 11 }, opponent, [card], []);
        openRound(fight);
        S.defend(fight, "evade");
        S.advance(fight, high);
        while (fight.phase !== "nextRound") S.advance(fight, high);
        expect(fight.hero.health).toBe(10);
    },
    "GRAFTED FLESH": card => {
        const shield = weapons.find(item => item.name === "GNARLY SHIELD");
        expect(() => S.start({ ...hero(), might: 5 }, opponent, [card, shield], [])).toThrow("one-handed");
        expect(S.start(hero(), opponent, [card, shield], []).loadout[1]).toEqual(shield);
    }
};

test("the local PDFs' 100 printed weapon cards are all indexed by name, page and kind", () => {
    expect(weapons.map(keyOf).sort()).toEqual(printedCards.map(keyOf).sort());
    expect(printedCards.map(card => byCard.get(keyOf(card))?.kind)).toEqual(printedCards.map(card => card.kind));
});

for (const printed of printedCards) {
    const label = "Book " + printed.book + " PDF p" + printed.page + " · " + printed.name;
    test(label + " equips its printed weapon actions", () => {
        const card = byCard.get(keyOf(printed));
        expect(card).toMatchObject(printed);
        expect(card.hands).toBeOneOf([1, 2]);
        expect(card.actions.length).toBeGreaterThan(0);
        const fight = S.start(hero(), opponent, [card, null], []);
        expect(S.equippedActions(fight)).toEqual(card.actions);
        if (card.kind.includes("(RANGED)")) {
            expect(fight.ranged.name).toBe(card.name);
            expect(fight.ammo).toBeGreaterThan(0);
        } else {
            expect(fight.loadout[0].name).toBe(card.name);
            expect(S.effectiveArmour(fight, "hero")).toBe(card.armour);
        }
        if (card.kind === "SHIELD") {
            const guarded = S.start(hero(), opponent, [melee, card], []);
            expect(S.equippedActions(guarded)).toEqual([...melee.actions, ...card.actions]);
            const shieldArmour = melee.armour + card.armour;
            expect(S.effectiveArmour(guarded, "hero")).toBe(shieldArmour);
            openRound(guarded);
            S.defend(guarded, "take");
            expect(S.advance(guarded, high)).toMatchObject({ armour: shieldArmour, after: 20 - Math.max(0, 5 - shieldArmour) });
        }
    });

    const card = byCard.get(keyOf(printed));
    if (!card) continue;
    const supported = S.supportedActions(S.start(hero(), opponent, [card, null], []));
    for (const printedAction of card.actions) {
        const labelWithAction = label + " / " + printedAction.name;
        if (placeholders.has(printedAction.name)) continue;
        if (!supported.some(action => action.name === printedAction.name)) {
            const exercise = reactiveMoves[printedAction.name];
            if (gearAbilityCases[printedAction.name]) {
                test(labelWithAction + " changes combat through the equipment ability", () =>
                    exerciseGearAbility(card, gearAbilityCases[printedAction.name]));
            } else if (exercise) test(labelWithAction + " triggers in the printed context", () => exercise(card, printedAction));
            else if (printedAction.name === "SIDE SWIPE") test(labelWithAction + " deals 2 damage after a free evade", () => {
                const fight = freeEvade(card);
                S.advance(fight, high);
                while (fight.pending.length) S.advance(fight, high);
                expect(fight.enemy.health).toBe(26);
            });
            else {
                test.todo(labelWithAction + " resolves its printed effect");
                const manual = manualBaseAction(card, printedAction);
                if (manual) test(labelWithAction + " can use the manual base-strike path", () => {
                    const fight = readyAttack(card, manual.elements);
                    const ammo = fight.ammo;
                    const result = completeAttack(fight, manual);
                    expect(result.packets).toEqual([S.roll(printedAction.dice, high).total]);
                    if (manual.ranged) expect(fight.ammo).toBe(ammo - 1);
                });
            }
            continue;
        }
        test(labelWithAction + " resolves through the equipped combat path", () => {
            const printed = S.findAbility(abilities, printedAction.name, card);
            const required = /Requires (wind|fire|water|earth|dark) to be present/i.exec(printed?.text ?? "")?.[1];
            const elements = [...new Set([...printedAction.elements, ...(required ? [required.toLowerCase()] : [])])];
            const fight = readyAttack(card, elements);
            const action = S.supportedActions(fight).find(item => item.name === printedAction.name);
            if (printedAction.dice) expect(action.dice).toBe(printedAction.dice);
            for (const element of elements) {
                const blocked = readyAttack(card, elements.filter(value => value !== element));
                expect(() => S.strike(blocked, action)).toThrow("required elements");
            }
            const resources = { ...fight.hero };
            const ammo = fight.ammo;
            const result = completeAttack(fight, action);
            expect(result).toMatchObject({ kind: "damage", side: "enemy", before: opponent.health });
            if (["FIRE RAIN", "JAGUAR SLASH", "FLYING RUSH", "SHADOW CARNAGE"].includes(action.name)) expect(result.packets[0]).toBe(0);
            else expect(result.packets[0]).toBeGreaterThan(0);
            expect(fight.enemy.health).toBe(Math.max(0, opponent.health - Math.max(0, result.packets[0] - result.armour)));
            if (action.ranged) {
                expect(fight.ammo).toBe(ammo - 1);
                expect(result.bypass).toBe(true);
            } else {
                expect(fight.hero[action.resource]).toBe(resources[action.resource] - action.cost);
                const source = S.findAbility(abilities, action.name, card);
                const cost = /^(\d+) (stamina|spirit)\b/.exec(source?.cost ?? "");
                if (cost) {
                    expect(action.cost).toBe(action.name === "ARTERIAL SNARE" ? 2 : Number(cost[1]));
                    expect(action.resource).toBe(cost[2]);
                }
            }
            while (fight.pending.length) {
                if (fight.pending[0].kind === "lunation") S.chooseLunation(fight, "health");
                else if (fight.pending[0].kind === "counterChoice") S.chooseCounter(fight, S.counterChoiceOptions(fight)[0]);
                else if (fight.pending[0].kind === "strikeChoice") S.chooseStrikeEffect(fight, fight.pending[0].options[0].id, high);
                else S.advance(fight, high);
            }
            expect(fight.phase).toBe("roundEnd");
        });
    }
}

for (const name of ["LUNAR DANCE", "GOURD SHARD"]) {
    test(name + " charges the three stamina printed beside its Silver Edge weapon card", () => {
        const card = weapons.find(item => item.name === name);
        expect(S.findAbility(abilities, "Silver Edge", card)).toMatchObject({ entry: card.entry, cost: "3 stamina" });
        if (card.book === 3) expect(S.findAbility(abilities, "Silver Edge", { book: 3, page: 198 }).cost).toBe("2 stamina");
        const fight = readyAttack(card);
        const silver = S.supportedActions(fight).find(item => item.name === "SILVER EDGE");
        S.strike(fight, silver);
        expect(fight.hero.stamina).toBe(7);
    });
}
