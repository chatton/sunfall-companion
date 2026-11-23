(() => {
    const copy = value => JSON.parse(JSON.stringify(value));
    const statuses = ["bleed", "curse", "drenched", "frost", "lightning", "venom"];
    const invocationElements = new Set(["wind", "fire", "water", "earth", "dark"]);
    const counters = () => Object.fromEntries(statuses.map(key => [key, 0]));
    const fixedRoll = /^\d{1,4}$/;
    const diceRoll = /^(\d{1,2})d(\d{1,3})(?:\s*([+-])\s*(\d{1,4}))?$/i;
    const roll = (expression, random = Math.random) => {
        const value = String(expression).trim();
        if (fixedRoll.test(value)) return { total: Number(value), dice: [], modifier: Number(value) };
        const match = diceRoll.exec(value);
        if (!match || +match[1] < 1 || +match[2] < 2) throw Error("Enter a roll such as 2d6 or 1d3+2.");
        const dice = Array.from({ length: +match[1] }, () => 1 + Math.floor(random() * +match[2]));
        const modifier = (match[3] === "-" ? -1 : 1) * Number(match[4] || 0);
        return { total: dice.reduce((sum, die) => sum + die, modifier), dice, modifier };
    };

    function createHero() {
        return {
            name: "", book: 1, entry: 1, might: 2, agility: 2, will: 2, attachment: 0,
            health: 20, stamina: 10, spirit: 10, maxHealth: 20, maxStamina: 10, maxSpirit: 10,
            armourName: "", armour: 0, weapons: [], talents: [], keywords: [], special: [],
            achievements: [], passives: [], talismans: [], inventory: [], codices: [],
            invocations: [], journal: []
        };
    }

    function timeline(initial) {
        return { past: [], present: copy(initial), future: [] };
    }

    function transition(history, label, update) {
        const state = copy(history.present ?? {});
        const result = update(state);
        return {
            past: [...history.past, { state: history.present, label, ...(result?.kind === "damage" ? { result } : {}) }],
            present: state, future: []
        };
    }

    function undo(history) {
        if (!history.past.length) return history;
        const entry = history.past.at(-1);
        return {
            past: history.past.slice(0, -1), present: entry.state,
            future: [...history.future, { ...entry, state: history.present }]
        };
    }

    function redo(history) {
        if (!history.future.length) return history;
        const entry = history.future.at(-1);
        return {
            past: [...history.past, { ...entry, state: history.present }],
            present: entry.state, future: history.future.slice(0, -1)
        };
    }

    function combatSteps(history, currentRound = false) {
        const steps = [];
        let after = history.present;
        for (let index = history.past.length - 1; index >= 0; index--) {
            if (currentRound && after?.round !== history.present?.round) break;
            const { label, result, state } = history.past[index];
            steps.push({ label, result, before: state, after });
            if (currentRound && label === "Retry encounter") break;
            after = state;
        }
        return steps.reverse();
    }

    const effects = () => ({ counters: counters(), conditions: {}, immune: [] });
    const weaponRules = {
        "BRITTLE EDGE": { cost: 2, changeDice: die => die >= 5 ? 2 : die },
        "PENSIVE STRIKE": { cost: 1, effect: (fight, dice) => {
            if (dice.includes(6)) fight.hero.stamina++;
        } },
        "PUNCTURE": { cost: 2, effect: (fight, dice) =>
            addCounters(fight, "enemy", "bleed", 1 + dice.filter(die => die === 6).length) },
        "BLIND RAGE": { cost: 3, effect: fight => {
            addCounters(fight, "enemy", "venom", 1);
            addCounters(fight, "enemy", "bleed", 1);
            damage(fight, "hero", 1, true);
        } },
        "DEBILITATING SHOT": { ranged: true, bypass: true, effect: fight =>
            addCounters(fight, "enemy", "venom", 1) },
        "NATURE’S STING": { ranged: true, bypass: true, effect: fight =>
            addCounters(fight, "enemy", "venom", 2) }
    };

    function gearTraits(item) {
        return item?.traits ?? (item?.details ?? []).map(name => ({ name }));
    }

    function hasPrintedTrait(item, name) {
        return !item.ruleText && item.name.toUpperCase() === name;
    }

    function equippedActions(fight) {
        if (fight.ranged) return fight.ranged.actions;
        const [main, off] = fight.loadout;
        const access = off?.kind === "SHIELD" || off?.actions.some(action => hasPrintedTrait(action, "DUAL WIELD"));
        return [...(main?.actions ?? []), ...(access ? off?.actions ?? [] :
            (off?.actions ?? []).filter(action => action.name === fight.offHandAction))];
    }

    function supportedActions(fight) {
        const ranged = Boolean(fight.ranged);
        return equippedActions(fight).flatMap(action => {
            if (!action.dice || action.ruleText) return [];
            const ruleName = action.name.toUpperCase();
            const printed = weaponRules[ruleName];
            const rule = printed && Boolean(printed.ranged) === ranged ? printed : null;
            if (!rule && action.cost == null) return [];
            const resource = action.resource ?? "stamina";
            return [{ ...action, cost: ranged ? 0 : (action.cost ?? rule.cost), ranged,
                bypass: action.bypass ?? rule?.bypass ?? ranged, resource,
                attribute: resource === "spirit" ? "will" : "might", rule: rule ? ruleName : null }];
        });
    }

    function talismanHealthBonus(talismans = [], catalog = []) {
        return talismans.reduce((total, item) => {
            if (Number.isFinite(item.health)) return total + item.health;
            if (!item.name) return total;
            const note = /^\s*\+(\d+)\s+health\b/i.exec(item.notes ?? "");
            if (note) return total + Number(note[1]);
            const name = normalize(item.name);
            const bonuses = new Set(catalog.filter(record => normalize(record.name) === name).map(record => record.health));
            return bonuses.size === 1 ? total + [...bonuses][0] : total;
        }, 0);
    }

    function start(hero, enemy, loadout, elements, offHandAction = null, talismanCatalog = []) {
        if (!enemy.actions.length) throw Error("Add at least one enemy attack.");
        const [main, off] = loadout;
        if (off && (!main || main.hands !== 1 || off.hands !== 1 ||
            (!hero.talents.includes("Dual Wielding") && off.kind !== "SHIELD"))) {
            throw Error("Equip two one-handed items. A second weapon requires Dual Wielding.");
        }
        if (main?.id && main.id === off?.id) throw Error("Choose two different items.");
        const ranged = main?.kind.includes("(RANGED)") ? copy(main) : null;
        const weapons = ranged ? [null, null] : copy(loadout);
        const talismanHealth = talismanHealthBonus(hero.talismans, talismanCatalog);
        const health = hero.health + talismanHealth;
        const maxHealth = Math.max(1, health, hero.maxHealth + talismanHealth);
        const heroEffects = effects();
        if (gearTraits(hero.armourItem).some(trait => hasPrintedTrait(trait, "INSULATED"))) {
            heroEffects.immune.push("frost");
        }
        return {
            baseline: { health, stamina: hero.stamina, spirit: hero.spirit },
            hero: { ...heroEffects, health, maxHealth, stamina: hero.stamina, spirit: hero.spirit,
                armour: hero.armour, might: hero.might, agility: hero.agility, will: hero.will },
            enemy: { ...copy(enemy), ...effects(), maxHealth: enemy.maxHealth ?? enemy.health },
            round: 1, cursor: 0, phase: "roundStart", freeEvades: hero.agility,
            elements: [...elements], invocationUsed: elements.length > 0,
            loadout: weapons, ranged, rangedChoice: ranged,
            ammo: ranged?.ammo ?? 0, attackIndex: null, offHandAction,
            usages: {}, abilities: [], nextModifier: 0, pending: [], lastRoll: null, outcome: null,
            prone: false, broken: false, response: null, hit: false, freeEvade: false, attackModifier: 0
        };
    }

    function combatHealthMax(history, heroMax) {
        const fight = history.present;
        const initial = fight.enemy.maxHealth == null ? history.past.find(entry => entry.state)?.state : null;
        return {
            hero: Math.max(1, fight.hero.maxHealth ?? Math.max(heroMax, fight.baseline.health)),
            enemy: Math.max(1, fight.enemy.maxHealth ?? initial?.enemy.health ?? fight.enemy.health)
        };
    }

    function parseElements(value) {
        const elements = [...new Set(String(value ?? "").toLowerCase().split(/[, /]+/).filter(Boolean))];
        if (elements.some(element => !invocationElements.has(element))) {
            throw Error("Enter elements separated by commas or spaces: wind, fire, water, earth, or dark.");
        }
        return elements;
    }

    function missingElements(fight, action) {
        const active = new Set(fight.elements.map(element => element.toLowerCase()));
        return (action.elements ?? []).filter(element => !active.has(element));
    }

    function canInvoke(fight) {
        return fight.round === 1 && fight.phase === "roundStart" &&
            !(fight.invocationUsed ?? Boolean(fight.elements.length));
    }

    function invoke(fight, invocation) {
        if (!canInvoke(fight)) throw Error("You can use one invocation before the first round.");
        const elements = parseElements(invocation.elements);
        if (!elements.length) {
            throw Error("Set this invocation’s elements in Gear before using it.");
        }
        fight.invocationUsed = true;
        fight.invocationName = invocation.name;
        fight.elements = [...new Set([...fight.elements, ...elements])];
    }

    function switchWeapon(fight, choice) {
        if (fight.phase !== "roundStart" || fight.pending.length) throw Error("Switch at the start of a round.");
        if (choice && !choice.kind.includes("(RANGED)")) throw Error("Select a ranged weapon.");
        if (choice && fight.rangedChoice && fight.rangedChoice.id !== choice.id) {
            throw Error("Only one ranged weapon can be used in this fight.");
        }
        if (choice && !fight.rangedChoice) {
            fight.rangedChoice = copy(choice);
            fight.ammo = choice.ammo ?? 0;
        }
        fight.ranged = choice ? fight.rangedChoice : null;
    }

    function setRoll(fight, expression, bonus, random) {
        const outcome = roll(expression, random);
        outcome.modifier += bonus;
        outcome.total += bonus;
        fight.lastRoll = outcome;
        return outcome;
    }

    function available(fight, ability) {
        const used = fight.usages[ability.id] ?? { count: 0, round: 0 };
        return ability.limit === "round" ? used.round !== fight.round :
            ability.limit === "fight" ? used.count === 0 :
                ability.limit === "charges" ? used.count < ability.charges : true;
    }

    function useAbility(fight, ability) {
        if (!available(fight, ability)) throw Error("This ability has reached its use limit.");
        fight.usages[ability.id] = {
            count: (fight.usages[ability.id]?.count ?? 0) + 1, round: fight.round
        };
        const target = ability.target === "fight" ? fight : fight[ability.target];
        target[ability.stat] = Math.max(0, target[ability.stat] + ability.change);
    }

    function queuePassives(fight, trigger) {
        for (const ability of fight.abilities) {
            if (ability.trigger === trigger && available(fight, ability)) {
                fight.pending.push({ kind: "ability", ability });
            }
        }
    }

    function threshold(fight, side, status) {
        const target = fight[side];
        target.counters[status] = 0;
        if (status === "bleed") target.health = Math.max(0, target.health - 6);
        if (status === "lightning") damage(fight, side, effectiveArmour(fight, side), true);
        if (status === "curse" && side === "hero") target.spirit = 0;
        if (status === "frost" && side === "hero") target.stamina = 0;
        if (!["bleed", "lightning"].includes(status)) target.conditions[status] = true;
    }

    function addCounters(fight, side, status, amount) {
        if (!statuses.includes(status) || !["hero", "enemy"].includes(side)) throw Error("Invalid counter.");
        const target = fight[side];
        if (target.immune.includes(status) ||
            (["curse", "drenched", "venom"].includes(status) && target.conditions[status])) return;
        target.counters[status] += amount;
        if (target.counters[status] >= 6) fight.pending.push({ kind: "threshold", side, status });
    }

    function loadoutArmour(loadout) {
        if (loadout[0]?.kind.includes("(RANGED)")) return 0;
        return loadout.reduce((sum, item) => sum + (item?.armour ?? 0), 0);
    }

    function effectiveArmour(fight, side) {
        return fight[side].armour + (side === "hero" && !fight.ranged ? loadoutArmour(fight.loadout) : 0);
    }

    function damage(fight, side, amount, bypass) {
        const target = fight[side];
        const packets = (Array.isArray(amount) ? amount : [amount]).map(value => Math.max(value, 0));
        const armour = bypass ? 0 : effectiveArmour(fight, side);
        const before = target.health;
        const availableDamage = packets.reduce((sum, value) => sum + Math.max(0, value - armour), 0);
        target.health = Math.max(0, before - availableDamage);
        return { kind: "damage", side, packets, armour, bypass: Boolean(bypass), before, after: target.health };
    }

    function finish(fight) {
        fight.outcome = fight.hero.health <= 0 ? "Defeat" : "Victory";
        Object.assign(fight.hero, fight.baseline);
        fight.phase = "finished";
    }

    function currentAttack(fight) {
        return fight.enemy.actions[fight.attackIndex];
    }

    function enemyDamageSpec(fight) {
        const attack = currentAttack(fight);
        const value = String(attack.damage).trim();
        const { book, entry } = fight.enemy;
        const name = normalize(attack.name.split(" (")[0]);
        if (book === 1 && entry === 40 && name === "spore cloud" && value === "(*)") {
            return { type: "dice", expression: "5d6", onlyOnes: true, bypass: true };
        }
        if (book === 3 && entry === 507 && name.endsWith("thunder coils") && value === "-") {
            return { type: "dice", expression: "3d3", bypass: true };
        }
        if (fixedRoll.test(value)) return { type: "fixed", expression: value };
        if (diceRoll.test(value)) return { type: "dice", expression: value };
        return { type: "manual" };
    }

    function applyEnemyDamage(fight, amounts, bypass) {
        const result = damage(fight, "hero", amounts, bypass);
        if (result.after < result.before) queuePassives(fight, "afterDamage");
        fight.phase = "afterDefence";
        return result;
    }

    function resolveSpecialEnemyDamage(fight, amounts, bypass) {
        if (fight.phase !== "enemyDamage" || enemyDamageSpec(fight).type !== "manual") {
            throw Error("There is no special enemy damage to resolve.");
        }
        if (!amounts.length || !amounts.every(value => Number.isInteger(value) && value >= 0)) {
            throw Error("Enter damage as whole numbers, or 0 if no HP is lost.");
        }
        return applyEnemyDamage(fight, amounts, bypass);
    }

    function canDefend(fight, mode) {
        const attack = currentAttack(fight);
        if (fight.phase !== "defend" || !attack || fight.pending.length) return false;
        if (mode === "take") return true;
        if (fight.prone) return false;
        if (mode === "parry") return attack.parry != null && !fight.ranged;
        if (attack.evade == null || fight.broken) return false;
        const cost = evadeCost(fight);
        return fight.hero.stamina >= cost && fight.hero.spirit >= cost;
    }

    function evadeCost(fight) {
        if (fight.hero.conditions.drenched) return 2;
        return fight.ranged || fight.freeEvades <= 0 ? 1 : 0;
    }

    function defend(fight, mode) {
        if (!canDefend(fight, mode)) throw Error("That defence is unavailable.");
        fight.response = mode;
        if (mode === "evade") {
            const cost = evadeCost(fight);
            fight.hero.stamina -= cost;
            fight.hero.spirit -= cost;
            if (!cost) fight.freeEvades--;
            fight.freeEvade = cost === 0;
        }
        if (mode === "take") {
            fight.hit = true;
            fight.phase = "enemyDamage";
        } else {
            fight.phase = "defenceRoll";
        }
    }

    function strike(fight, action) {
        if (fight.phase !== "attack" || fight.pending.length) throw Error("Wait for the attack phase.");
        if (missingElements(fight, action).length) throw Error("The required elements are not active.");
        if (action.ranged && (!fight.ranged || !fight.ammo || fight.hit || fight.response !== "evade")) {
            throw Error("Ranged attacks require ammo and a successful evade.");
        }
        if (action.cost && fight.hero[action.resource] < action.cost) throw Error("Insufficient resources.");
        fight.strike = copy(action);
        if (action.ranged) {
            fight.ammo--;
            fight.phase = "heroDamage";
            return;
        }
        fight.hero[action.resource] -= action.cost;
        fight.phase = "attackRoll";
    }

    function advance(fight, random = Math.random) {
        if (fight.phase === "finished") throw Error("The encounter has ended.");
        if (fight.pending.length) {
            const effect = fight.pending.shift();
            if (effect.kind === "ability") useAbility(fight, effect.ability);
            if (effect.kind === "threshold") threshold(fight, effect.side, effect.status);
            if (effect.kind === "weapon") weaponRules[effect.rule].effect(fight, effect.dice);
            if (effect.kind === "crimsonSwipe") {
                damage(fight, "enemy", 2, true);
                addCounters(fight, "enemy", "bleed", 1);
            }
            return;
        }
        if (fight.hero.health <= 0 || fight.enemy.health <= 0) {
            finish(fight);
            return;
        }
        switch (fight.phase) {
            case "roundStart":
                fight.prone = fight.hero.stamina === 0;
                fight.broken = fight.hero.spirit === 0;
                fight.response = null;
                fight.freeEvade = false;
                fight.hit = false;
                fight.attackIndex = null;
                fight.strike = null;
                queuePassives(fight, "roundStart");
                fight.phase = fight.broken ? "brokenRoll" : "enemySelect";
                break;
            case "brokenRoll": {
                const test = setRoll(fight, "5d6", 0, random);
                fight.brokenDamage = test.dice.filter(die => die < 3).reduce((sum, die) => sum + die, 0);
                fight.phase = "brokenDamage";
                break;
            }
            case "brokenDamage":
                damage(fight, "hero", fight.brokenDamage, true);
                fight.phase = "enemySelect";
                break;
            case "enemySelect": {
                const attacks = fight.enemy.actions;
                if (fight.enemy.random) {
                    const { total } = setRoll(fight, "1d6", 0, random);
                    fight.attackIndex = attacks.findIndex(action => action.faces.includes(total));
                    if (fight.attackIndex < 0) throw Error("This attack table has an uncovered dice face. Edit the fight state to set the attack.");
                } else {
                    fight.attackIndex = fight.cursor % attacks.length;
                    fight.cursor++;
                }
                if (fight.enemy.conditions.frost) {
                    fight.enemy.conditions.frost = false;
                    fight.response = "frozen";
                    fight.nextModifier++;
                    fight.phase = "afterDefence";
                } else fight.phase = "defend";
                break;
            }
            case "enemyDamage": {
                const spec = enemyDamageSpec(fight);
                if (spec.type === "manual") throw Error("Use the encounter rules to resolve this attack’s damage.");
                const modifier = fight.enemy.conditions.venom ? -1 : 0;
                const result = setRoll(fight, spec.expression, modifier, random);
                if (spec.type === "fixed") {
                    const applied = applyEnemyDamage(fight, result.total, spec.bypass);
                    if (modifier) applied.note = "−1 from poison";
                    return applied;
                }
                fight.phase = "applyEnemyDamage";
                break;
            }
            case "applyEnemyDamage": {
                const spec = enemyDamageSpec(fight);
                const result = fight.lastRoll;
                const amount = spec.onlyOnes ? result.dice.filter(die => die === 1).length + result.modifier : result.total;
                const applied = applyEnemyDamage(fight, amount, spec.bypass);
                if (spec.onlyOnes) applied.note = "Only dice showing 1 count";
                return applied;
            }
            case "defenceRoll": {
                const result = setRoll(fight, "2d6", fight.hero.agility + fight.nextModifier, random);
                fight.nextModifier = 0;
                fight.hit = result.total < currentAttack(fight)[fight.response];
                fight.phase = fight.hit ? "enemyDamage" : "afterDefence";
                break;
            }
            case "afterDefence":
                if (fight.response === "parry" && !fight.hit) {
                    queuePassives(fight, "parry");
                    if (equippedActions(fight).some(action => hasPrintedTrait(action, "SNAGGED"))) {
                        const ability = { id: "snagged", name: "Snagged", limit: "fight",
                            target: "fight", stat: "attackModifier", change: 2 };
                        if (available(fight, ability)) fight.pending.push({ kind: "ability", ability });
                    }
                }
                if (fight.response === "evade" && !fight.hit) {
                    queuePassives(fight, "evade");
                    if (fight.freeEvade && equippedActions(fight).some(action => hasPrintedTrait(action, "CRIMSON SWIPE"))) {
                        fight.pending.push({ kind: "crimsonSwipe" });
                    }
                }
                fight.phase = !fight.prone && !fight.broken &&
                    (fight.response === "frozen" || (!fight.ranged && fight.response === "parry") ||
                        (fight.ranged && fight.response === "evade" && !fight.hit && fight.ammo))
                    ? "attack" : "roundEnd";
                break;
            case "attackRoll": {
                const result = setRoll(fight, "2d6", fight.hero[fight.strike.attribute] +
                    fight.nextModifier + fight.attackModifier, random);
                fight.nextModifier = 0;
                fight.attackModifier = 0;
                fight.phase = result.total >= fight.enemy.defence ? "heroDamage" : "roundEnd";
                break;
            }
            case "heroDamage":
                if (fight.strike.recover) {
                    fight.hero[fight.strike.recover] += fight.strike.recover === "spirit" ? 2 : 1;
                    fight.phase = "roundEnd";
                } else {
                    setRoll(fight, fight.strike.dice, 0, random);
                    fight.phase = "applyHeroDamage";
                }
                break;
            case "applyHeroDamage": {
                const rule = weaponRules[fight.strike.rule];
                const { total, dice } = fight.lastRoll;
                const adjusted = rule?.changeDice ?
                    dice.reduce((sum, die) => sum + rule.changeDice(die) - die, total) : total;
                const result = damage(fight, "enemy", adjusted, fight.strike.bypass);
                if (adjusted !== total) result.note = fight.strike.name + " changed the dice";
                if (rule?.effect) fight.pending.push({ kind: "weapon", rule: fight.strike.rule, dice });
                fight.phase = "roundEnd";
                return result;
            }
            case "roundEnd":
                queuePassives(fight, "roundEnd");
                fight.phase = "recover";
                break;
            case "recover": {
                const recovery = 6 + fight.hero.will - (fight.hero.conditions.venom ? 2 : 0);
                if (fight.prone) fight.hero.stamina = recovery;
                if (fight.broken) fight.hero.spirit = recovery;
                fight.phase = "nextRound";
                break;
            }
            case "nextRound":
                fight.round++;
                fight.phase = "roundStart";
                break;
            default:
                throw Error("Choose a combat action first.");
        }
    }

    function advanceRoutineSteps(history) {
        while (true) {
            const fight = history.present;
            if (fight.pending.length || fight.hero.health <= 0 || fight.enemy.health <= 0) return history;
            const labels = {
                afterDefence: "Resolve defence",
                roundEnd: "Resolve round end",
                recover: "Round recovery",
                ...(!fight.enemy.random ? { enemySelect: "Determine enemy attack" } : {})
            };
            const label = labels[fight.phase];
            if (!label) return history;
            history = transition(history, label, advance);
        }
    }

    function advanceActionRolls(history, random = Math.random) {
        while (true) {
            const fight = history.present;
            if (fight.pending.length || fight.hero.health <= 0 || fight.enemy.health <= 0) break;
            const label = {
                defenceRoll: "Roll defence",
                attackRoll: "Roll to hit",
                heroDamage: fight.strike?.recover ? "Resolve recovery" : "Roll damage"
            }[fight.phase];
            if (!label) break;
            history = transition(history, label, state => advance(state, random));
        }
        return advanceRoutineSteps(history);
    }

    function normalize(text) {
        return text.normalize("NFD").toLowerCase().replace(/\p{M}|['’]/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
    }

    function findAbility(definitions, name, source = {}) {
        const key = normalize(name.split(" (")[0].split(" · ")[0]);
        const matches = definitions.filter(rule => normalize(rule.name) === key);
        return matches.find(rule => rule.book === source.book && rule.page === source.page) ??
            matches.find(rule => rule.book === source.book) ?? matches[0];
    }

    function distance(a, b) {
        let previous;
        let row = Array.from({ length: b.length + 1 }, (_, i) => i);
        for (let i = 1; i <= a.length; i++) {
            const next = [i];
            for (let j = 1; j <= b.length; j++) {
                next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                    next[j] = Math.min(next[j], previous[j - 2] + 1);
                }
            }
            previous = row;
            row = next;
        }
        return row.at(-1);
    }

    function search(records, query) {
        query = normalize(query);
        return records.map(record => {
            const name = normalize(record.name);
            if (!query || name === query) return [0, record];
            if (name.startsWith(query)) return [1, record];
            if (name.includes(query)) return [2, record];
            const error = Math.min(...[name, ...name.split(" ")].map(term => distance(query, term)));
            return [query.length >= 3 && error <= Math.max(1, Math.floor(query.length / 4)) ? 2 + error : Infinity, record];
        }).filter(([score]) => Number.isFinite(score)).sort((a, b) => a[0] - b[0] ||
            a[1].name.localeCompare(b[1].name)).map(([, record]) => record);
    }

    globalThis.Sunfall = { copy, roll, statuses, createHero, timeline, transition, undo, redo, start,
        advance, currentAttack, defend, canDefend, strike, available, useAbility, addCounters, damage, search,
        supportedActions, equippedActions, switchWeapon, findAbility, combatSteps, effectiveArmour,
        enemyDamageSpec, resolveSpecialEnemyDamage, advanceRoutineSteps, advanceActionRolls,
        talismanHealthBonus, loadoutArmour, gearTraits,
        canInvoke, invoke, combatHealthMax, parseElements, missingElements };
})();
