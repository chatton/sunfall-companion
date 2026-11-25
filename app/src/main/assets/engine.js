(() => {
    const copy = value => JSON.parse(JSON.stringify(value));
    const statuses = ["bleed", "curse", "drenched", "frost", "lightning", "venom"];
    const rangedEffect = Symbol("ranged effect");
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

    function changeDie(result, index, face) {
        result.dice[index] = face;
        const modified = result.modified ??= [];
        if (!modified.includes(index)) modified.push(index);
    }

    function rollHero(expression, random, label, bonus = 0, challenge) {
        const result = roll(expression, random);
        result.total += bonus;
        result.modifier += bonus;
        return random.heroDice ? random.heroDice(result, label, challenge) : result;
    }

    function rollCombatChallenge(fight, attribute, target, random, label, bonus = 0) {
        const result = rollHero("2d6", random, label, fight.hero[attribute] + bonus, { attribute, target });
        fight.lastRoll = result;
        return Boolean(result.automatic) || result.total >= target;
    }

    function rollEncounter(expression, random, label, bonus = 0) {
        const result = roll(expression, random);
        result.total += bonus;
        result.modifier += bonus;
        return result.dice.length && random.heroDice ? random.heroDice(result, label, null, false) : result;
    }

    function restoreFight(fight, state) {
        for (const key of Object.keys(fight)) delete fight[key];
        Object.assign(fight, state);
    }

    function createHero() {
        return {
            name: "", book: 1, entry: 1, might: 2, agility: 2, will: 2, attachment: 0, attrition: 0,
            health: 20, stamina: 10, spirit: 10, maxHealth: 20, maxStamina: 10, maxSpirit: 10,
            armourName: "", armour: 0, weapons: [], talents: [], keywords: [], special: [],
            achievements: [], passives: [], talismans: [], inventory: [], stash: [], codices: [],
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
            ...history,
            past: [...history.past, { state: history.present, label, ...(result?.kind === "damage" ? { result } : {}) }],
            present: state, future: []
        };
    }

    function undo(history) {
        if (!history.past.length) return history;
        const entry = history.past.at(-1);
        return {
            ...history,
            past: history.past.slice(0, -1), present: entry.state,
            future: [...history.future, { ...entry, state: history.present }]
        };
    }

    function redo(history) {
        if (!history.future.length) return history;
        const entry = history.future.at(-1);
        return {
            ...history,
            past: [...history.past, { ...entry, state: history.present }],
            present: entry.state, future: history.future.slice(0, -1)
        };
    }

    function startChallenge(hero, attribute, target, bonus = 0, random = Math.random) {
        if (!["might", "agility", "will"].includes(attribute) || !Number.isInteger(target) || target < 1 || !Number.isInteger(bonus)) {
            throw Error("Enter a valid challenge attribute, target, and modifier.");
        }
        const result = roll("2d6", random);
        result.modifier = hero[attribute] + bonus;
        result.total += result.modifier;
        return { attribute, target, result, inventory: copy(hero.inventory), echoKnowingUsed: Boolean(hero.echoKnowingUsed) };
    }

    function challengeOptions(hero, challenge) {
        if (challenge.automatic) return [];
        const options = hero.inventory.flatMap((item, index) => {
            if (!item.uses) return [];
            const name = normalize(item.name);
            if (name === "obsidian figurine") return [{ id: String(index), label: item.name + " · Succeed automatically", index, automatic: true }];
            if (name === "serpents tongue" || (challenge.attribute === "will" && ["jade petals", "darkwater wort"].includes(name))) {
                return [{ id: String(index), label: item.name + " · Add 2 to this roll", index }];
            }
            return [];
        });
        if (!hero.echoKnowingUsed && hero.passives.some(value => normalize(value) === "echo of knowing")) {
            options.push({ id: "echo", label: "Echo of Knowing · Succeed automatically", automatic: true });
        }
        if (challenge.attribute === "will" && !challenge.divinerUsed && hasPassive(hero, "Glyph: Diviner")) {
            options.push({ id: "diviner", label: "Glyph of the Diviner · Reroll dice", reroll: true });
        }
        return options;
    }

    function helpChallenge(challenge, hero, id, indices = [], random = Math.random) {
        const option = challengeOptions(hero, challenge).find(value => value.id === id);
        if (!option) throw Error("That challenge ability is unavailable.");
        if (JSON.stringify(hero.inventory) !== JSON.stringify(challenge.inventory) ||
            Boolean(hero.echoKnowingUsed) !== challenge.echoKnowingUsed) throw Error("The hero’s supplies changed. Roll a new challenge.");
        if (option.reroll) {
            if (!indices.length || indices.length !== new Set(indices).size || indices.some(index => index !== 0 && index !== 1)) {
                throw Error("Choose one or both challenge dice.");
            }
            for (const index of indices) changeDie(challenge.result, index, roll("1d6", random).total);
            challenge.result.total = challenge.result.dice.reduce((sum, die) => sum + die, challenge.result.modifier);
            challenge.divinerUsed = true;
            return;
        }
        if (option.automatic) challenge.automatic = option.label.split(" · ")[0];
        else {
            challenge.result.modifier += 2;
            challenge.result.total += 2;
        }
        if (option.id === "echo") challenge.echoKnowingUsed = true;
        else if (!--challenge.inventory[option.index].uses) challenge.inventory.splice(option.index, 1);
    }

    function clearCombat(history) {
        if (history.present?.heroRollReview) throw Error("Accept or undo the current roll before clearing combat.");
        return { ...history, past: [...history.past, { state: history.present, label: "Clear combat" }], present: null, future: [] };
    }

    function updateCombatSupplies(fight, hero) {
        const supplies = { inventory: copy(hero.inventory), codices: copy(hero.codices), stash: copy(hero.stash ?? []),
            talismans: copy(hero.talismans) };
        if (fight.recoverSupplies) {
            for (const key of ["inventory", "codices"]) {
                const before = fight.supplies[key];
                if (JSON.stringify(before) !== JSON.stringify(supplies[key])) {
                    fight.recoverSupplies[key] = rebaseRecoveredSupplies(fight.recoverSupplies[key], before, supplies[key]);
                }
            }
        }
        fight.supplies = supplies;
    }

    function rebaseRecoveredSupplies(recovery, before, after) {
        // Only charges spent in this fight carry over to the current inventory.
        const identity = item => JSON.stringify({ ...item, uses: undefined });
        const currentUses = new Map();
        for (const item of before) {
            const id = identity(item);
            currentUses.set(id, (currentUses.get(id) ?? 0) + (item.uses ?? 0));
        }
        const result = copy(after);
        for (const item of recovery) {
            const id = identity(item);
            const presentUses = Math.min(item.uses ?? 0, currentUses.get(id) ?? 0);
            currentUses.set(id, (currentUses.get(id) ?? 0) - presentUses);
            const spent = (item.uses ?? 0) - presentUses;
            if (!spent) continue;
            const match = result.find(candidate => identity(candidate) === id && candidate.uses < item.uses);
            const returned = match ? Math.min(spent, item.uses - match.uses) : 0;
            if (returned) match.uses += returned;
            if (spent > returned) result.push({ ...item, uses: spent - returned });
        }
        return result;
    }

    function syncCombatSupplies(fight, hero) {
        fight.attachment = hero.attachment;
        updateCombatSupplies(fight, hero);
        if (hero.echoStillnessUsed) fight.echoStillnessUsed = true;
        if (hero.echoKnowingUsed) fight.echoKnowingUsed = true;
    }

    function restoreClearedCombat(history, hero) {
        const restored = undo(history);
        const refresh = state => {
            syncCombatSupplies(state, hero);
            for (const key of ["echoStillnessUsed", "echoKnowingUsed"]) {
                if (state[key] && !hero[key]) delete state[key];
            }
        };
        const inputs = state => JSON.stringify([state.supplies, state.attachment,
            Boolean(state.echoStillnessUsed), Boolean(state.echoKnowingUsed)]);
        const oldInputs = inputs(restored.present);
        const present = copy(restored.present);
        refresh(present);
        if (oldInputs === inputs(present)) return restored;
        delete present.heroRollReview;
        const past = [];
        for (let index = restored.past.length - 1; index >= 0; index--) {
            const entry = restored.past[index];
            if (!entry.state) {
                past.push(entry);
                break;
            }
            if (inputs(entry.state) !== oldInputs) break;
            if (entry.state.heroRollReview) continue;
            const state = copy(entry.state);
            refresh(state);
            if (!past.length && JSON.stringify(state) === JSON.stringify(present)) continue;
            past.push({ ...entry, state });
        }
        const initial = combatStartState(restored);
        const startingFight = initial?.phase === "roundStart" && initial.round === 1 ? initial : undefined;
        return { past: past.reverse(), present, future: [], ...(startingFight ? { startingFight } : {}) };
    }

    function combatStartState(history) {
        return history.startingFight ?? history.past.find(entry => entry.state)?.state ?? history.present;
    }

    function restartCombat(history, hero, retry = false) {
        const initial = combatStartState(history);
        if (initial.phase !== "roundStart" || initial.round !== 1) throw Error("The original encounter is unavailable.");
        return transition(history, retry ? "Retry encounter" : "Restart combat", state => {
            for (const key of Object.keys(state)) delete state[key];
            Object.assign(state, copy(initial));
            state.retries = (history.present.retries ?? 0) + Number(retry);
            syncCombatSupplies(state, hero);
            for (const key of ["echoStillnessUsed", "echoKnowingUsed"]) {
                if (history.present[key] ?? hero[key]) state[key] = true;
                else delete state[key];
            }
            state.supplyUsed = {};
            if (state.recoverSupplies) {
                state.recoverSupplies = { inventory: copy(hero.inventory), codices: copy(hero.codices) };
            }
        });
    }

    function combatSteps(history, currentRound = false) {
        const steps = [];
        let after = history.present;
        for (let index = history.past.length - 1; index >= 0; index--) {
            if (currentRound && after?.round !== history.present?.round) break;
            const { label, result, state } = history.past[index];
            steps.push({ label, result, before: state, after });
            if (currentRound && ["Retry encounter", "Restart combat"].includes(label)) break;
            after = state;
        }
        return steps.reverse();
    }

    const effects = () => ({ counters: counters(), conditions: {}, immune: [] });
    const sixes = dice => dice.filter(die => die === 6).length;
    const highDice = dice => dice.filter(die => die >= 5).length;
    const weaponRules = {
        "IMPROVED CONCENTRATION": { cost: 1, resource: "spirit", flatDamage: () => 0, effect: fight => {
            fight.pending.push({ kind: "resourceChoice", name: "Improved Concentration", rewards: { spirit: 6, stamina: 5 } });
        } },
        "MOONSICK FRENZY": { cost: 4, resource: "spirit", dice: "2d3", bypass: true, effect: fight => {
            if (fight.strike.moonsickFrenzy) strikeCounters(fight, "frost", 1);
        } },
        "STONING": { cost: 3, resource: "spirit", dice: "4d6", elements: ["earth"], bypass: true,
            bonus: (fight, dice) => -dice.filter(die => die > 3).reduce((sum, die) => sum + die, 0) },
        "CONFLAGRATION": { cost: 5, resource: "spirit", accuracy: -1, elements: ["fire"], id: "conflagration", effect: fight => {
            fight.conflagration = { from: fight.round + 1, through: fight.round + 2, index: fight.strike.targetIndex };
        } },
        "ENSNARE": { cost: 2, effect: fight => { fight.ensnareRound = fight.round + 1; } },
        "CELESTIAL SCARS": { cost: 4, resource: "spirit",
            effect: fight => queueCounterChoice(fight, "Celestial Scars", "enemy", statuses, 2, 1) },
        "SEARING SWING": { cost: 4, accuracy: -1 },
        "CRACKLING PROD": { cost: 3 },
        "IGNITION": { cost: 3, resource: "spirit" },
        "RISING UPPERCUT": { cost: 2, effect: fight => {
            if (fight.strike.uppercutBleed) strikeCounters(fight, "bleed", 1);
        } },
        "RIPTIDE": { cost: 3, accuracy: -1, effect: fight => {
            const maximum = Math.min(3, strikeTarget(fight).counters.drenched);
            const options = [];
            for (let amount = 1; amount <= maximum; amount++) {
                for (const resource of ["health", "stamina"]) {
                    options.push({ id: resource + amount, label: "Remove " + amount + " drenched to restore " + amount + " " + resource, resource, amount });
                }
            }
            queueStrikeChoice(fight, "Riptide", options);
        } },
        "DISSONANT SLICE": { cost: 2, effect: fight => strikeCounters(fight, "curse", 1) },
        "MATADOR’S COUNTER": { cost: 3, accuracy: -1, reaction: true },
        "ENTRAPMENT": { cost: 2, resource: "spirit", bypass: true, effect: fight => {
            if (strikeTarget(fight).counters.venom) queueStrikeChoice(fight, "Entrapment", defenceChoices("Remove 1 venom to gain +1 to"));
        } },
        "FANGED ABYSS": { cost: 4, bonus: fight =>
            fight.talents.some(talent => ["iron will", "cosmic wisdom"].includes(normalize(talent))) ? 3 : 0,
            effect: (fight, dice) => {
                if (highDice(dice)) (fight.fangedRerolls ??= []).push({ from: fight.round + 1, count: highDice(dice) });
            } },
        "BLOOD BURST": { cost: 3, resource: "spirit", elements: ["wind", "dark"] },
        "BRITTLE EDGE": { cost: 2, changeDice: die => die >= 5 ? 2 : die },
        "BLUNT HEAD": { cost: 3, changeDice: die => die >= 5 ? 4 : die },
        "SKEWER": { cost: 3, damageSets: 2, changeDice: die => die >= 5 ? 3 : die },
        "SILVER EDGE": { cost: 3, changeDice: die => die === 1 ? 3 : die },
        "FLAWLESS SKEWER": { cost: 3, changeDice: (die, fight) => die <= 2 ?
            (fight.repositionedRound === fight.round - 1 ? 5 : 3) : die },
        "CRYSTAL EDGE": { cost: 2, changeDice: (die, fight) => die === 1 && strikeTarget(fight).conditions.curse ? 5 : die,
            bonus: fight => strikeTarget(fight).conditions.curse ? 1 : 0 },
        "DOUBLE JAB": { cost: 2, extraDie: true },
        "RELENTLESS STAGGER": { cost: 2, accuracy: 1, effect: fight => {
            if (fight.repositionedRound === fight.round - 1) fight.relentlessStaggerRound = fight.round + 1;
        } },
        "MIDNIGHT KISS": { cost: 3, reroll: "midnightKiss", effect: fight => strikeCounters(fight, "bleed", 1) },
        "POISON LASH": { cost: 4, resource: "spirit", reroll: "poisonLash",
            effect: (fight, dice) => strikeCounters(fight, "venom", 1 + sixes(dice)) },
        "CRIMSON ARCS": { cost: 3, resource: "spirit", effect: (fight, dice) => strikeCounters(fight, "bleed", 1 + sixes(dice)) },
        "BLEEDING EDGE": { cost: 3, effect: (fight, dice) => strikeCounters(fight, "bleed", sixes(dice)) },
        "BLEEDING MIND": { cost: 3, resource: "spirit", effect: (fight, dice) => strikeCounters(fight, "bleed", highDice(dice)) },
        "STRIKING VISAGE": { cost: 4, resource: "spirit", effect: (fight, dice) => strikeCounters(fight, "venom", 2 * highDice(dice)) },
        "CRIMSON SKULL-HEAD": { cost: 4, effect: (fight, dice) => strikeCounters(fight, "curse", 2 * highDice(dice)) },
        "BITING EDGE": { cost: 3, bonus: (fight, dice) => sixes(dice),
            effect: (fight, dice) => strikeCounters(fight, "bleed", sixes(dice)) },
        "NIGHT SHARDS": { cost: 3, resource: "spirit", bonus: (fight, dice) => strikeTarget(fight).conditions.curse ? 2 * highDice(dice) : 0 },
        "EMBER SHARDS": { cost: 3, effect: (fight, dice) => {
            if (strikeTarget(fight).conditions.curse) strikeCounters(fight, "bleed", sixes(dice));
        } },
        "LINGERING GRIEF": { cost: 3, resource: "spirit", bonus: (fight, dice) => sixes(dice),
            effect: (fight, dice) => strikeCounters(fight, "drenched", sixes(dice)) },
        "FEATHERED GALE": { cost: 4, bonus: (fight, dice) => highDice(dice), effect: (fight, dice) => { fight.freeEvades += highDice(dice); } },
        "SURGING DASH": { cost: 2, accuracy: -1, effect: (fight, dice) => {
            strikeCounters(fight, "drenched", 2 * highDice(dice));
            fight.hero.health += highDice(dice);
        } },
        "PREDATOR’S STEP": { cost: 3, effect: fight => {
            if (fight.usages.rebound && equippedTrait(fight, "REBOUND")) {
                queueStrikeChoice(fight, "Predator’s Step", [{ id: "restore", label: "Restore Rebound" }]);
            }
        } },
        "FLYING RUSH": { cost: 4, resource: "spirit", flatDamage: () => 0,
            effect: fight => { fight.flyingRushRound = fight.round + 1; fight.hero.stamina += 4; } },
        "FROZEN REPRISAL": { cost: 3, effect: fight => strikeCounters(fight, "frost", fight.hero.health <= 5 ? 4 : 2) },
        "SHADOW CARNAGE": { cost: 7, resource: "spirit", dice: "6d6", bypass: true,
            bonus: (fight, dice) => -dice.filter(die => die <= 2 || die >= 5).reduce((sum, die) => sum + die, 0),
            effect: (fight, dice) => {
                const recoil = dice.filter(die => die <= 2).reduce((sum, die) => sum + die, 0);
                const curse = highDice(dice);
                if (recoil) damage(fight, "hero", recoil, true);
                addCounters(fight, "hero", "curse", curse);
                strikeCounters(fight, "curse", curse);
            } },
        "BURNING STEP": { cost: 2, burningStep: true },
        "FIRE RAIN": { cost: 3, resource: "spirit", dice: "4d6", automatic: true, bypass: true,
            bonus: (fight, dice) => -dice.filter(die => die !== 2 && die !== 3).reduce((sum, die) => sum + die, 0),
            onUse: fight => { fight.fireRainRound = fight.round; } },
        "CINDER BLAST": { cost: 2, resource: "spirit", bonus: (fight, dice) =>
            fight.fireRainRound === fight.round - 1 ? 2 * dice.length : 0 },
        "HARVEST": { cost: 3, bonus: fight => fight.hero.might, effect: fight => {
            if (strikeTarget(fight).counters.bleed >= 2) queueStrikeChoice(fight, "Harvest", [
                { id: "heal", label: "Remove 2 enemy bleed and heal 3 health" }
            ]);
        } },
        "WIND SURGE": { cost: 2, resource: "spirit", automatic: true, bypass: true,
            effect: fight => { fight.windSurge = true; } },
        "STAGGER SHOT": { cost: 2, resource: "spirit", automatic: true, bypass: true, dry: true, id: "staggerShot", limit: 2,
            effect: fight => defencePenalty(fight, -1, ["parry"]) },
        "EXPLOSIVE SHOT": { cost: 3, resource: "spirit", dry: true, id: "explosiveShot", limit: 2, effect: fight => {
            damage(fight, "hero", 2, false);
            if (!fight.enemy.random) fight.cursor++;
        } },
        "RIPSHOT ROUND": { cost: 4, resource: "spirit", dry: true, bypass: true, id: "ripshotRound",
            effect: (fight, dice) => { fight.enemy.armour = Math.max(0, fight.enemy.armour - sixes(dice)); } },
        "UNSTABLE KNOCKBACK": { cost: 4, resource: "spirit", dry: true, id: "unstableKnockback", effect: fight => {
            damage(fight, "hero", 3, true);
            defencePenalty(fight, 2, ["parry", "evade"], 2);
        } },
        "CORPSE FINGERS": { cost: 4, resource: "spirit", flatDamage: fight => fight.hero.will, bypass: true,
            effect: fight => strikeCounters(fight, "bleed", strikeTarget(fight).conditions.curse ? 2 : 1) },
        "JAGUAR SLASH": { cost: 6, resource: "spirit", flatDamage: fight => strikeTarget(fight).counters.bleed * 2, bypass: true },
        "CUTTING WISDOM": { cost: 3, resource: "spirit", effect: fight => strikeCounters(fight, "lightning", 2) },
        "RADIANT TRUTH": { cost: 2, resource: "spirit", effect: fight => {
            const regain = Math.floor(strikeTarget(fight).counters.lightning / 2);
            fight.hero.stamina += regain;
            fight.hero.spirit += regain;
        } },
        "SOUL PIERCER": { cost: 2, resource: "spirit", bypass: true, effect: fight => {
            strikeCounters(fight, "curse", 2);
            strikeCounters(fight, "lightning", 1);
        } },
        "TAXCALAN KISS": { cost: 5, resource: "spirit", id: "taxcalanKiss", effect: fight => {
            if (strikeTarget(fight).conditions.curse) strikeCounters(fight, "bleed", 3);
        } },
        "SPECTRAL RIME": { cost: 4, bonus: fight => strikeTarget(fight).counters.frost },
        "SERPENT TONGUE": { cost: 3, resource: "spirit", effect: fight => {
            if (strikeTarget(fight).conditions.venom) fight.serpentTongue = true;
        } },
        "RUPTURE": { cost: 2, bypass: true,
            effect: fight => queueCounterChoice(fight, "Rupture", "enemy", ["bleed", "venom"], 1, 1) },
        "NATURE’S WRATH": { cost: 2, effect: (fight, dice) =>
            queueCounterChoice(fight, "Nature’s Wrath", "enemy", ["curse", "venom"], highDice(dice), 1) },
        "SILENT WILL": { cost: 3, resource: "spirit",
            effect: fight => queueCounterChoice(fight, "Silent Will", "hero", statuses, 2, -1) },
        "VIRULENCE": { cost: 3, resource: "spirit", effect: fight => {
            if (strikeTarget(fight).conditions.venom) {
                fight.pending.push({ kind: "resourceChoice", name: "Virulence", rewards: { health: 2, spirit: 2 }, optional: true });
            }
        } },
        "REVERB STRIKE": { cost: 3, effect: fight => {
            strikeCounters(fight, "curse", 1);
            if (fight.hero.counters.curse) queueStrikeChoice(fight, "Reverb Strike", [{ id: "transfer", label: "Move one curse counter" }]);
        } },
        "BLOOD MANTRA": { cost: 2, resource: "spirit", effect: fight => {
            const options = [];
            if (fight.hero.counters.bleed) options.push({ id: "hero", label: "Remove hero bleed" });
            if (strikeTarget(fight).counters.bleed) options.push({ id: "enemy", label: "Remove enemy bleed" });
            queueStrikeChoice(fight, "Blood Mantra", options, false);
        } },
        "HARMONIC CYCLES": { cost: 3, resource: "spirit", effect: fight => {
            const options = [];
            if (fight.elements.some(element => ["fire", "earth"].includes(element))) options.push({ id: "damage", label: "Deal 1d3 damage" });
            if (fight.elements.some(element => ["water", "wind"].includes(element))) options.push({ id: "heal", label: "Heal 1d3 health" });
            queueStrikeChoice(fight, "Harmonic Cycles", options, false);
        } },
        "HAMSTRING STRIKE": { cost: 3, effect: fight => {
            if (fight.hero.stamina > 0) queueStrikeChoice(fight, "Hamstring Strike", [
                { id: "parry", label: "Spend 1 stamina to lower parry" },
                { id: "evade", label: "Spend 1 stamina to lower evade" }
            ]);
        } },
        "CRUSHING BLOW": { cost: 3, accuracy: -1, effect: (fight, dice, damage, bonusDice, total) => {
            if (total >= 13) fight.crushingBlowRound = fight.round + 1;
        } },
        "KIDNEY SHOT": { cost: 2, effect: fight => {
            if (fight.strike.offHand) fight.kidneyShot = { from: fight.round + 1,
                through: fight.strike.sourceBook === 3 ? fight.round + 1 : null };
        } },
        "EYE STORM": { cost: 3, resource: "spirit", accuracy: -1, bypass: true,
            effect: (fight, dice, damage, bonusDice, total, random) => {
                const face = rollHero("1d6", random, "Eye Storm").total;
                strikeCounters(fight, face <= 2 ? "bleed" : face <= 4 ? "lightning" : "curse", face <= 2 ? 1 : 2);
            } },
        "ELEMENTAL BURST": { cost: 2, resource: "spirit", accuracy: 1,
            bonusRoll: fight => fight.hero.counters.lightning ? fight.hero.counters.lightning + "d3" : null,
            bonus: bonusDiceTotal, effect: fight => clearCounters(fight, "hero", ["lightning"]) },
        "PHANTOM CUT": { cost: 3, effect: (fight, dice, damageDealt, bonusDice, total, random) => {
            const index = fight.strike.targetIndex;
            const result = damage(fight, "enemy", rollHero("2d3", random, "Phantom Cut damage").total, true, index);
            if (result.before - result.after === 6) strikeCounters(fight, "frost", 2);
        } },
        "BLOOD THIRSTER": { cost: 3, accuracy: -1, effect: (fight, dice) => { fight.hero.health += highDice(dice); } },
        "HARMONIOUS": { cost: 3, resource: "spirit", effect: (fight, dice, damage, bonusDice, total) => {
            if (total >= 6) fight.hero.health++;
        } },
        "SKY MANTRA": { cost: 1, resource: "spirit", effect: (fight, dice) => {
            if (dice.includes(6)) fight.hero.spirit += 3;
        } },
        "BREAKER": { cost: 4, accuracy: -1, effect: fight => {
            fight.enemy.armour = Math.max(0, fight.enemy.armour - 1);
        } },
        "COLD TOUCH": { cost: 2, effect: (fight, dice, damage) => strikeCounters(fight, "frost", damage >= 8 ? 2 : 1) },
        "RAZOR TOOTH": { cost: 3, effect: fight => {
            addCounters(fight, "hero", "bleed", 1);
            strikeCounters(fight, "bleed", 1);
        } },
        "DROWNED EDGE": { cost: 3, bonusRoll: fight => strikeTarget(fight).conditions.drenched ? "2d3" : null, bonus: bonusDiceTotal },
        "ASH DANCE": { cost: 4, resource: "spirit", effect: fight => { fight.freeEvades++; } },
        "INVADING REACH": { cost: 3, accuracy: 1, effect: fight => defencePenalty(fight, 3, ["evade"]) },
        "REAPER": { cost: 3, accuracy: -1, effect: fight => strikeCounters(fight, "bleed", 1) },
        "BLAZING TEETH": { cost: 3, elements: ["fire"], accuracy: -2, bonus: (fight, dice) => sixes(dice),
            effect: (fight, dice) => strikeCounters(fight, "bleed", 2 * sixes(dice)) },
        "LEECHING STRIKE": { cost: 3, effect: (fight, dice) => {
            if (dice.includes(6)) fight.hero.stamina += 2;
        } },
        "SALTED WOUND": { cost: 2, effect: fight => {
            strikeCounters(fight, "bleed", 1);
            strikeCounters(fight, "drenched", 2);
        } },
        "BLOOD FRENZY": { cost: 4, bonus: fight => strikeTarget(fight).counters.bleed, effect: fight => { fight.hero.health++; } },
        "HIGH VAULT": { cost: 3, accuracy: fight => fight.talents?.includes("Athletics") ? 1 : 0,
            effect: fight => { fight.highVaultRound = fight.round; } },
        "MID-AIR SWING": { cost: 2, bonusRoll: fight => fight.highVaultRound === fight.round - 1 ? "2d3" : null,
            bonus: bonusDiceTotal },
        "CELESTIAL CYCLONE": { cost: 3, resource: "spirit",
            bonusRoll: fight => fight.lastWindRush === fight.round - 1 ? "1d3" : null, bonus: bonusDiceTotal },
        "SEVERING ARC": { cost: 4, accuracy: -1, effect: (fight, dice) => strikeCounters(fight, "bleed", sixes(dice)) },
        "OATH BREAKER": { cost: 2, costs: { stamina: 2, health: 1 }, bypass: true,
            effect: fight => strikeCounters(fight, "bleed", 1) },
        "BLOODSTREAM": { cost: 1, bypass: true, effect: fight => strikeCounters(fight, "bleed", 1) },
        "MISERY CORD": { cost: 4, resource: "spirit", healDamage: true, effect: fight => strikeCounters(fight, "curse", 2) },
        "SANDSTORM SURGE": { cost: 3, resource: "spirit", bonusRoll: fight => strikeTarget(fight).conditions.drenched ? "1d3" : null,
            bonus: bonusDiceTotal, effect: fight => strikeCounters(fight, "lightning", 2) },
        "TIDAL POOL": { cost: 3, resource: "spirit", effect: fight => {
            strikeCounters(fight, "drenched", 2);
            fight.tidalPoolRound = fight.round + 1;
        } },
        "WINTER’S BITE": { cost: 4, accuracy: -1, effect: (fight, dice) => strikeCounters(fight, "frost", sixes(dice)) },
        "BLOOD DRIVE": { cost: 4, accuracy: -1,
            effect: fight => strikeCounters(fight, "bleed", strikeTarget(fight).conditions.curse ? 2 : 1) },
        "SHOCKING SIGHT": { cost: 4, resource: "spirit", effect: fight => {
            strikeCounters(fight, "lightning", 1);
            strikeCounters(fight, "curse", 1);
        } },
        "GRIM REAPER": { cost: 3, accuracy: -1, effect: fight => strikeCounters(fight, "bleed", 2) },
        "CHARGED WRATH": { cost: 3, resource: "spirit", effect: fight => {
            addCounters(fight, "hero", "lightning", 2);
            strikeCounters(fight, "lightning", 2);
        } },
        "ASHEN BRAND": { cost: 3, resource: "spirit", effect: fight => {
            strikeCounters(fight, "curse", 1);
            strikeCounters(fight, "bleed", 1);
        } },
        "CURSED EDGE": { cost: 3, effect: fight => {
            if (strikeTarget(fight).conditions.curse) strikeCounters(fight, "bleed", 2);
        } },
        "ECHO SLASH": { cost: 3, bonusRoll: fight => strikeTarget(fight).conditions.curse ? "1d3" : null,
            bonus: bonusDiceTotal, effect: fight => { fight.hero.stamina += bonusDiceTotal(fight); } },
        "JADE TEETH": { cost: 4, accuracy: -1, effect: fight => {
            strikeCounters(fight, "curse", 2);
            strikeCounters(fight, "bleed", 1);
        } },
        "SERPENT’S KISS": { cost: 5, resource: "spirit", effect: fight => {
            strikeCounters(fight, "venom", 3);
            strikeCounters(fight, "curse", 3);
        } },
        "SPINNING SLASH": { cost: 4, accuracy: -1, effect: (fight, dice) => {
            strikeCounters(fight, "bleed", highDice(dice));
            strikeCounters(fight, "venom", highDice(dice));
        } },
        "CHILLING DARK": { cost: 3, effect: fight => {
            if (fight.elements.includes("dark")) strikeCounters(fight, "curse", 2);
            if (fight.elements.includes("earth")) strikeCounters(fight, "frost", 2);
        } },
        "CHARGED ASSAULT": { cost: 3, resource: "spirit", effect: fight => { fight.chargedAssaultRound = fight.round + 1; } },
        "SKYWARD SLASH": { cost: 3, accuracy: 1,
            effect: fight => strikeCounters(fight, "lightning", strikeTarget(fight).conditions.drenched ? 2 : 1) },
        "BARBED LIGHTNING": { cost: 4, resource: "spirit", id: "barbedLightning", effect: fight => {
            const targets = fight.enemy.targets?.map((_, index) => index) ?? [fight.strike.targetIndex];
            const amount = targets.reduce((sum, index) => sum + clearCounters(fight, "enemy", ["lightning"], index),
                clearCounters(fight, "hero", ["lightning"]));
            if (amount) {
                damage(fight, "hero", amount, true);
                damage(fight, "enemy", 2 * amount, true, fight.strike.targetIndex);
            }
        } },
        "LUNATION": { cost: 2, effect: fight => fight.pending.push({ kind: "lunation" }) },
        "ECLIPSE": { cost: 3, resource: "spirit", accuracy: 1, bypass: true, id: "eclipse",
            bonus: fight => fight.elements.includes("dark") ? 3 : 0 },
        "ARTERIAL SNARE": { cost: 4, accuracy: -1, bypass: true, effect: fight => {
            fight.hero.health += Math.floor(clearCounters(fight, "enemy", statuses, fight.strike.targetIndex) / 2);
        } },
        "VINE SHOT": { ranged: true, bypass: true, effect: fight => { fight.vineShotRound = fight.round + 1; } },
        "DEATH CUTS": { ranged: true, bypass: true, effect: fight => {
            strikeCounters(fight, "frost", 1);
            strikeCounters(fight, "bleed", 1);
        } },
        "BARBED BITE": { ranged: true, bypass: true, effect: fight => {
            addCounters(fight, "hero", "bleed", 1);
            strikeCounters(fight, "bleed", 2);
        } },
        "SPIDER BITE": { ranged: true, bypass: true,
            bonusRoll: fight => strikeTarget(fight).conditions.venom ? "1d3" : null,
            bonus: fight => fight.bonusDamageDice?.[0] ?? 0,
            effect: fight => strikeCounters(fight, "venom", 2) },
        "UNDERTOW": { effect: fight => {
            strikeCounters(fight, "drenched", 1);
            (fight.undertows ??= []).push({ round: fight.round + 1, index: fight.strike.targetIndex });
        } },
        "RAPTURE": { effect: fight => {
            if (strikeTarget(fight).counters.bleed >= 3) {
                fight.pending.push({ kind: "resourceChoice", name: "Rapture", rewards: { health: 3, spirit: 5 } });
            }
        } },
        "BLOOD SHOT": { ranged: true, bypass: true, effect: (fight, dice) => strikeCounters(fight, "bleed", 1 + sixes(dice)) },
        "LIGHTNING WHIP": { cost: 3, bonusRoll: fight => strikeTarget(fight).conditions.drenched ? "6d6" : "4d6",
            effect: (fight, dice, damage, bonusDice) => strikeCounters(fight, "lightning", highDice(bonusDice ?? [])) },
        "BLACK LIGHTNING": { cost: 4, resource: "spirit", accuracy: 1, bonusRoll: () => "3d6",
            bonus: fight => 2 * highDice(fight.bonusDamageDice ?? []) },
        "HEAVEN’S FALL": { cost: 5, accuracy: -2 },
        "BLUDGEON": { cost: 2, accuracy: -1, bonus: fight => fight.hero.might },
        "OVERSWING": { cost: 3, accuracy: -1, bonus: fight => fight.hero.might },
        "PIERCING": { cost: 3, armourPierce: 1 },
        "BRINE": { cost: 2, effect: fight => addCounters(fight, "enemy", "drenched", 2, fight.strike?.targetIndex) },
        "SLASHING EDGE": { cost: 3, bonus: (fight, dice) => dice.filter(die => die === 6).length },
        "FAITHFUL GUARD": { cost: 2, resource: "spirit", accuracy: 1, effect: fight => { fight.faithfulGuard = fight.round + 1; } },
        "NIMBLE BLADE": { cost: 2, effect: (fight, dice) => { if (dice.includes(6)) fight.freeEvades++; } },
        "PENSIVE STRIKE": { cost: 1, effect: (fight, dice) => {
            if (dice.includes(6)) fight.hero.stamina++;
        } },
        "PUNCTURE": { cost: 2, effect: (fight, dice) =>
            addCounters(fight, "enemy", "bleed", 1 + dice.filter(die => die === 6).length, fight.strike?.targetIndex) },
        "UPLIFT": { cost: 1, resource: "spirit", automatic: true, bypass: true, effect: fight => { fight.hero.stamina += 4; } },
        "BLIND RAGE": { cost: 3, effect: fight => {
            addCounters(fight, "enemy", "venom", 1, fight.strike?.targetIndex);
            addCounters(fight, "enemy", "bleed", 1, fight.strike?.targetIndex);
            damage(fight, "hero", 1, true);
        } },
        "DEBILITATING SHOT": { ranged: true, bypass: true, effect: fight => strikeCounters(fight, "venom", 1) },
        "NATURE’S STING": { ranged: true, bypass: true, effect: fight => strikeCounters(fight, "venom", 2) }
    };

    function bonusDiceTotal(fight) {
        return (fight.bonusDamageDice ?? []).reduce((sum, die) => sum + die, 0);
    }

    function strikeWeapon(fight) {
        return fight.ranged || fight.loadout[Number(Boolean(fight.strike?.offHand))];
    }

    function strikeTarget(fight) {
        return targetOf(fight, "enemy", fight.strike?.targetIndex);
    }

    function strikeCounters(fight, status, amount) {
        if (amount) addCounters(fight, "enemy", status, amount, fight.strike?.targetIndex,
            fight.strike?.ranged ? rangedEffect : undefined);
    }

    const pistolAbilityIds = ["staggerShot", "explosiveShot", "ripshotRound", "unstableKnockback"];
    const stormCallerChoices = ["Storm Claw", "Wind Bullets", "Wind Rush"];
    const stormClaw = { cost: 2, strike: true, dice: "2d6", automatic: true, windRush: true };
    const poxActions = new Set([
        "ASHEN BRAND", "BARBED BITE", "BITING EDGE", "BLAZING TEETH", "BLEEDING EDGE", "BLEEDING MIND", "BLIND RAGE",
        "BLOOD DRIVE", "BLOOD SHOT", "BLOODSTREAM", "CORPSE FINGERS", "CRIMSON ARCS", "CURSED EDGE", "DEATH CUTS",
        "DEBILITATING SHOT", "EMBER SHARDS", "EYE STORM", "GRIM REAPER", "JADE TEETH", "MIDNIGHT KISS", "NATURE’S STING",
        "NATURE’S WRATH", "OATH BREAKER", "POISON LASH", "PUNCTURE", "RAZOR TOOTH", "REAPER", "RISING UPPERCUT",
        "RUPTURE", "SALTED WOUND", "SERPENT’S KISS", "SEVERING ARC", "SPIDER BITE", "SPINNING SLASH",
        "STRIKING VISAGE", "TAXCALAN KISS"
    ]);

    function canUsePoxFungus(fight) {
        if (fight.phase !== "applyHeroDamage" || fight.pending.length || fight.usages.poxFungus) return false;
        const strike = fight.strike;
        if (strike.elements?.some(element => fight.enemy.immuneElements?.includes(element))) return false;
        return poxActions.has(strike.rule) || strike.venom > 0 || strike.tidebrand ||
            (strike.weapon && actionCoatings(fight, strike.name).length > 0);
    }

    function actionCoatings(fight, action) {
        const coating = fight.itemActionStatuses?.[action];
        return typeof coating === "string" ? [coating] : coating ?? [];
    }

    function damagePools(fight) {
        const pools = fight.damagePools ?? [fight.lastRoll];
        const rule = weaponRules[fight.strike.rule];
        return pools.map((pool, index) => {
            const dice = pool.dice.map((die, position) => pool.replacements?.[position] ?? rule?.changeDice?.(die, fight) ?? die);
            const selected = fight.strike.chooseDice ? pool.selected ?? [] : dice.map((_, position) => position);
            const appliedDice = selected.map(position => dice[position]);
            const modified = dice.flatMap((die, position) => pool.modified?.includes(position) ||
                pool.rerolled?.includes(position) || pool.replacements?.[position] != null || die !== pool.dice[position] ? [position] : []);
            const appliedModified = selected.flatMap((position, index) => modified.includes(position) ? [index] : []);
            const baseModifier = pool.modifier ?? (pool.total - pool.dice.reduce((sum, die) => sum + die, 0));
            const modifier = baseModifier + (rule?.bonus?.(fight, appliedDice) ?? 0) + (fight.strike.damageBonus ?? 0) +
                (fight.strike.weapon ? fight.itemWeaponBonuses?.[strikeWeapon(fight)?.name] ?? 0 : 0) +
                (fight.strike.weapon && fight.hero.health <= 10 && equippedTrait(fight, "LAST STAND") ? 1 : 0) +
                (pistolAbilityIds.includes(fight.strike.id) && carriedTrait(fight, "TRIGGER HAPPY") ? 1 : 0) +
                (fight.bloodStoked?.round === fight.round ? fight.bloodStoked.amount : 0) +
                (fight.chargedAssaultRound === fight.round ? 2 : 0) +
                (fight.strike.windRush && fight.lastWindRush === fight.round - 1 ? fight.hero.will : 0) +
                (fight.strike.drenchedDamage ? strikeTarget(fight).counters.drenched : 0);
            return { index, dice, raw: pool.dice, modified, appliedDice, appliedModified, modifier,
                total: appliedDice.reduce((sum, die) => sum + die, modifier),
                ready: !fight.strike.chooseDice || appliedDice.length === fight.strike.chooseDice };
        });
    }

    function highestDamagePool(pools) {
        return pools.reduce((best, pool) => pool.total > best.total ? pool : best);
    }

    function canReposition(fight) {
        return fight.phase === "afterDefence" && !fight.pending.length && !fight.warSuit && !fight.hit &&
            fight.response === "evade" && fight.freeEvade && fight.repositionedRound !== fight.round &&
            fight.hero.stamina > 0 && fight.hero.spirit > 0 && equippedActions(fight).some(action =>
                hasPrintedTrait(action, "REPOSITION") && !missingElements(fight, action).length);
    }

    function reposition(fight) {
        if (!canReposition(fight)) throw Error("Reposition requires a successful free evade and both resources.");
        fight.hero.stamina--;
        fight.hero.spirit--;
        fight.repositionedRound = fight.round;
    }

    function equippedTrait(fight, name) {
        return !fight.warSuit && [...gearTraits(fight.armourItem), ...(fight.supplies?.talismans ?? []).flatMap(gearTraits),
            ...equippedActions(fight)].some(item => hasPrintedTrait(item, name));
    }

    const glyphNames = {
        "glyph of the adept": "glyph adept", "glyph of the diviner": "glyph diviner", "glyph of the stalker": "glyph stalker",
        "glyph of the tides": "glyph tides", "glyph of the worker": "glyph worker", "master glyph of the predator": "m glyph predator",
        "master glyph of reflection": "m glyph reflection", "master glyph of sacred wisdom": "m glyph wisdom"
    };

    function passiveKey(name) {
        const key = normalize(name);
        return glyphNames[key] ?? key;
    }

    function hasPassive(hero, name) {
        return hero.passives?.some(value => passiveKey(value) === passiveKey(name));
    }

    function passive(fight, name) {
        return !fight.warSuit && hasPassive(fight, name);
    }

    const permanentPassives = {
        "glyph worker": { resource: "stamina", amount: 1, max: "maxStamina", talent: "Forager" },
        "glyph diviner": { talent: "Insight" },
        "m glyph predator": { resource: "stamina", amount: 1, max: "maxStamina" },
        "m glyph reflection": { choices: ["Forager", "Insight", "Pictography"] },
        "m glyph wisdom": { resource: "will", amount: 1 },
        "moon limb": { resource: "spirit", amount: 1, max: "maxSpirit" },
        "scar of sacrifice": { resource: "health", amount: 2, max: "maxHealth" }
    };

    function passiveTalentChoices(hero, name) {
        const key = passiveKey(name);
        return hero.passiveAcquisitions?.includes(key) || hasPassive(hero, name) ? [] : permanentPassives[key]?.choices ?? [];
    }

    function recordPassive(hero, name, talent) {
        const key = passiveKey(name);
        if (key === "mind drench") throw Error("Apply Bitter Legacy to a weapon in Gear to use Mind Drench.");
        if (hasPassive(hero, name)) return;
        const rule = permanentPassives[key];
        if (rule && !hero.passiveAcquisitions?.includes(key)) {
            if (rule.choices && !rule.choices.includes(talent)) throw Error("Choose a talent granted by this passive.");
            if (rule.resource) hero[rule.resource] += rule.amount;
            if (rule.max) hero[rule.max] += rule.amount;
            const gained = rule.choices ? talent : rule.talent;
            if (gained && !hero.talents.includes(gained)) hero.talents.push(gained);
            (hero.passiveAcquisitions ??= []).push(key);
        }
        hero.passives.push(name);
    }

    function removePassive(hero, name) {
        const key = passiveKey(name);
        if (permanentPassives[key] && !hero.passiveAcquisitions?.includes(key)) (hero.passiveAcquisitions ??= []).push(key);
        hero.passives = hero.passives.filter(value => passiveKey(value) !== key);
    }

    function faceReplacements(fight, dice, allowShadowLuck = true) {
        const indices = dice.map((_, index) => index);
        const options = [];
        if (passive(fight, "Beyond the Grave") && !fight.usages.beyondTheGrave && indices.length) {
            options.push({ id: "beyondTheGrave", name: "Beyond the Grave", indices });
        }
        const ones = indices.filter(index => dice[index] === 1);
        if (allowShadowLuck && ones.length && fight.elements.includes("dark") && hasShadowLuck(fight)) {
            options.push({ id: "shadowLuck", name: "Shadow Luck", indices: ones });
        }
        return options;
    }

    function hasShadowLuck(fight) {
        return (fight.usages.shadowLuck?.count ?? 0) < 2 &&
            (passive(fight, "Shadow Luck") || equippedTrait(fight, "SHADOW LUCK"));
    }

    function useFaceReplacement(fight, id) {
        const stats = id === "beyondTheGrave" ? ["health", "stamina", "spirit"] : ["stamina", "spirit"];
        for (const stat of stats) fight.hero[stat] += 2;
        if (fight.broken) fight.brokenSpiritRestored = (fight.brokenSpiritRestored ?? 0) + 2;
        fight.usages[id] = { count: (fight.usages[id]?.count ?? 0) + 1, round: fight.round };
    }

    function brokenDiceOptions(fight) {
        return fight.phase === "brokenDamage" && !fight.pending.length && !fight.prone ?
            faceReplacements(fight, fight.lastRoll.dice) : [];
    }

    function brokenRollDamage(dice) {
        return dice.filter(die => die <= 2).reduce((sum, die) => sum + die, 0);
    }

    function replaceBrokenDie(fight, id, index) {
        if (!brokenDiceOptions(fight).some(option => option.id === id && option.indices.includes(index))) {
            throw Error("Choose an available replacement and a valid Broken die.");
        }
        fight.lastRoll.total += 6 - fight.lastRoll.dice[index];
        changeDie(fight.lastRoll, index, 6);
        fight.brokenDamage = brokenRollDamage(fight.lastRoll.dice);
        useFaceReplacement(fight, id);
    }

    function rerollBank(fight, id) {
        if (id === "fangedAbyss") return (fight.fangedRerolls ?? []).find(bank => bank.from <= fight.round && bank.count)?.count ?? 0;
        if (id === "darkFate") return fight.elements.includes("dark") ? fight.darkFate ?? 0 : 0;
        if (id === "charm") return !fight.usages.charm && equippedTrait(fight, "CHARM") ? 1 : 0;
        if (id === "purgingCharm") return !fight.usages.purgingCharm && equippedTrait(fight, "PURGING CHARM") ? 1 : 0;
        if (id === "rhythmicStrike") return fight.rhythmicRerolls ?? 0;
        return fight.dissonantRerolls ?? 0;
    }

    function spendReroll(fight, id) {
        if (id === "fangedAbyss") fight.fangedRerolls.find(bank => bank.from <= fight.round && bank.count).count--;
        else if (id === "darkFate") fight.darkFate--;
        else if (id === "charm") fight.usages.charm = { count: 1, round: fight.round };
        else if (id === "purgingCharm") {
            fight.usages.purgingCharm = { count: 1, round: fight.round };
            fight.hero.health += 2;
            queueCounterChoice(fight, "Purging Charm", "hero", statuses, 2, -1);
        } else if (id === "rhythmicStrike") fight.rhythmicRerolls--;
        else fight.dissonantRerolls--;
    }

    function damageAddons(fight) {
        if (fight.phase !== "applyHeroDamage" || fight.pending.length) return [];
        const strike = fight.strike;
        const target = strikeTarget(fight);
        const options = [];
        for (const item of availableRollSupplies(fight, "ballisticBonus")) {
            const effect = supplyEffects(fight.supplies.inventory[item.index])[0];
            if (fight.elements.includes("wind") && fight.hero.spirit >= 3 && !fight.usages[effect.id]) {
                options.push({ id: "supply:" + item.index, label: item.name + " · Add " + effect.dice + " damage" });
            }
        }
        if (canUsePoxFungus(fight)) {
            for (const item of availableRollSupplies(fight, "poxFungus")) {
                options.push({ id: "supply:" + item.index, label: item.name + " · Add 3 damage" });
            }
        }
        if (strike.weapon && !strike.bypass && !fight.usages.resonance &&
            strikeWeapon(fight)?.actions.some(action => hasPrintedTrait(action, "RESONANCE"))) {
            options.push({ id: "resonance", label: "Resonance · Ignore up to 3 armour" });
        }
        if (strike.rule === "MOONSICK FRENZY" && !strike.moonsickFrenzy) {
            for (const element of ["fire", "dark"].filter(value => fight.elements.includes(value))) {
                options.push({ id: "moonsick:" + element, label: "Remove " + element + " for +4 damage and frost" });
            }
        }
        if (strike.ranged && equippedTrait(fight, "AGILE SNIPER") && !fight.usages.agileSniper) {
            options.push({ id: "agileSniper", label: "Agile Sniper · Add 3 damage" });
        }
        if (passive(fight, "Tidebrand") && target.conditions.drenched && !fight.usages.tidebrand && fight.hero.spirit >= 2) {
            options.push({ id: "tidebrand", label: "Tidebrand · 2 spirit for 1d3 damage and venom" });
        }
        if ((equippedTrait(fight, "WIND BULLETS") || fight.stormCaller === "Wind Bullets") &&
            fight.elements.includes("wind") && !fight.usages.windBullets && fight.hero.spirit >= 3) {
            options.push({ id: "windBullets", label: "Wind Bullets · 3 spirit for +3 damage" });
        }
        if (strike.rule === "SEARING SWING" && !strike.searingSwing && fight.hero.stamina >= 1) {
            options.push(...defenceChoices("Spend 1 stamina for 1d3 damage and lower").map(option => ({ ...option, id: "searing:" + option.id })));
        }
        if (strike.rule === "CRACKLING PROD" && !strike.bypass && fight.hero.counters.lightning >= 2) {
            options.push({ id: "cracklingProd", label: "Spend 2 lightning to ignore armour" });
        }
        if (strike.rule === "RISING UPPERCUT") {
            if (!strike.uppercutBleed && fight.hero.stamina > 0) options.push({ id: "uppercutBleed", label: "Spend 1 stamina to apply bleed" });
            if (!strike.uppercutDamage && fight.freeEvades > 0) options.push({ id: "uppercutDamage", label: "Spend 1 free evade for +2 damage" });
        }
        if (strike.rule === "IGNITION") {
            for (const status of statuses) {
                if (target.counters[status]) options.push({ id: "ignition:" + status, label: "Remove 1 " + status + " for +1 damage" });
            }
        }
        if (strike.rule === "BLOOD BURST" && !strike.bloodBurstDice) {
            for (let amount = 1; amount <= target.counters.bleed; amount++) {
                options.push({ id: "bloodBurst:" + amount, label: "Remove " + amount + " bleed and roll " + amount + "d6" });
            }
        }
        return options;
    }

    function useDamageAddon(fight, id, random = Math.random) {
        if (!damageAddons(fight).some(option => option.id === id)) throw Error("That damage option is unavailable.");
        if (id.startsWith("supply:")) return useSupply(fight, "inventory", +id.slice(7), random);
        const strike = fight.strike;
        let bonus = 0;
        if (id === "resonance") {
            fight.usages.resonance = { count: 1, round: fight.round };
            strike.resonance = 3;
        } else if (id.startsWith("moonsick:")) {
            fight.elements = fight.elements.filter(element => element !== id.split(":")[1]);
            strike.moonsickFrenzy = true;
            bonus = 4;
        } else if (id === "agileSniper") {
            fight.usages.agileSniper = { count: 1, round: fight.round };
            bonus = 3;
        } else if (id === "tidebrand") {
            fight.hero.spirit -= 2;
            fight.usages.tidebrand = { count: 1, round: fight.round };
            strike.tidebrand = true;
            bonus = rollHero("1d3", random, "Tidebrand damage").total;
        } else if (id === "windBullets") {
            fight.hero.spirit -= 3;
            fight.usages.windBullets = { count: 1, round: fight.round };
            bonus = 3;
        } else if (id.startsWith("searing:")) {
            fight.hero.stamina--;
            strike.searingSwing = rollHero("1d3", random, "Searing Swing damage").total;
            bonus = strike.searingSwing;
            defencePenalty(fight, -1, [id.split(":")[1]]);
        } else if (id === "cracklingProd") {
            changeCounter(fight, "hero", "lightning", -2);
            strike.bypass = true;
        } else if (id === "uppercutBleed") {
            fight.hero.stamina--;
            strike.uppercutBleed = true;
        } else if (id === "uppercutDamage") {
            fight.freeEvades--;
            strike.uppercutDamage = true;
            bonus = 2;
        } else if (id.startsWith("ignition:")) {
            changeCounter(fight, "enemy", id.split(":")[1], -1, strike.targetIndex);
            bonus = 1;
        } else if (id.startsWith("bloodBurst:")) {
            const amount = Number(id.split(":")[1]);
            changeCounter(fight, "enemy", "bleed", -amount, strike.targetIndex);
            strike.bloodBurstDice = rollHero(amount + "d6", random, "Blood Burst damage").dice;
            bonus = strike.bloodBurstDice.filter(die => die <= 3).reduce((sum, die) => sum + die, 0);
        }
        strike.damageBonus = (strike.damageBonus ?? 0) + bonus;
    }

    function damageDiceOptions(fight) {
        if (fight.phase !== "applyHeroDamage" || !fight.damagePools) return [];
        const trait = name => equippedTrait(fight, name);
        const rule = weaponRules[fight.strike.rule];
        const options = [];
        const rerolls = ["damageReroll", "charmSupply"].flatMap(kind => availableRollSupplies(fight, kind));
        for (const pool of damagePools(fight)) {
            const all = pool.dice.map((_, index) => index);
            const offer = (id, name, indices, min, max) => {
                if (indices.length >= min) options.push({ id, name, pool: pool.index, indices, min, max });
            };
            for (const [id, name] of [["fangedAbyss", "Fanged Abyss"], ["charm", "Charm"], ["rhythmicStrike", "Rhythmic Strike"], ["purgingCharm", "Purging Charm"]]) {
                if (rerollBank(fight, id)) offer(id, name + " · reroll one damage die", all, 1, 1);
            }
            for (const supply of rerolls) {
                const allDice = supplyEffects(fight.supplies.inventory[supply.index]).some(effect => effect.all);
                if (all.length) options.push({ id: "supply:" + supply.index, name: supply.name, pool: pool.index,
                    indices: all, min: 1, max: allDice ? all.length : 1 });
            }
            if (rule?.extraDie && !fight.extraDamageDie && pool.raw.some(die => die >= 5)) {
                offer("doubleJab", "Roll extra damage die", [], 0, 0);
            }
            if (fight.strike.chooseDice) {
                offer("choose", "Choose two damage dice", all, fight.strike.chooseDice, fight.strike.chooseDice);
                if (!fight.damageRerolled) offer("earthFall", "Reroll one die", all, 1, 1);
            }
            if (rule?.burningStep && fight.freeEvades > 0 && !fight.strike.burningStep) {
                offer("burningStep", "Spend one free evade to add Will", [], 0, 0);
            }
            const remaining = all.filter(position => !fight.damagePools[pool.index].rerolled?.includes(position));
            if (rule?.reroll === "midnightKiss" && fight.hero.health > 0) {
                offer("midnightKiss", "Reroll damage dice (1 HP each)", remaining, 1, Math.min(fight.hero.health, remaining.length));
            }
            if (rule?.reroll === "poisonLash" && strikeTarget(fight).conditions.venom) {
                offer("poisonLash", "Reroll damage dice", remaining, 1, remaining.length);
            }
            if (trait("CRITICAL STRIKE") && !fight.usages.criticalStrike) {
                offer("criticalStrike", "Critical Strike", all.filter(index => pool.raw[index] === 1 && pool.dice[index] !== 6), 1, all.length);
            }
            if (fight.strike.ranged && trait("CRITICAL SHOT") && !fight.usages.criticalShot && fight.hero.stamina >= 1 && all.length) {
                offer("criticalShot", "Critical Shot", [], 0, 0);
            }
            if (trait("HARMONIC RECALL") && !fight.usages.harmonicRecall && all.length) {
                offer("harmonicRecall", "Harmonic Recall", all.filter(index => pool.dice[index] < Math.max(...pool.dice)), 1, 3);
            }
            for (const replacement of faceReplacements(fight, pool.dice)) offer(replacement.id, replacement.name, replacement.indices, 1, 1);
        }
        return options;
    }

    function modifyDamageDice(fight, id, index, indices = [], random = Math.random) {
        const option = damageDiceOptions(fight).find(choice => choice.id === id && choice.pool === index);
        if (fight.pending.length || !option || new Set(indices).size !== indices.length || indices.length < option.min || indices.length > option.max ||
            indices.some(position => !option.indices.includes(position))) throw Error("Choose valid dice for this ability.");
        const pool = fight.damagePools[index];
        const sides = Number(diceRoll.exec(fight.strike.dice)?.[2]);
        if (id.startsWith("supply:")) return useSupply(fight, "inventory", +id.slice(7), random, { pool: index, indices });
        if (["fangedAbyss", "charm", "rhythmicStrike", "purgingCharm"].includes(id)) {
            spendReroll(fight, id);
            changeDie(pool, indices[0], roll("1d" + sides, random).total);
            delete pool.replacements?.[indices[0]];
        } else if (id === "burningStep") {
            fight.freeEvades--;
            fight.strike.burningStep = true;
            fight.strike.damageBonus = (fight.strike.damageBonus ?? 0) + fight.hero.will;
        } else if (id === "choose") pool.selected = [...indices];
        else if (id === "earthFall") {
            changeDie(pool, indices[0], roll("1d6", random).total);
            delete pool.replacements?.[indices[0]];
            delete pool.selected;
            fight.damageRerolled = true;
        } else if (id === "doubleJab") {
            changeDie(pool, pool.dice.length, roll("1d" + sides, random).total);
            fight.extraDamageDie = true;
        } else if (id === "midnightKiss" || id === "poisonLash") {
            if (id === "midnightKiss") spendHeroHealth(fight, indices.length);
            for (const position of indices) {
                changeDie(pool, position, roll("1d" + sides, random).total);
                delete pool.replacements?.[position];
            }
            (pool.rerolled ??= []).push(...indices);
        } else {
            if (id === "criticalShot") {
                fight.hero.stamina--;
                indices = pool.dice.map((_, position) => position);
            }
            const value = id === "harmonicRecall" ? Math.max(...damagePools(fight)[index].dice) : 6;
            for (const position of indices) (pool.replacements ??= {})[position] = value;
            if (["beyondTheGrave", "shadowLuck"].includes(id)) useFaceReplacement(fight, id);
            else fight.usages[id] = { count: 1, round: fight.round };
        }
    }

    function gearTraits(item) {
        return item?.traits ?? (item?.details ?? []).map(name => ({ name }));
    }

    function isCursedItem(item) {
        return Boolean(item && (normalize(item.name) === "sorcerers tear" ||
            gearTraits(item).some(trait => hasPrintedTrait(trait, "CURSED EYE"))));
    }

    function effectiveTalents(hero) {
        const journal = hero.inventory.some(item => gearTraits(item).some(trait => hasPrintedTrait(trait, "PICTOGRAPHY TALENT")));
        return [...new Set([...hero.talents, ...(journal ? ["Pictography"] : [])])];
    }

    function transcribeCodex(hero, itemIndex, codexIndex) {
        const item = hero.inventory[itemIndex];
        const original = hero.codices[codexIndex];
        if (!original || !item?.uses || !gearTraits(item).some(trait => hasPrintedTrait(trait, "TRANSCRIBE"))) {
            throw Error("Choose a carried Inking Set and an owned codex.");
        }
        if (hero.codices.length >= 6) throw Error("The codex slots are full.");
        const duplicate = copy(original);
        duplicate.uses = 1;
        duplicate.barter = 0;
        delete duplicate.persistent;
        if (duplicate.details) duplicate.details = duplicate.details.filter(detail => detail !== "(PERSISTENT)");
        if (duplicate.traits) duplicate.traits = duplicate.traits.filter(trait => trait.name !== "(PERSISTENT)");
        hero.codices.push(duplicate);
        if (!--item.uses) hero.inventory.splice(itemIndex, 1);
    }

    function canEchoHolding(hero) {
        return !hero.echoHoldingUsed && hasPassive(hero, "Echo of Holding");
    }

    function narrativeLoss(hero, key, index, saveItem = false) {
        if (!["inventory", "codices"].includes(key) || !hero[key][index]) throw Error("Choose a carried item or codex.");
        if (isCursedItem(hero[key][index])) throw Error("The Sorcerer’s Tear cannot be removed.");
        if (saveItem) {
            if (!canEchoHolding(hero)) throw Error("Echo of Holding has already been used or is unavailable.");
            hero.echoHoldingUsed = true;
        } else hero[key].splice(index, 1);
    }

    function useBrotulaRoe(hero, index) {
        const item = hero.inventory[index];
        if (!item?.uses || normalize(item.name) !== "brotula roe") throw Error("Choose carried Brotula Roe with a charge.");
        if (!--item.uses) hero.inventory.splice(index, 1);
    }

    function redeemFoolsGlamour(hero, index, value) {
        const item = hero.inventory[index];
        if (!item || normalize(item.name) !== "everbright gems" || !Number.isInteger(value) || value < 0) {
            throw Error("Choose carried Everbright Gems and enter the printed barter value.");
        }
        hero.inventory.splice(index, 1);
        return value;
    }

    function isTalisman(item, catalog = []) {
        if (!item) return false;
        if (item.gearType) return item.gearType === "talisman";
        if (item.id) return item.id.startsWith("talismans-");
        return catalog.some(entry => normalize(entry.name) === normalize(item.name));
    }

    function moveTalisman(hero, from, index, catalog = []) {
        const item = hero[from]?.[index];
        if (!item || !["inventory", "talismans"].includes(from) || (from === "inventory" && !isTalisman(item, catalog))) {
            throw Error("Choose a talisman to move.");
        }
        const to = from === "inventory" ? "talismans" : "inventory";
        const limit = to === "talismans" ? 2 : 12;
        if (hero[to].length >= limit) throw Error(to === "talismans" ? "Both talisman slots are full." : "Your inventory is full.");
        hero[from].splice(index, 1);
        hero[to].push({ ...item, gearType: "talisman" });
    }

    function augmentEffect(augment) {
        const text = augment.details.join(" ").replace(/^\((.*)\)$/, "$1");
        const gives = /^GIVE A (\w+) THE (.+) ABILITY$/.exec(text);
        const adds = /^(?:ADD|GIVE) (.+) TO AN? (.+?)(?: ITEM)?$/.exec(text);
        if (gives) return { targets: [gives[1]], ability: gives[2], health: 0, damage: 0 };
        if (!adds) throw Error("This augment has no recognized effect.");
        const [, effect, target] = adds;
        const bonus = /^\+(\d+) (HEALTH|DAMAGE)(?: AND (.+))?$/.exec(effect);
        return { targets: target.split(" OR "), ability: bonus ? bonus[3] : effect.replace(/^THE | ABILITY$/g, ""),
            health: bonus?.[2] === "HEALTH" ? +bonus[1] : 0, damage: bonus?.[2] === "DAMAGE" ? +bonus[1] : 0 };
    }

    function applyAugment(item, slot, augment) {
        const effect = augmentEffect(augment);
        const isWeapon = slot === "weapon" && item.kind !== "SHIELD";
        const type = isWeapon ? (item.kind.includes("(RANGED)") ? "RANGED WEAPON" : "WEAPON") :
            slot === "weapon" ? "SHIELD" : slot.toUpperCase();
        if (!effect.targets.some(target => target === type || (target === "WEAPON" && isWeapon))) {
            throw Error("This gear does not meet the augment’s requirements.");
        }
        const updated = copy(item);
        (updated.augments ??= []).push(augment.name);
        if (effect.health) updated.health = (updated.health ?? 0) + effect.health;
        if (effect.damage) updated.damageBonus = (updated.damageBonus ?? 0) + effect.damage;
        if (effect.ability) {
            const traits = slot === "weapon" ? updated.actions : (updated.traits ??= gearTraits(updated));
            if (!traits.some(trait => trait.name === effect.ability)) traits.push({ name: effect.ability });
        }
        return updated;
    }

    function preserveAugment(hero, index, augment) {
        const vessel = hero.inventory[index];
        if (!vessel?.uses || !gearTraits(vessel).some(trait => hasPrintedTrait(trait, "PRESERVATION"))) {
            throw Error("A carried Amber Vessel is required.");
        }
        augmentEffect(augment);
        hero.inventory[index] = { ...copy(augment), uses: 1, preservedAugment: true };
    }

    function bindAugment(hero, slot, index, augment, talismanCatalog, preservedIndex) {
        if (!["armour", "weapon", "talisman"].includes(slot)) throw Error("Choose an equipment slot.");
        if (preservedIndex != null) {
            augment = hero.inventory[preservedIndex];
            if (!augment?.preservedAugment) throw Error("Choose a carried preserved augment.");
        }
        const key = slot === "weapon" ? "weapons" : "talismans";
        const gear = slot === "armour" ? hero.armourItem : hero[key][index];
        if (!gear) throw Error("Choose owned equipment.");
        const updated = applyAugment(gear, slot, augment);
        if (slot === "talisman") {
            updated.health = talismanHealthBonus([gear], talismanCatalog) + augmentEffect(augment).health;
        }
        if (slot === "armour") hero.armourItem = updated;
        else hero[key][index] = updated;
        if (preservedIndex != null) hero.inventory.splice(preservedIndex, 1);
    }

    function hasPrintedTrait(item, name) {
        return !item.ruleText && item.name.toUpperCase().split(" (")[0] === name;
    }

    function equippedActions(fight) {
        if (fight.ranged) return fight.ranged.actions;
        const [main, off] = fight.loadout;
        const access = off?.kind === "SHIELD" || off?.actions.some(action => hasPrintedTrait(action, "DUAL WIELD"));
        return [...(main?.actions ?? []), ...(access ? off?.actions ?? [] :
            (off?.actions ?? []).filter(action => action.name === fight.offHandAction ||
                (off?.augments?.includes("GRAVE MOMENTUM") && hasPrintedTrait(action, "GRAVE MOMENTUM"))))];
    }

    function supportedActions(fight, reactions = false) {
        if (fight.warSuit) return [{ name: "War-suit strike", dice: "2d6+2", attribute: "might", cost: 0, warSuit: true }];
        const ranged = Boolean(fight.ranged);
        const actions = equippedActions(fight).flatMap(action => {
            if (action.ruleText) return [];
            const ruleName = action.name.toUpperCase();
            const printed = weaponRules[ruleName];
            const rule = printed && Boolean(printed.ranged) === ranged ? printed : null;
            if (Boolean(rule?.reaction) !== reactions) return [];
            if ((!action.dice && !rule?.dice && !rule?.flatDamage) || (!rule && action.cost == null)) return [];
            const resource = action.resource ?? rule?.resource ?? "stamina";
            const graftedSnare = ruleName === "ARTERIAL SNARE" && fight.hero.might >= 6 && equippedTrait(fight, "GRAFTED FLESH");
            const offHand = !ranged && Boolean(fight.loadout[1]?.actions.includes(action));
            const sourceBook = (fight.ranged ?? fight.loadout[Number(offHand)])?.book;
            return [{ ...action, offHand, sourceBook, dice: action.dice ?? rule?.dice,
                elements: rule?.elements ?? action.elements, cost: ranged ? 0 : (action.cost ?? (graftedSnare ? 2 : rule.cost)), ranged, weapon: true,
                id: rule?.id, limit: rule?.limit, dry: rule?.dry, costs: action.costs ?? rule?.costs, healDamage: rule?.healDamage,
                bypass: action.bypass ?? rule?.bypass ?? ranged, resource,
                attribute: resource === "spirit" ? "will" : "might",
                automatic: rule?.automatic ?? false, rule: rule ? ruleName : null,
                damageBonus: ranged ? fight.ranged.damageBonus ?? 0 : 0 }];
        });
        if (reactions) return actions;
        if (fight.stormCaller === "Storm Claw" && !isEncounter(fight, 4, 369)) {
            actions.push({ ...stormClaw, name: "Storm Claw", resource: "spirit", attribute: "will", elements: ["wind"] });
        }
        if (!ranged && !isEncounter(fight, 4, 369)) {
            for (const item of fight.supplies?.talismans ?? []) {
                for (const trait of gearTraits(item)) {
                    const match = /^(STONING|CONFLAGRATION|ECLIPSE)(?: \((\d+D\d+(?:\+\d+)?)(?:, [^)]+)?\))?$/i.exec(trait.name);
                    if (!match || trait.ruleText) continue;
                    const name = match[1].toUpperCase();
                    const rule = weaponRules[name];
                    if (!rule.dice && !match[2]) continue;
                    actions.push({ name, rule: name, dice: (match[2] ?? rule.dice).toLowerCase(), resource: "spirit",
                        attribute: "will", cost: rule.cost, elements: rule.elements ?? [], bypass: rule.bypass ?? false, id: rule.id });
                }
            }
        }
        if (!ranged && isEncounter(fight, 1, 514) && !fight.usages.flameBorn) actions.push({
            name: "Flame-born", dice: "2d3", cost: 0, resource: "spirit", automatic: true, bypass: true, id: "flameBorn", healDamage: true
        });
        if (!ranged && isEncounter(fight, 4, 119) && !fight.usages.luckyShot) actions.push({
            name: "One Lucky Shot", dice: "2d6", cost: 0, resource: "spirit", attribute: "will", id: "luckyShot", bypass: true
        });
        return actions;
    }

    function redAttack(fight) {
        const attack = currentAttack(fight);
        return Boolean(attack && attack.parry == null && (attack.evade != null || attack.damage !== "-"));
    }

    function matadorCounter(fight) {
        if (fight.phase !== "defend" || !redAttack(fight) || fight.ranged || fight.warSuit ||
            fight.prone || fight.broken || fight.pending.length || fight.matadorRound === fight.round) return null;
        return supportedActions(fight, true).find(action => canAffordStrike(fight, action)) ?? null;
    }

    function useMatadorCounter(fight) {
        const action = matadorCounter(fight);
        if (!action) throw Error("Matador’s Counter requires an available unblockable attack.");
        strike(fight, action);
    }

    function savageCounter(fight) {
        if (fight.warSuit || fight.phase !== "defend" || fight.prone || fight.broken || fight.ranged || !fight.freeEvades ||
            currentAttack(fight)?.parry != null || currentAttack(fight)?.evade == null) return null;
        return equippedActions(fight).find(action => hasPrintedTrait(action, "SAVAGE COUNTER") && action.dice &&
            !missingElements(fight, action).length) ?? null;
    }

    function useSavageCounter(fight) {
        const action = savageCounter(fight);
        if (!action) throw Error("Savage Counter requires a free evade against an unblockable attack.");
        fight.freeEvades--;
        fight.response = "counter";
        fight.hit = false;
        fight.phase = "attack";
        strike(fight, { ...action, cost: 0, automatic: true, weapon: true });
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

    function combatHands(item, might) {
        return might >= 6 && item?.actions.some(action => hasPrintedTrait(action, "GRAFTED FLESH")) ? 1 : item?.hands;
    }

    function start(hero, enemy, loadout, elements, offHandAction = null, talismanCatalog = [], scene = {}) {
        if (!enemy.actions.length) throw Error("Add at least one enemy attack.");
        let [main, off] = loadout;
        const ranged = main?.kind.includes("(RANGED)") ? copy(main) : null;
        if (ranged && !ranged.ammo) throw Error("This ranged weapon has no ammunition left.");
        if (ranged) main = hero.weapons.find(item => !item.kind.includes("(RANGED)") && (!off || item.id !== off.id)) ?? null;
        const hands = item => combatHands(item, hero.might);
        if (off && (!main || hands(main) !== 1 || hands(off) !== 1 ||
            (!hero.talents.includes("Dual Wielding") && off.kind !== "SHIELD"))) {
            throw Error("Equip two one-handed items. A second weapon requires Dual Wielding.");
        }
        if ([main, off].some(item => item?.actions.some(action => hasPrintedTrait(action, "IMMOVABLE MASS"))) && hero.might < 6) {
            throw Error("Immovable Mass requires +6 Might.");
        }
        if (main?.id && main.id === off?.id) throw Error("Choose two different items.");
        const encounterId = enemy.book + ":" + enemy.entry;
        if (encounterId === "2:68" && (normalize(main?.name ?? "") !== "espada de dios" || off || ranged)) {
            throw Error("This encounter requires Espada de Dios as the only equipped weapon.");
        }
        if (encounterId === "4:369" && !ranged) throw Error("This encounter requires a ranged weapon.");
        if (["3:148", "3:422"].includes(encounterId) && ranged) throw Error("This encounter does not allow this ranged loadout.");
        if (encounterId === "3:422" && [main, off].some(item => item && hands(item) !== 1)) {
            throw Error("This encounter allows only one-handed weapons.");
        }
        if (encounterId === "4:178" && [main, off].some(item => item?.kind === "SHIELD")) {
            throw Error("This encounter does not allow a shield.");
        }
        if (hero.passives.some(name => normalize(name) === "artificer arm") && (off || main?.kind === "SHIELD")) {
            throw Error("Artificer Arm prevents shields and dual wielding.");
        }
        const weapons = copy([main, off]);
        const healthBonus = talismanHealthBonus(hero.talismans, talismanCatalog) + (hero.armourItem?.health ?? 0);
        const health = hero.health + healthBonus;
        const maxHealth = Math.max(1, health, hero.maxHealth + healthBonus);
        const heroEffects = effects();
        if (gearTraits(hero.armourItem).some(trait => hasPrintedTrait(trait, "INSULATED"))) {
            heroEffects.immune.push("frost");
        }
        const fight = {
            baseline: { health, stamina: hero.stamina, spirit: hero.spirit },
            hero: { ...heroEffects, health, maxHealth, stamina: hero.stamina, spirit: hero.spirit,
                armour: hero.armour, might: hero.might, agility: hero.agility, will: hero.will },
            enemy: { ...copy(enemy), ...effects(), maxHealth: enemy.maxHealth ?? enemy.health },
            round: 1, cursor: 0, phase: "roundStart", freeEvades: hero.agility,
            elements: [], invocationUsed: elements.length > 0,
            loadout: weapons, ranged, rangedChoice: ranged,
            ammo: ranged?.ammo ?? 0, attackIndex: null, offHandAction,
            usages: {}, abilities: [], nextModifier: 0, pending: [], lastRoll: null, outcome: null,
            prone: false, broken: false, response: null, hit: false, freeEvade: false,
            attackModifier: 0, frozenAttackBonus: 0, enemyPhase: 0, targetIndex: 0,
            supplies: {}, supplyUsed: {}, armourItem: copy(hero.armourItem ?? null),
            keywords: [...hero.keywords], talents: effectiveTalents(hero), passives: [...hero.passives], special: [...hero.special],
            attachment: hero.attachment, attrition: hero.attrition ?? 0
        };
        if (enemy.book === 3 && scene.spiritTalk && hasPassive(hero, "Spirit Talk")) fight.spiritTalk = true;
        if (fight.loadout.some(item => item?.kind === "PISTOL")) {
            const equipped = new Set(fight.loadout.filter(item => item?.kind === "PISTOL").map(weaponIdentity));
            fight.reservePistols = copy(hero.weapons.filter(item => item.kind === "PISTOL" && !equipped.has(weaponIdentity(item))));
        }
        syncCombatSupplies(fight, hero);
        if (carriedTrait(fight, "FLOURISH")) fight.flourishWeapons = copy(hero.weapons);
        if (passive(fight, "Moon Radiant")) fight.hero.immune.push("curse");
        if (passive(fight, "Mictlan Curse") && hasKeyword(fight, "black bite")) {
            addCounters(fight, "hero", "venom", 2);
            addCounters(fight, "hero", "curse", 2);
        }
        if (equippedTrait(fight, "DROWNED BLESSING")) fight.hero.immune.push("drenched");
        if (elements.length) applyInvocationElements(fight, elements);
        if (enemy.needsHealth && !enemy.health) throw Error("Enter the opponent’s remaining health from the book.");
        const multiple = enemy.rules?.some(rule =>
            /(?:health values represent each|each sister has|health total for each head)/i.test(rule.text));
        if (multiple && enemy.healthPools?.length > 1) {
            const names = { "2:204": ["Teotal", "Tazola"], "2:230": ["Becerillo", "Leoncio"], "2:310": ["Head 1", "Head 2"] };
            fight.enemy.targets = enemy.healthPools.map((health, index) => ({
                ...effects(), health, maxHealth: health, name: names[enemy.book + ":" + enemy.entry]?.[index] ?? "Target " + (index + 1)
            }));
            syncEnemyHealth(fight);
            fight.enemy.maxHealth = fight.enemy.health;
        }
        for (const rule of enemy.rules ?? []) {
            const effect = enemyAbility(rule);
            if (effect.type === "immune") {
                fight.enemy.immune.push(...effect.statuses);
                for (const target of fight.enemy.targets ?? []) target.immune.push(...effect.statuses);
            }
            if (effect.type === "setup" && hero.keywords.some(keyword => normalize(keyword) === effect.keyword)) {
                if (effect.health != null) fight.enemy.health = fight.enemy.maxHealth = effect.health;
                if (effect.armour != null) fight.enemy.armour = effect.armour;
            }
            if (effect.type === "initialCounters") addCounters(fight, "hero", effect.status, effect.amount);
            if (effect.type === "initialCondition") fight.hero.conditions[effect.status] = true;
            if (effect.type === "elementImmune") (fight.enemy.immuneElements ??= []).push(effect.element);
        }
        if (isEncounter(fight, 4, 177)) fight.freeEvades++;
        if (isEncounter(fight, 4, 127)) fight.enemy.armour = 8;
        if (isEncounter(fight, 3, 498)) fight.enemy.skins = 4;
        if (isEncounter(fight, 1, 345)) Object.assign(fight.hero, { health: 14, maxHealth: 20 });
        if (isEncounter(fight, 2, 318) && hasKeyword(fight, "critical")) {
            Object.assign(fight.enemy, { health: 95, maxHealth: 95 });
            addCounters(fight, "enemy", "bleed", 1);
        }
        if (isEncounter(fight, 4, 272) && fight.keywords.some(keyword => normalize(keyword) === "raptor")) {
            fight.enemy.health -= 30;
            fight.enemy.maxHealth = fight.enemy.health;
        }
        if (isEncounter(fight, 3, 355)) fight.recoverSupplies = {
            inventory: copy(fight.supplies.inventory), codices: copy(fight.supplies.codices)
        };
        if (isEncounter(fight, 3, 143)) {
            for (const stat of ["stamina", "spirit"]) fight.hero[stat] = Math.max(0, fight.hero[stat] - 2);
        }
        if (["3:143", "3:511"].includes(encounterId) && hasKeyword(fight, "darted")) {
            addCounters(fight, "hero", "venom", 2);
        }
        if (encounterId === "4:350") {
            fight.enemy.immune.push("bleed", "frost", "venom");
            if (hasKeyword(fight, "fracture")) Object.assign(fight.enemy, { health: 80, maxHealth: 80, armour: 7 });
        }
        if (encounterId === "4:419" && scene.warSuit) {
            fight.warSuit = { hero: copy(fight.hero), ranged: fight.ranged };
            Object.assign(fight.hero, { health: 12, maxHealth: 12, agility: 4, might: 6, armour: 4, immune: [...statuses] });
            fight.freeEvades = 4;
            fight.ranged = null;
        }
        if (encounterId === "3:498" && scene.stingroot) fight.stingroot = true;
        if (equippedTrait(fight, "ABYSSAL ROT")) {
            addCounters(fight, "enemy", "drenched", 1);
            addCounters(fight, "enemy", "curse", 2);
        }
        if (passive(fight, "Ash Limb")) addCounters(fight, "hero", "bleed", 1);
        if (passive(fight, "Moon Limb")) {
            addCounters(fight, "hero", "frost", 1);
            addCounters(fight, "enemy", "frost", 1);
        }
        if (passive(fight, "Spirit Roots")) fight.pending.push({ kind: "spiritRoots" });
        if (passive(fight, "Cursed Eye") || hero.inventory.some(isCursedItem) || hero.stash?.some(isCursedItem)) {
            addCounters(fight, "hero", "frost", 2);
        }
        if (equippedTrait(fight, "SUREFOOTED")) fight.freeEvades++;
        if (equippedTrait(fight, "LEAP OF FAITH")) fight.freeEvades++;
        if (equippedTrait(fight, "BLOOD TITHE")) addCounters(fight, "enemy", "bleed", 1);
        if (equippedTrait(fight, "BRIGHT SPARK")) fight.hero.spirit += 2;
        if (equippedTrait(fight, "LUCID FLAME")) {
            fight.hero.stamina += 2;
            fight.hero.spirit += 2;
        }
        if (hasKeyword(fight, "tainted")) {
            for (const trait of ["Dream Haze", "Spore Burn"]) {
                if (passive(fight, trait)) fight.freeEvades = Math.max(0, fight.freeEvades - 1);
            }
        }
        return fight;
    }

    function leaveWarSuit(fight) {
        delete fight.roundHealthLoss;
        const { stamina, spirit } = fight.hero;
        const spentEvades = 4 - fight.freeEvades;
        fight.hero = { ...fight.warSuit.hero, stamina, spirit };
        fight.freeEvades = Math.max(0, fight.hero.agility - spentEvades);
        fight.ranged = fight.warSuit.ranged;
        delete fight.warSuit;
    }

    function targetOf(fight, side, index = fight.targetIndex) {
        return side === "enemy" ? (fight.enemy.targets?.[index] ?? fight.enemy) : fight.hero;
    }

    function syncEnemyHealth(fight) {
        if (fight.enemy.targets) {
            if (isEncounter(fight, 2, 230) && fight.enemyPhase === 0 && livingTargets(fight) === 1) {
                fight.enemy.targets.find(target => target.health > 0).health += 5;
                phaseChange(fight, 1);
            }
            fight.enemy.health = fight.enemy.targets.reduce((total, target) => total + target.health, 0);
            if (isEncounter(fight, 2, 204) && livingTargets(fight) === 1) fight.enemy.defence = 7;
            if (!fight.enemy.targets[fight.targetIndex].health) {
                const next = fight.enemy.targets.findIndex(target => target.health > 0);
                if (next >= 0) fight.targetIndex = next;
            }
        }
    }

    function selectTarget(fight, index) {
        if (fight.heroRollReview) throw Error("Resolve the current die roll first.");
        if (!fight.enemy.targets?.[index]?.health) throw Error("Choose a living enemy target.");
        fight.targetIndex = index;
    }

    function supplyEffects(item) {
        const text = gearTraits(item).map(trait => trait.ruleText || trait.name).join(" ")
            .toUpperCase().replace(/^\((.*)\)$/, "$1");
        const named = {
            "PURIFICATION": { kind: "purification" }, "EXECUTION": { kind: "execution" },
            "POISON CLOUD": { kind: "poisonCloud" }, "ONE SHOT": { kind: "oneShot" },
            "FLASH IN THE PAN": { kind: "flashInThePan" }, "FICKLE FATES": { kind: "fickleFates" },
            "CHAIN LIGHTNING": { kind: "chainLightning" }, "GNAT SWARM": { kind: "gnatSwarm" },
            "POX FUNGUS": { kind: "poxFungus" },
            "CHARM": { kind: "charmSupply" }, "WATCHFUL GAZE": { kind: "watchfulGaze" },
            "FIRE AURA": { kind: "fireAura" }, "WIND BULLETS (WIND)": { kind: "ballisticBonus", id: "windBullets", dice: "3" },
            "STORM BULLETS (WIND)": { kind: "ballisticBonus", id: "stormBullets", dice: "1d3+3" },
            "IMPROVED CONCENTRATION": { kind: "combatSpell", rule: "IMPROVED CONCENTRATION" },
            "TIDAL POOL (2D6+3, WATER)": { kind: "combatSpell", rule: "TIDAL POOL", dice: "2d6+3", elements: ["water"] },
            "REROLL ANY/ALL DAMAGE DICE. APPLY 2 VENOM TO YOUR HERO": { kind: "damageReroll", all: true, venom: 2 }
        }[text];
        if (named) return [named];
        const coat = /^GIVE A COMBAT MOVE (BLEED|VENOM) FOR ONE COMBAT$/.exec(text);
        if (coat) return [{ kind: "actionStatus", status: coat[1].toLowerCase() }];
        if (text === "GIVE A WEAPON +1 DAMAGE FOR ONE COMBAT") return [{ kind: "weaponBoost" }];
        if (text === "ADD 2 TO AN EVADE ROLL") return [{ kind: "evadeRoll", amount: 2 }];
        if (text === "REROLL A DAMAGE DIE") return [{ kind: "damageReroll" }];
        if (text === "REMOVE ANY TWO COUNTERS") return [{ kind: "counterChoice", types: statuses, remaining: 2, change: -1 }];
        if (text === "REMOVE 2 VENOM OR 2 CURSE COUNTERS") {
            return [{ kind: "counterChoice", types: ["venom", "curse"], remaining: 1, change: -2 }];
        }
        if (text === "BLOODLETTING") return [
            { kind: "resource", stat: "health", amount: "2", loss: true },
            { kind: "resource", stat: "spirit", amount: "6" }
        ];
        if (text === "RELENTLESS BARRAGE") return [{ kind: "relentlessBarrage" }];
        if (text === "COYOTE’S CALL") return [{ kind: "coyoteCall" }];
        if (text === "GAIN +2 WILL FOR ONE COMBAT ROUND") return [{ kind: "willRound" }];
        const pulse = /^FOR THE DURATION OF A COMBAT HEAL (\d+) HEALTH AT THE END OF EACH COMBAT ROUND$/.exec(text);
        if (pulse) return [{ kind: "roundHealing", amount: +pulse[1] }];
        const remove = /^REMOVE (ALL|\d+) (\w+) COUNTERS$/.exec(text);
        if (remove && statuses.includes(remove[2].toLowerCase())) {
            return [{ kind: "cleanse", status: remove[2].toLowerCase(), amount: remove[1] === "ALL" ? null : +remove[1] }];
        }
        const grant = /^(?:ADD|APPLY) (.+) COUNTERS? TO YOUR OPPONENT$/.exec(text);
        if (grant) {
            const effects = grant[1].split(" AND ").map(part => /^(\d+|A)?\s*(\w+)$/.exec(part));
            if (effects.every(match => match && statuses.includes(match[2].toLowerCase()))) {
                return effects.map(([, amount, status]) => ({ kind: "counter", amount: Number(amount) || 1, status: status.toLowerCase() }));
            }
        }
        const resources = text.replaceAll(" TO ", " AND ").split(" AND ").map(part => {
            if (part === "GAIN A FREE EVADE") return { kind: "evade", amount: 1 };
            const match = /^(?:(HEAL|RESTORE|GAIN|LOSE) )?(\d+(?:D\d+)?) (HEALTH|STAMINA|SPIRIT)$/.exec(part);
            return match && { kind: "resource", stat: match[3].toLowerCase(), amount: match[2], loss: match[1] === "LOSE", verb: match[1] };
        });
        return resources[0]?.verb || resources[0]?.kind === "evade" ?
            (resources.every(Boolean) ? resources : []) : [];
    }

    function supplyBlockedReason(fight, key) {
        if (fight.heroRollReview) return "Resolve the current die roll first.";
        if (!["inventory", "codices"].includes(key)) return "Choose an inventory item or codex.";
        if (fight.warSuit) return "The war-suit prevents access to your items and codices.";
        if (fight.prone || fight.broken || fight.phase === "finished" || combatEnded(fight) ||
            (fight.phase === "roundStart" && key === "inventory")) return "You cannot use this item at this point in combat.";
        if (passive(fight, "Berserker") && fight.hero.health <= 10) {
            return "Berserker prevents item and codex use at 10 health or less.";
        }
        if (fight.supplyUsed?.[key] === fight.round) return "You have already used one of these this round.";
        if (["2:68", "3:291", "4:281"].includes(fight.enemy.book + ":" + fight.enemy.entry)) {
            return "The encounter prevents inventory and codex use.";
        }
        return null;
    }

    function availableRollSupplies(fight, kind) {
        if (supplyBlockedReason(fight, "inventory")) return [];
        if (kind === "charmSupply" && fight.usages.sirensSong) return [];
        return (fight.supplies?.inventory ?? []).flatMap((item, index) =>
            item.uses && supplyEffects(item).some(effect => effect.kind === kind) ? [{ name: item.name, index }] : []);
    }

    function supplyTargets(fight, item) {
        const effects = supplyEffects(item);
        if (effects.some(effect => effect.kind === "weaponBoost")) {
            return frostEdgeWeapons(fight).map(weapon => ({ id: weapon.name, label: weapon.name }));
        }
        if (effects.some(effect => effect.kind === "actionStatus")) {
            return supportedActions(fight).filter(action => action.weapon).map(action => ({
                id: action.name,
                label: action.name
            }));
        }
        if (effects.some(effect => effect.kind === "flashInThePan")) return spentPistols(fight);
        return [];
    }

    function useSupply(fight, key, index, random = Math.random, selection) {
        const blocked = supplyBlockedReason(fight, key);
        if (blocked) throw Error(blocked);
        const items = fight.supplies?.[key] ?? [];
        const item = items[index];
        const persistent = item && isPersistent(item);
        if (!item || (!persistent && !item.uses)) throw Error("This item has no uses remaining.");
        const usage = "codex:" + (item.id ?? item.name);
        if (persistent && fight.usages[usage]) throw Error("This persistent codex is limited to once per fight.");
        if (key === "codices" && missingElements(fight, { elements: (codexSpell(item)?.elements ?? parseElements(item.elements)) }).length) {
            throw Error("The required elements are not active.");
        }
        const effects = supplyEffects(item);
        if (effects.some(effect => ["weaponBoost", "actionStatus"].includes(effect.kind)) &&
            !supplyTargets(fight, item).some(target => target.id === selection?.target)) throw Error("Choose an equipped weapon or action.");
        if (effects.some(effect => effect.kind === "execution") && targetOf(fight, "enemy").health > 10) throw Error("Execution requires 10 enemy health or less.");
        const reloads = effects.some(effect => effect.kind === "flashInThePan") ? spentPistols(fight) : null;
        if (reloads && !reloads.length) throw Error("Equip a pistol with a spent ability.");
        const reload = reloads?.find(option => option.id === selection?.target) ??
            (reloads?.length === 1 && selection?.target == null ? reloads[0] : null);
        if (reloads && !reload) throw Error("Choose an equipped pistol with a spent ability.");
        if (effects.some(effect => effect.kind === "chainLightning") && fight.hero.spirit < 3) throw Error("Insufficient spirit.");
        for (const effect of effects) {
            if (effect.kind === "poxFungus" && !canUsePoxFungus(fight)) {
                throw Error("Use Pox Fungus once per fight during damage review for a bleed or venom action.");
            }
            if (effect.kind === "poisonCloud" && fight.poisonCloud) throw Error("Poison Cloud is limited to once per fight.");
            if (effect.kind === "charmSupply" && fight.usages.sirensSong) throw Error("Siren’s Song is limited to once per fight.");
            if (effect.kind === "counterChoice" && !effect.types.some(type => fight.hero.counters[type])) {
                throw Error("There are no matching counters to remove.");
            }
            if (effect.kind === "evadeRoll" && (fight.phase !== "reviewRoll" || fight.rollReview?.kind !== "defence" || fight.response !== "evade")) {
                throw Error("Use this item while reviewing an evade roll.");
            }
            if (effect.kind === "charmSupply" && selection?.review &&
                (fight.phase !== "reviewRoll" || fight.rollReview?.kind !== "defence" || !fight.lastRoll.dice[selection.die])) {
                throw Error("Choose a parry or evade die to reroll.");
            }
            if (effect.kind === "watchfulGaze" && (!canDefend(fight, "parry") || fight.usages.watchfulGaze)) throw Error("Use Watchful Gaze when you can parry, once per fight.");
            if (effect.kind === "fireAura" && (!fight.elements.includes("fire") || fight.hero.spirit < 5 || fight.fireAura)) throw Error("Fire Aura requires fire and five spirit.");
            if (effect.kind === "ballisticBonus" && (fight.phase !== "applyHeroDamage" || !fight.elements.includes("wind") ||
                fight.hero.spirit < 3 || fight.usages[effect.id])) throw Error("Use this item at damage review with wind and three spirit.");
            if (effect.kind === "damageReroll" || (effect.kind === "charmSupply" && !selection?.review)) {
                const pool = fight.phase === "applyHeroDamage" && fight.damagePools?.[selection?.pool];
                const indices = selection?.indices ?? [selection?.die];
                if (selection?.review || !pool || !indices.length || (!effect.all && indices.length !== 1) ||
                    new Set(indices).size !== indices.length || !indices.every(die => Number.isInteger(die) && pool.dice[die] != null)) {
                    throw Error("Choose valid damage dice to reroll.");
                }
            }
        }
        if (effects.some(effect => effect.kind === "relentlessBarrage") &&
            (!fight.ranged?.kind.startsWith("BOW") || fight.usages.relentlessBarrage)) {
            throw Error("Relentless Barrage requires an equipped bow and can be used once per fight.");
        }
        if (effects.some(effect => ["counter", "coyoteCall", "execution", "oneShot", "poisonCloud", "chainLightning", "gnatSwarm", "combatSpell"].includes(effect.kind)) && isEncounter(fight, 4, 369)) {
            throw Error("Only the equipped ranged weapon can affect this opponent.");
        }
        if (fight.usages.lastBreath && effects.some(effect =>
            ["roundHealing", "fickleFates"].includes(effect.kind) || (effect.stat === "health" && !effect.loss))) {
            throw Error("Last Breath prevents healing with items for the rest of this fight.");
        }
        const spellbind = Boolean(selection?.spellbind);
        if (spellbind && (key !== "codices" || !canSpellbind(fight, item))) throw Error("Spellbind is unavailable.");
        const bound = spellbind && rollHero("1d6", random, "Spellbind").total >= 5;
        if (spellbind) fight.hero.spirit--;
        const codex = key === "codices" && castCodex(fight, item, random, { ...selection, freeCast: bound });
        if (spellbind) fight.usages.spellbind = { count: 1, round: fight.round };
        for (const effect of effects) {
            if (effect.kind === "actionStatus") {
                const coatings = actionCoatings(fight, selection.target);
                (fight.itemActionStatuses ??= {})[selection.target] = [...new Set([...coatings, effect.status])];
            }
            if (effect.kind === "weaponBoost") (fight.itemWeaponBonuses ??= {})[selection.target] = (fight.itemWeaponBonuses[selection.target] ?? 0) + 1;
            if (effect.kind === "combatSpell") {
                const rule = weaponRules[effect.rule];
                strike(fight, { name: effect.rule, rule: effect.rule, dice: effect.dice, cost: rule.cost,
                    resource: "spirit", attribute: "will", elements: effect.elements ?? [] });
            }
            if (effect.kind === "fireAura") {
                fight.hero.spirit -= 5;
                fight.fireAura = true;
            }
            if (effect.kind === "watchfulGaze") {
                fight.usages.watchfulGaze = { count: 1, round: fight.round };
                fight.watchfulGazeRound = fight.round;
                Object.assign(fight, { response: "parry", hit: false, phase: "afterDefence" });
            }
            if (effect.kind === "ballisticBonus") {
                fight.hero.spirit -= 3;
                fight.usages[effect.id] = { count: 1, round: fight.round };
                fight.strike.damageBonus = (fight.strike.damageBonus ?? 0) + rollHero(effect.dice, random, item.name + " damage").total;
            }
            if (effect.kind === "poxFungus") {
                fight.usages.poxFungus = { count: 1, round: fight.round };
                fight.strike.damageBonus = (fight.strike.damageBonus ?? 0) + 3;
            }
            if (effect.kind === "purification") clearCounters(fight, "hero", statuses);
            if (effect.kind === "execution") damage(fight, "enemy", targetOf(fight, "enemy").health, true);
            if (effect.kind === "poisonCloud") fight.poisonCloud = { index: fight.targetIndex };
            if (effect.kind === "oneShot" && rollHero("1d6", random, "One Shot").total >= 3) damage(fight, "enemy", 10, true);
            if (effect.kind === "flashInThePan") for (const { id } of reload.abilities) delete fight.usages[id];
            if (effect.kind === "fickleFates") {
                const face = rollHero("1d6", random, "Fickle Fates").total;
                if (face <= 2) damage(fight, "hero", 1, true);
                else fight.hero.health += rollHero("1d3+1", random, "Fickle Fates healing").total;
                if (face >= 5) {
                    fight.hero.stamina += 2;
                    fight.hero.spirit += 2;
                }
            }
            if (effect.kind === "chainLightning") {
                fight.hero.spirit -= 3;
                const indices = fight.enemy.targets?.map((_, index) => index) ?? [fight.targetIndex];
                const removed = indices.reduce((total, index) => total + clearCounters(fight, "enemy", ["lightning"], index),
                    clearCounters(fight, "hero", ["lightning"]));
                if (removed) {
                    damage(fight, "hero", removed, true);
                    damage(fight, "enemy", rollHero(removed + "d3", random, "Chain Lightning damage").total, true);
                }
            }
            if (effect.kind === "gnatSwarm") {
                addCounters(fight, "enemy", "venom", 2);
                fight.gnatSwarmRound = fight.round + 1;
            }
            if (effect.kind === "resource") {
                const amount = rollHero(effect.amount, random, item.name).total;
                if (effect.stat === "health" && effect.loss) spendHeroHealth(fight, amount);
                else fight.hero[effect.stat] = Math.max(0, fight.hero[effect.stat] + (effect.loss ? -amount : amount));
            }
            if (effect.kind === "counterChoice") {
                queueCounterChoice(fight, item.name, "hero", effect.types, effect.remaining, effect.change);
            }
            if (effect.kind === "evadeRoll") {
                fight.lastRoll.modifier += effect.amount;
                fight.lastRoll.total += effect.amount;
            }
            if (effect.kind === "damageReroll" || effect.kind === "charmSupply") {
                if (effect.kind === "charmSupply") fight.usages.sirensSong = { count: 1, round: fight.round };
                if (selection.review) {
                    const die = selection.die;
                    const face = roll("1d6", random).total;
                    fight.lastRoll.total += face - fight.lastRoll.dice[die];
                    changeDie(fight.lastRoll, die, face);
                } else {
                    const pool = fight.damagePools[selection.pool];
                    const sides = Number(diceRoll.exec(fight.strike.dice)[2]);
                    for (const die of selection.indices ?? [selection.die]) {
                        changeDie(pool, die, roll("1d" + sides, random).total);
                        delete pool.replacements?.[die];
                    }
                    if (effect.venom) addCounters(fight, "hero", "venom", effect.venom);
                }
            }
            if (effect.kind === "relentlessBarrage") {
                fight.usages.relentlessBarrage = { count: 1, round: fight.round };
                fight.ammo += 2;
            }
            if (effect.kind === "coyoteCall") fight.coyoteCall = true;
            if (effect.kind === "willRound") fight.willBonusRound = fight.round;
            if (effect.kind === "evade") fight.freeEvades++;
            if (effect.kind === "roundHealing") fight.roundHealing = (fight.roundHealing ?? 0) + effect.amount;
            if (effect.kind === "counter") addCounters(fight, "enemy", effect.status, effect.amount);
            if (effect.kind === "cleanse") {
                const before = fight.hero.counters[effect.status];
                fight.hero.counters[effect.status] = Math.max(0, before - (effect.amount ?? before));
                if (fight.hero.counters[effect.status] < 6) fight.pending = fight.pending.filter(pending =>
                    pending.kind !== "threshold" || pending.status !== effect.status || pending.side !== "hero");
            }
        }
        if (persistent) fight.usages[usage] = { count: 1, round: fight.round };
        else if (!bound && !(key === "inventory" && equippedTrait(fight, "SCAVENGE") && rollHero("1d6", random, "Scavenge").total === 6) &&
            !--item.uses) items.splice(index, 1);
        fight.supplyUsed[key] = fight.round;
        return Boolean(effects.length || codex);
    }

    function isPersistent(item) {
        return Boolean(item.persistent || item.details?.includes("(PERSISTENT)"));
    }

    const codexSpells = {
        "CHARRED CODEX": { cost: 3, enchant: "flameShield" },
        "BLAZING CODEX": { cost: 4, enchant: "fireWall" },
        "CHARRED PALMETO": { cost: 4, enchant: "fireWall" },
        "GLUTTON’S FLESH": { cost: 2, hunger: true, elements: ["water"] },
        "ANGERED PITCH": { cost: 4, enchant: "cracklingShield" },
        "BRITTLE PAPERS": { cost: 2, enchant: "boonOfWind", beforeCombat: true },
        "GLACIAL STONE": { cost: 3, enchant: "frostEdge", beforeCombat: true },
        "WHISPERS OF ASH": { cost: 2, cinderDash: true },
        "ROTTED BARK": { cost: 3, armour: [2, 4] }, "FLAKING CHARM": { cost: 3, armour: [2, 4] },
        "TANNED ROCKHIDE": { cost: 4, armour: [4, 8] }, "BLACKENED COPAL": { cost: 3, cleanse: "lightning" },
        "BLIGHT BARK": { cost: 3, armour: [4, 4], bleed: 2, once: true },
        "BRANDED PINE": { cost: 3, ammo: "1d3", once: true },
        "OBSIDIAN VERSE": { cost: 3, parry: true, bleed: 1, once: true },
        "DEEP STRATUM": { cost: 3, strike: true, armourDebuff: 2, once: true },
        "TATTERED SKIN": stormClaw,
        "SWIFT WILDS": stormClaw,
        "FROG-SPIT LEATHER": { cost: 2, strike: true, dice: "1d6", automatic: true, venom: 2, bypass: true },
        "BOILED SNAKESKIN": { cost: 3, strike: true, dice: "2d6", venom: 2 },
        "SUNKEN PRAYER": { cost: 3, strike: true, dice: "2d3", drenchedDamage: true, bypass: true },
        "RAGGED STRIPS": { cost: 2, windEvade: true },
        "RESTLESS BALSA": { cost: 2, haste: true },
        "FLAYED SCRIPT": { cost: 3, reduce: 6, minimum: 1 },
        "TIDAL PRAYER": { cost: 4, reduce: 6, minimum: 1 },
        "SHAKING TOME": { cost: 3, reduce: 3, retaliate: "1d6" },
        "BRANDED FLESH": { cost: 3, heal: true },
        "VINE LEAF CHARM": { cost: 3, strike: true, dice: "3d3+1", rule: "SILENT WILL" },
        "DROWNED WISDOM": { cost: 3, strike: true, dice: "3d3", rule: "UNDERTOW" },
        "BLOODIED STITCHES": { cost: 3, strike: true, dice: "2d6+2", rule: "RAPTURE" },
        "INFERNAL WRIT": { cost: 4, strike: true, dice: "4d6", chooseDice: 2, automatic: true, bypass: true }
    };

    function codexSpell(item) {
        return codexSpells[item.name.toUpperCase()];
    }

    function canSpellbind(fight, item) {
        return Boolean(codexSpell(item) && equippedTrait(fight, "SPELLBIND") && !fight.usages.spellbind && fight.hero.spirit >= 1);
    }

    function frostEdgeWeapons(fight) {
        return [fight.ranged ?? fight.loadout[0], ...(!fight.ranged ? fight.loadout.slice(1) : [])]
            .filter(item => item && item.kind !== "SHIELD");
    }

    function castCodex(fight, item, random, options = {}) {
        const spell = codexSpell(item);
        if (!spell) return false;
        if (spell.parry && !canDefend(fight, "parry")) throw Error("Use this codex when you can parry.");
        if (spell.windEvade && !canDefend(fight, "evade")) throw Error("Use this codex when you can evade.");
        if (spell.ammo && !fight.ranged) throw Error("Equip a ranged weapon before using this codex.");
        if (spell.haste && !canDefend(fight, "evade")) throw Error("Use Haste when you can evade.");
        if (spell.reduce && !["defend", "enemyDamage", "applyEnemyDamage"].includes(fight.phase)) {
            throw Error("Use this codex before the opponent’s damage is applied.");
        }
        if (spell.heal && fight.usages.lastBreath) throw Error("Last Breath prevents healing with items for the rest of this fight.");
        if ((spell.retaliate || spell.bleed) && isEncounter(fight, 4, 369)) throw Error("Only the equipped ranged weapon can affect this opponent.");
        if (spell.beforeCombat && (fight.phase !== "roundStart" || fight.round !== 1)) throw Error("Cast this codex before combat begins.");
        const frostWeapon = spell.enchant === "frostEdge" ?
            frostEdgeWeapons(fight).find(weapon => !options.weapon || weapon.name === options.weapon) : null;
        if (spell.enchant === "frostEdge" && !frostWeapon) throw Error("Choose an equipped weapon to coat with Frost Edge.");
        if (spell.hunger && !["drenched", "bleed"].some(status => fight.hero.counters[status])) throw Error("There are no matching counters.");
        if (spell.cinderDash && !(fight.response === "evade" && fight.freeEvade && !fight.hit && fight.phase === "afterDefence")) {
            throw Error("Cinder Dash requires a successful free evade.");
        }
        if ((spell.cinderDash || spell.enchant === "fireWall") && isEncounter(fight, 4, 369)) throw Error("Only the equipped ranged weapon can damage this opponent.");
        if (spell.once && fight.usages[item.name]) throw Error("This spell is limited to once per fight.");

        const elements = spell.elements ?? parseElements(item.elements);
        const free = !options.freeCast && equippedTrait(fight, "BRIGHT SPARK") && !fight.usages.brightSpark;
        const glyphDiscount = Number(Boolean(passive(fight, "Glyph: Adept"))) + Number(Boolean(passive(fight, "M Glyph: Wisdom")));
        const discounted = spell.cost - (fight.serpentTongue ? 2 : 0) - glyphDiscount;
        const baseCost = options.freeCast || free ? 0 : Math.max(1, discounted);
        if (spell.strike) {
            if (isEncounter(fight, 4, 369)) throw Error("Only the equipped ranged weapon can damage this opponent.");
            const name = gearTraits(item).find(trait => !trait.name.startsWith("("))?.name ?? item.name;
            strike(fight, { ...spell, codexSpell: true, cost: baseCost, attribute: "will", resource: "spirit", name, elements });
            if (spell.once) fight.usages[item.name] = { count: 1, round: fight.round };
            if (free) fight.usages.brightSpark = { count: 1, round: fight.round };
            delete fight.serpentTongue;
            return true;
        }
        const cost = spiritCost(fight, baseCost, elements);
        if (fight.hero.spirit < cost) throw Error("Insufficient spirit.");
        fight.hero.spirit -= cost;
        delete fight.serpentTongue;
        if (free) fight.usages.brightSpark = { count: 1, round: fight.round };
        if (spell.once) fight.usages[item.name] = { count: 1, round: fight.round };
        if (spell.armour) fight.spellArmour = { round: fight.round, value: (fight.spellArmour?.round === fight.round ?
            fight.spellArmour.value : 0) + spell.armour[Number(fight.elements.includes("earth"))] };
        if (spell.parry) Object.assign(fight, { response: "parry", hit: false, phase: "afterDefence" });
        if (spell.bleed) addCounters(fight, "enemy", "bleed", spell.bleed);
        if (spell.cleanse) {
            fight.hero.counters[spell.cleanse] = 0;
            fight.pending = fight.pending.filter(pending => pending.kind !== "threshold" || pending.side !== "hero" || pending.status !== spell.cleanse);
        }
        if (spell.ammo) fight.ammo += rollHero(spell.ammo, random, "Spirited Missiles ammo").total;
        if (spell.windEvade) castWindRush(fight);
        if (spell.haste) fight.hasteRound = fight.round;
        if (spell.reduce) fight.codexDamageReduction = { round: fight.round, amount: spell.reduce, minimum: spell.minimum ?? 0 };
        if (spell.retaliate) damage(fight, "enemy", rollHero(spell.retaliate, random, "Codex retaliation").total, true);
        if (spell.enchant) {
            fight[spell.enchant] = spell.enchant === "cracklingShield" ? 3 :
                spell.enchant === "frostEdge" ? frostWeapon.name : true;
            if (spell.enchant === "fireWall" && fight.phase === "defend") applyFireWall(fight, random);
        }
        if (spell.hunger) queueCounterChoice(fight, "Stolen Hunger", "hero", ["drenched", "bleed"], 1, -2);
        if (spell.cinderDash && !fight.enemy.immuneElements?.includes("fire")) damage(fight, "enemy", rollHero("2d3+1", random, "Cinder Dash damage").total, true);
        if (spell.heal) {
            fight.hero.health += 4;
            fight.pending.push({ kind: "resourceChoice", name: "Stitch in Time", rewards: { stamina: 2, spirit: 2 } });
        }
        return true;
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
        const count = fight.invocationCount ?? Number(fight.invocationUsed ?? Boolean(fight.elements.length));
        return !fight.heroRollReview && !fight.warSuit && fight.round === 1 && fight.phase === "roundStart" && !fight.openingTraits &&
            count < (fight.spiritTalk ? 2 : 1);
    }

    const invocationSupplies = {
        "WATER CHARM": ["water"], "EARTH CHARM": ["earth"], "LAVA CHARM": ["fire", "earth"],
        "WETLAND CHARM": ["water", "earth"], "EMBER RING": ["fire"], "GOLDEN BOUGH": ["earth", "water"]
    };

    function invocationSupplyOptions(fight) {
        return (fight.supplies?.inventory ?? []).flatMap((item, index) => {
            const elements = invocationSupplies[item.name.toUpperCase()];
            return elements && (item.uses > 0 || item.name.toUpperCase() === "EMBER RING") ? [{ index, name: item.name, elements }] : [];
        });
    }

    function invoke(fight, invocation, random = Math.random, supplyIndex) {
        if (!canInvoke(fight)) throw Error("The pre-combat invocation limit has been reached.");
        const elements = parseElements(invocation.elements);
        if (!elements.length) {
            throw Error("Set this invocation’s elements in Gear before using it.");
        }
        if (supplyIndex != null) {
            const supply = invocationSupplyOptions(fight).find(item => item.index === supplyIndex);
            if (!supply) throw Error("Choose an available invocation item.");
            const item = fight.supplies.inventory[supplyIndex];
            if (item.uses > 0 && !(equippedTrait(fight, "SCAVENGE") && rollHero("1d6", random, "Scavenge").total === 6) &&
                !--item.uses) fight.supplies.inventory.splice(supplyIndex, 1);
            elements.push(...supply.elements);
            if (supply.name.toUpperCase() === "GOLDEN BOUGH" && !fight.pending.some(effect => effect.kind === "spiritRoots")) {
                fight.pending.push({ kind: "spiritRoots" });
            }
        }
        fight.invocationCount = (fight.invocationCount ?? Number(fight.invocationUsed ?? Boolean(fight.elements.length))) + 1;
        fight.invocationUsed = true;
        fight.invocationName = fight.invocationName ? fight.invocationName + " + " + invocation.name : invocation.name;
        const invoked = applyInvocationElements(fight, elements);
        if (passive(fight, "Shattered Soul")) {
            const loss = rollHero(invoked.length + "d6", random, "Shattered Soul").dice.filter(face => face <= 2).length;
            if (loss) damage(fight, "hero", loss, true);
        }
        if (normalize(invocation.name) === "invocation of the blood tide" && passive(fight, "Blood Tide") && !isEncounter(fight, 4, 369)) {
            addCounters(fight, "enemy", "bleed", 1);
            addCounters(fight, "enemy", "curse", 1);
        }
    }

    function applyInvocationElements(fight, elements) {
        const added = [...elements];
        if (passive(fight, "Gloom Shade")) added.push("dark");
        if (passive(fight, "Ash Limb")) added.push("fire");
        if (passive(fight, "Glyph: Tides") || passive(fight, "M Glyph: Reflection")) added.push("water");
        if (passive(fight, "Spirit Roots") || equippedTrait(fight, "HEARTWOOD")) added.push("earth", "water");
        if (equippedTrait(fight, "SILENT FLOW")) added.push("water");
        fight.elements = [...new Set([...fight.elements, ...added])];
        return [...new Set(added)];
    }

    function switchWeapon(fight, choice) {
        if (fight.warSuit) throw Error("You cannot equip another weapon while using the war-suit.");
        if (fight.heroRollReview || fight.phase !== "roundStart" || fight.pending.length) throw Error("Switch at the start of a round.");
        if (isEncounter(fight, 4, 369) && !choice) throw Error("This encounter requires a ranged weapon.");
        if (choice && (isEncounter(fight, 2, 68) || isEncounter(fight, 3, 148) || isEncounter(fight, 3, 422))) {
            throw Error("You cannot equip a ranged weapon here.");
        }
        if (choice && !choice.kind.includes("(RANGED)")) throw Error("Select a ranged weapon.");
        if (choice && fight.rangedChoice && fight.rangedChoice.id !== choice.id) {
            throw Error("Only one ranged weapon can be used in this fight.");
        }
        if (choice && (fight.rangedChoice ? !fight.ammo : !choice.ammo)) {
            throw Error("This ranged weapon has no ammunition left.");
        }
        if (choice && !fight.rangedChoice) {
            fight.rangedChoice = copy(choice);
            fight.ammo = choice.ammo ?? 0;
        }
        fight.ranged = choice ? fight.rangedChoice : null;
    }

    function castWindRush(fight) {
        fight.windEvade = fight.round;
        fight.lastWindRush = fight.round;
    }

    function setRoll(fight, expression, bonus, random, encounterLabel) {
        if (encounterLabel) fight.lastRoll = rollEncounter(expression, random, encounterLabel, bonus);
        else {
            fight.lastRoll = roll(expression, random);
            fight.lastRoll.modifier += bonus;
            fight.lastRoll.total += bonus;
        }
        return fight.lastRoll;
    }

    function available(fight, ability) {
        const used = fight.usages[ability.id] ?? { count: 0, round: 0 };
        return ability.limit === "round" ? used.round !== fight.round :
            ability.limit === "fight" ? used.count === 0 :
                ability.limit === "charges" ? used.count < ability.charges : true;
    }

    const gearAbilityRules = [
        { id: "shadowClone", name: "Shadow Clone", cost: 6, once: true, elements: ["dark"] },
        { id: "scatteredRain", name: "Scattered Rain", once: true, elements: ["wind"] },
        { id: "darklingWretch", name: "Darkling Wretch", once: true, passive: true },
        { id: "consume", name: "Consume", once: true, selection: true },
        { id: "infection", name: "Infection", once: true, selection: true, elements: ["earth"] },
        { id: "moonSpike", name: "Moon Spike", once: true, selection: true },
        { id: "bogWard", name: "Bog Ward", once: true, selection: true, carried: true },
        { id: "moonsReflection", name: "Moon’s Reflection", once: true, selection: true, carried: true, cost: 2 },
        { id: "bloodStoked", name: "Blood Stoked", once: true, selection: true, passive: true },
        { id: "scarOfSacrifice", name: "Scar of Sacrifice", once: true, selection: true, passive: true },
        { id: "temporalShift", name: "Temporal Shift", once: true, parry: true },
        { id: "twinStrike", name: "Twin Strike", parry: true, elements: ["wind"] },
        { id: "midnightPurge", name: "Midnight Purge", once: true, elements: ["water"], cleanseAll: true },
        { id: "ashCloud", name: "Ash Cloud", once: true, incoming: true, negate: true, freeEvades: 1 },
        { id: "thrivingGrowth", name: "Thriving Growth", once: true, incoming: true, negate: true, elements: ["water"],
            damage: "2d3", restore: { spirit: 4 } },
        { id: "purification", name: "Purification", once: true, cleanseAll: true },
        { id: "fortitude", name: "Fortitude", once: true, restore: { stamina: 2 } },
        { id: "equilibrium", name: "Equilibrium", once: true, equalize: true },
        { id: "captainsFavour", name: "Captain’s Favour", once: true, selection: true },
        { id: "quickdraw", name: "Quickdraw", carried: true, selection: true },
        { id: "flourish", name: "Flourish", carried: true, once: true, selection: true },
        { id: "stormCaller", name: "Storm Caller", carried: true, once: true, selection: true },
        { id: "mountainSkin", name: "Mountain Skin", cost: 5, elementalArmour: true },
        { id: "ravenousSwarm", name: "Ravenous Swarm", once: true, incoming: true, negate: true, damage: "1d3", stripArmour: true },
        { id: "splinteredWeb", name: "Splintered Web", once: true, incoming: true, elements: ["earth"], reduce: 4, damage: "1d3" },
        { id: "fireAura", name: "Fire Aura", cost: 5, elements: ["fire"], enchant: "fireAura" },
        { id: "flameShield", name: "Flame Shield", cost: 3, elements: ["fire"], enchant: "flameShield" },
        { id: "deflection", name: "Deflection", limit: 2, prone: true, incoming: true, reduce: 1, damage: "1d3" },
        { id: "ascendantGuard", name: "Ascendant Guard", limit: 2, prone: true, incoming: true, reduce: 2, damage: "2d3" },
        { id: "rimeGuard", name: "Rime Guard", once: true, incoming: true, reduce: 3, counters: { frost: 1 }, darkDamage: "1d3" },
        { id: "divineDestiny", name: "Divine Destiny", once: true, passive: true, restore: { health: 6 }, futureDefence: 2 },
        { id: "zealousFire", name: "Zealous Fire", once: true, passive: true, cost: 2 },
        { id: "lashedByFire", name: "Lashed by Fire", once: true, passive: true, health: 2 },
        { id: "memoryOfLight", name: "Memory of Light", once: true, passive: true },
        { id: "glancingBlow", name: "Glancing Blow", once: true, carried: true, incoming: true, reduce: 3 },
        { id: "stingingStupor", name: "Stinging Stupor", once: true, carried: true, restore: { stamina: 4 }, counters: { drenched: 2 } },
        { id: "shadowLeap", name: "Shadow Leap", cost: 4, once: true },
        { id: "shellShock", name: "Shell Shock", stamina: 2, once: true, incoming: true, negate: true, counters: { lightning: 3 } },
        { id: "fireWall", name: "Fire Wall", cost: 4, elements: ["fire"] },
        { id: "dissonantSlice", name: "Dissonant Slice" },
        { id: "persistence", name: "Persistence", once: true, restore: { spirit: 2 } },
        { id: "sacrifice", name: "Sacrifice", health: 2, restore: { spirit: 3 } },
        { id: "penance", name: "Penance", once: true, health: 2, restore: { spirit: 6 } },
        { id: "healer", name: "Healer", once: true, cost: 1, restore: { health: 4 }, removeBleed: 1 },
        { id: "wardedBlow", name: "Warded Blow", once: true, cost: 3, armour: 3, damage: "1" },
        { id: "seeingRed", name: "Seeing Red", once: true, lastingArmour: 2, counters: { bleed: 2 } },
        { id: "barkShield", name: "Bark Shield", once: true, cost: 3, elements: ["earth"], armour: 4, counters: { bleed: 2 } },
        { id: "cleansingRain", name: "Cleansing Rain", once: true, cost: 2, elements: ["water"],
            restore: { health: 4 }, counters: { drenched: 3 } },
        { id: "windRush", name: "Wind Rush", cost: 2, elements: ["wind"], evade: true },
        { id: "warCry", name: "War Cry", once: true, cost: 1, attack: true, restore: { stamina: 2 } },
        { id: "cremate", name: "Cremate", cost: 4, elements: ["fire"], enemyBelow: 8 },
        { id: "fallenHalo", name: "Fallen Halo", cost: 5, elements: ["dark"], heroBelow: 10, absorb: 4 },
        { id: "rippleGuard", name: "Ripple Guard", cost: 4, elements: ["water"], incoming: true, reduce: 2 },
        { id: "turtle", name: "Turtle", once: true, prone: true, incoming: true, negate: true },
        { id: "rockTurtle", name: "Rock Turtle", prone: true, elements: ["earth"], incoming: true, negate: true },
        { id: "entangle", name: "Entangle", once: true, elements: ["water"], incoming: true, negate: true, damage: "1d3" },
        { id: "sorcerousDefence", name: "Sorcerous Defence", once: true, incoming: true, negate: true, willDamage: true },
        { id: "weepingVeil", name: "Weeping Veil", once: true, elements: ["water"], incoming: true, negate: true, soddenBonus: true },
        { id: "bedazzled", name: "Bedazzled", once: true, cost: 3, incoming: true, negate: true, skip: true },
        { id: "tombLight", name: "Tomb Light", once: true, incoming: true, negate: true, counters: { frost: 1 }, nextParry: 1 },
        { id: "bitterGloom", name: "Bitter Gloom", once: true, elements: ["dark"], incoming: true, reduce: 2, freeEvades: 1 }
    ];

    function carriedTrait(fight, name) {
        return !fight.warSuit && fight.supplies?.inventory?.some(item => gearTraits(item).some(trait => hasPrintedTrait(trait, name)));
    }

    function spentPistolAbilities(fight, actions = equippedActions(fight)) {
        return actions.flatMap(action => {
            const id = weaponRules[action.name]?.id;
            return pistolAbilityIds.includes(id) && fight.usages[id]?.count > 0 ? [{ id, label: action.name }] : [];
        });
    }

    function spentPistols(fight) {
        const loadout = fight.ranged ? [fight.ranged] : fight.loadout;
        return loadout.flatMap(weapon => {
            if (!weapon?.kind.startsWith("PISTOL")) return [];
            const abilities = spentPistolAbilities(fight, weapon.actions);
            return abilities.length ? [{ id: weaponIdentity(weapon), label: weapon.name, abilities }] : [];
        });
    }

    function weaponIdentity(item) {
        return item.id ?? item.name;
    }

    function quickdrawOptions(fight) {
        if (fight.ranged || !["roundStart", "defend", "attack", "roundEnd"].includes(fight.phase)) return [];
        return fight.loadout.flatMap((current, slot) => current?.kind !== "PISTOL" ? [] :
            (fight.reservePistols ?? []).map((replacement, index) => ({
                id: slot + ":" + index, slot, index, label: "Swap " + current.name + " for " + replacement.name
            })));
    }

    function flourishOptions(fight) {
        if (fight.phase !== "attack" || fight.surprise || isEncounter(fight, 2, 68) ||
            (isEncounter(fight, 4, 369) && !fight.ammo)) return [];
        const equipped = fight.ranged ? [fight.ranged] : fight.loadout;
        const currentIds = new Set(equipped.filter(Boolean).map(weaponIdentity));
        const oneHanded = Boolean(fight.loadout[1]) || isEncounter(fight, 3, 422);
        return equipped.flatMap((current, slot) => {
            if (!current) return [];
            return (fight.flourishWeapons ?? []).flatMap((replacement, index) => {
                if (current.kind !== replacement.kind || currentIds.has(weaponIdentity(replacement)) ||
                    (fight.ranged ? !replacement.ammo : oneHanded && combatHands(replacement, fight.hero.might) !== 1) ||
                    (fight.hero.might < 6 && replacement.actions.some(action => hasPrintedTrait(action, "IMMOVABLE MASS")))) return [];
                return [{ id: slot + ":" + index, slot, index, label: "Swap " + current.name + " for " + replacement.name }];
            });
        });
    }

    function gearSelections(fight, id) {
        const enemy = targetOf(fight, "enemy");
        const options = [];
        const quantities = (types, source, cap) => {
            for (const type of types) {
                for (let amount = 1; amount <= Math.min(cap, source.counters[type]); amount++) {
                    options.push({ id: type + ":" + amount, type, amount, label: amount + " " + type });
                }
            }
        };
        if (id === "consume") return fight.elements.map(type => ({ id: type, type, label: "Remove " + type }));
        if (id === "captainsFavour") {
            return fight.talents.includes("Dual Wielding") ? spentPistolAbilities(fight) : [];
        }
        if (id === "quickdraw") return quickdrawOptions(fight);
        if (id === "flourish") return flourishOptions(fight);
        if (id === "stormCaller") {
            return fight.phase === "roundStart" && fight.round === 1 && !fight.openingTraits ?
                stormCallerChoices.map(name => ({ id: name, label: name })) : [];
        }
        if (id === "infection") quantities(["bleed"], enemy, 5);
        if (id === "moonSpike") quantities(["curse", "frost"], enemy, Infinity);
        if (id === "bogWard") {
            for (const type of ["bleed", "venom"]) {
                if (fight.hero.counters[type]) options.push({ id: type, type, amount: 2, label: "Remove up to 2 " + type });
            }
        }
        if (id === "moonsReflection") quantities(statuses, fight.hero, 4);
        if (id === "bloodStoked") quantities(["bleed"], fight.hero, Infinity);
        if (id === "scarOfSacrifice") quantities(statuses, fight.hero, Infinity);
        return options;
    }

    function gearAbilities(fight) {
        if (fight.heroRollReview || fight.warSuit || fight.pending.length || fight.phase === "finished" || combatEnded(fight)) return [];
        const incoming = ["enemyDamage", "applyEnemyDamage"].includes(fight.phase);
        return gearAbilityRules.filter(ability => {
            const name = ability.name.toUpperCase();
            const hasAbility = ability.carried ? carriedTrait(fight, name) : ability.passive ? passive(fight, ability.name) :
                equippedTrait(fight, name) || (ability.id === "windRush" && fight.stormCaller === "Wind Rush");
            if (!hasAbility || missingElements(fight, ability).length ||
                (fight.usages[ability.id]?.count >= (ability.limit ?? (ability.once ? 1 : Infinity))) || (ability.prone ? !fight.prone : fight.prone || fight.broken)) return false;
            if (ability.incoming && !incoming) return false;
            if (ability.id === "scatteredRain" && !(fight.ranged && fight.ammo && fight.phase === "attack" &&
                fight.response === "evade" && !fight.hit)) return false;
            if (ability.parry && !canDefend(fight, "parry")) return false;
            if (ability.id === "twinStrike" && (fight.usages.twinStrike || fight.twinStrikeAttempt === fight.round)) return false;
            if (ability.selection && !gearSelections(fight, ability.id).length) return false;
            if (isEncounter(fight, 4, 369) && ["infection", "moonsReflection"].includes(ability.id)) return false;
            if (ability.prone && ability.limit && fight.usages[ability.id]?.round === fight.round) return false;
            if (ability.enchant && fight[ability.enchant]) return false;
            if (ability.id === "zealousFire" && fight.roundHealthLoss?.round !== fight.round) return false;
            if (ability.id === "shadowLeap" && !canDefend(fight, "evade")) return false;
            if (ability.id === "fireWall" && (fight.fireWall || isEncounter(fight, 4, 369))) return false;
            if (ability.id === "dissonantSlice" && (fight.phase === "reviewRoll" || targetOf(fight, "enemy").counters.curse < 2)) return false;
            if (ability.attack && fight.phase !== "attack") return false;
            if (ability.evade && (!canDefend(fight, "evade") || fight.windEvade === fight.round)) return false;
            if (ability.heroBelow && (fight.hero.health > ability.heroBelow || fight.fallenHalo)) return false;
            if (ability.enemyBelow && targetOf(fight, "enemy").health > ability.enemyBelow) return false;
            if (isEncounter(fight, 4, 369) && (ability.damage || ability.counters || ability.enemyBelow || ability.willDamage || ability.soddenBonus || ability.evade)) return false;
            return fight.hero.health >= (ability.health ?? 0) && fight.hero.stamina >= (ability.stamina ?? 0) && fight.hero.spirit >= spiritCost(fight, ability.cost ?? 0, ability.elements);
        });
    }

    function useGearAbility(fight, id, random = Math.random, selection) {
        const ability = gearAbilities(fight).find(option => option.id === id);
        if (!ability) throw Error("That equipment ability is unavailable.");
        const selected = ability.selection ? gearSelections(fight, id).find(option => option.id === selection) : null;
        if (ability.selection && !selected) throw Error("Choose a valid effect.");
        if (id === "shadowClone") fight.shadowClone = rollHero("1d6+3", random, "Shadow Clone health").total;
        if (id === "darklingWretch") fight.darklingWretch = { round: fight.round, remaining: 3 };
        if (id === "scatteredRain") {
            fight.ammo--;
            const amount = rollHero("6d6", random, "Scattered Rain").dice.filter(die => die <= 3).reduce((sum, die) => sum + die, 0);
            damage(fight, "enemy", amount, true, fight.targetIndex, undefined, rangedEffect);
            if (amount && equippedTrait(fight, "STORM SHOT")) addCounters(fight, "enemy", "lightning", 2, fight.targetIndex, rangedEffect);
            endStrike(fight);
        }
        if (id === "consume") {
            fight.elements = fight.elements.filter(value => value !== selected.type);
            fight.hero.health += 3;
            fight.hero.spirit += 6;
        }
        if (id === "infection") {
            changeCounter(fight, "enemy", "bleed", -selected.amount);
            addCounters(fight, "enemy", "venom", selected.amount);
        }
        if (id === "moonSpike") {
            changeCounter(fight, "enemy", selected.type, -selected.amount);
            fight.hero.health += selected.amount;
            queueAdditionalCounters(fight, "Moon Spike", "enemy", ["curse", "frost"], null, "heal");
        }
        if (id === "bogWard") changeCounter(fight, "hero", selected.type, -2);
        if (id === "moonsReflection") {
            changeCounter(fight, "hero", selected.type, -selected.amount);
            addCounters(fight, "enemy", selected.type, selected.amount);
            queueAdditionalCounters(fight, "Moon’s Reflection", "hero", statuses, 4 - selected.amount, "transfer");
        }
        if (id === "bloodStoked") {
            changeCounter(fight, "hero", "bleed", -selected.amount);
            fight.bloodStoked = { round: fight.round, amount: selected.amount };
        }
        if (id === "scarOfSacrifice") {
            changeCounter(fight, "hero", selected.type, -selected.amount);
            damage(fight, "hero", selected.amount, true);
            if (fight.hero.health) queueAdditionalCounters(fight, "Scar of Sacrifice", "hero", statuses, null, "damage");
        }
        if (id === "temporalShift") fight.temporalShiftRound = fight.round;
        if (id === "captainsFavour") fight.usages[selected.id].count--;
        if (id === "stormCaller") fight.stormCaller = selected.id;
        if (id === "flourish") {
            const replacement = fight.flourishWeapons[selected.index];
            if (fight.ranged) {
                fight.ranged = fight.rangedChoice = replacement;
                fight.ammo = replacement.ammo;
            } else {
                fight.loadout[selected.slot] = replacement;
                if (selected.slot === 1) fight.offHandAction = replacement.actions.find(action => action.dice)?.name ?? null;
                if (fight.reservePistols) fight.reservePistols = fight.reservePistols.filter(item =>
                    weaponIdentity(item) !== weaponIdentity(replacement));
            }
            endStrike(fight);
        }
        if (id === "quickdraw") {
            const replacement = fight.reservePistols[selected.index];
            fight.reservePistols = fight.reservePistols.filter(item => weaponIdentity(item) !== weaponIdentity(replacement));
            fight.loadout[selected.slot] = replacement;
            if (selected.slot === 1) fight.offHandAction = null;
        }
        if (id === "twinStrike") fight.twinStrikeAttempt = fight.round;
        if (id === "midnightPurge") {
            fight.hero.spirit = 0;
            fight.hero.conditions = {};
        }
        if (ability.health) spendHeroHealth(fight, ability.health);
        fight.hero.stamina -= ability.stamina ?? 0;
        if (id === "shadowLeap") fight.shadowLeapRound = fight.round;
        if (id === "shellShock") (fight.checkBonuses ??= []).push({ round: fight.round + 1, mode: "parry", amount: 2 });
        if (id === "fireWall") {
            fight.fireWall = true;
            if (fight.phase === "defend") applyFireWall(fight, random);
        }
        if (id === "dissonantSlice") {
            changeCounter(fight, "enemy", "curse", -2);
            fight.dissonantRerolls = (fight.dissonantRerolls ?? 0) + 1;
        }
        fight.hero.spirit -= spiritCost(fight, ability.cost ?? 0, ability.elements);
        if (ability.once || ability.limit) fight.usages[id] = { count: (fight.usages[id]?.count ?? 0) + 1, round: fight.round };
        if (ability.cleanseAll) clearCounters(fight, "hero", statuses);
        if (ability.equalize) fight.hero.stamina = fight.hero.spirit = Math.max(fight.hero.stamina, fight.hero.spirit);
        if (ability.enchant) fight[ability.enchant] = true;
        if (ability.stripArmour) fight.enemy.armour = Math.max(0, fight.enemy.armour - 1);
        if (id === "splinteredWeb") fight.splinteredWebRound = fight.round + 1;
        if (ability.futureDefence) fight.futureDefenceBonus = (fight.futureDefenceBonus ?? 0) + ability.futureDefence;
        if (id === "stingingStupor") addCounters(fight, "hero", "drenched", 2);
        if (id === "zealousFire") fight.hero.stamina += fight.roundHealthLoss.amount;
        if (id === "lashedByFire") fight.pending.push({ kind: "resourceChoice", name: "Lashed by Fire", rewards: { stamina: 6, spirit: 6 } });
        if (id === "memoryOfLight") {
            fight.hero.health += rollHero("2d3+2", random, "Memory of Light healing").total;
            queueCounterChoice(fight, "Memory of Light", "hero", statuses, 2, -1);
        }
        if (ability.darkDamage && fight.elements.includes("dark")) damage(fight, "enemy", rollHero(ability.darkDamage, random, ability.name + " damage").total, true);
        for (const [resource, amount] of Object.entries(ability.restore ?? {})) fight.hero[resource] += amount;
        if (ability.removeBleed) changeCounter(fight, "hero", "bleed", -ability.removeBleed);
        if (ability.armour || ability.elementalArmour) {
            const current = fight.spellArmour?.round === fight.round ? fight.spellArmour.value : 0;
            fight.spellArmour = { round: fight.round, value: current + (ability.armour ?? (fight.elements.includes("earth") ? 8 : 4)) };
        }
        if (ability.lastingArmour) fight.gearArmour = (fight.gearArmour ?? 0) + ability.lastingArmour;
        if (ability.negate) fight.ignoreEnemyDamageRound = fight.round;
        if (ability.evade) castWindRush(fight);
        if (ability.attack) fight.warCryRound = fight.round;
        if (ability.absorb) fight.fallenHalo = ability.absorb;
        if (ability.reduce) fight.gearDamageReduction = { round: fight.round, amount: ability.reduce, minimum: id === "rippleGuard" ? 1 : 0 };
        if (ability.freeEvades) fight.freeEvades += ability.freeEvades;
        if (ability.nextParry) defencePenalty(fight, -ability.nextParry, ["parry"]);
        if (ability.skip && !fight.enemy.random) fight.cursor++;
        if (ability.enemyBelow && !fight.enemy.immuneElements?.includes("fire")) damage(fight, "enemy", targetOf(fight, "enemy").health, true);
        if (ability.damage || ability.willDamage) damage(fight, "enemy", ability.willDamage ? fight.hero.will : rollHero(ability.damage, random, ability.name + " damage").total, true);
        for (const [status, amount] of Object.entries(ability.counters ?? {})) addCounters(fight, "enemy", status, amount);
        if (ability.soddenBonus && targetOf(fight, "enemy").conditions.drenched) {
            damage(fight, "enemy", rollHero("3d3", random, ability.name + " damage").total, true);
            fight.hero.stamina += 2;
            fight.hero.spirit += 2;
        }
    }

    function canElementalFlux(fight) {
        return !fight.heroRollReview && !fight.pending.length && !combatEnded(fight) && fight.phase !== "finished" && !fight.usages.elementalFlux &&
            equippedTrait(fight, "ELEMENTAL FLUX") && fight.elements.length > 0 && fight.elements.length < invocationElements.size;
    }

    function elementalFlux(fight, remove, add) {
        if (!canElementalFlux(fight) || !fight.elements.includes(remove) || fight.elements.includes(add) || !invocationElements.has(add)) {
            throw Error("Choose an active element and a different inactive element.");
        }
        fight.elements = fight.elements.map(element => element === remove ? add : element);
        fight.hero.spirit += 3;
        fight.usages.elementalFlux = { count: 1, round: fight.round };
    }

    function canUseGraveAugment(fight, kind) {
        const trait = { graveMomentum: "GRAVE MOMENTUM", graveResolve: "GRAVE RESOLVE" }[kind];
        return Boolean(trait && !fight.pending.length && !combatEnded(fight) && fight.phase !== "finished" &&
            !fight.usages[kind] && fight.elements.includes("dark") && equippedTrait(fight, trait));
    }

    function useGraveAugment(fight, kind, resource) {
        if (!canUseGraveAugment(fight, kind)) throw Error("This grave augment is unavailable.");
        if (kind === "graveResolve" && !["stamina", "spirit"].includes(resource)) {
            throw Error("Choose stamina or spirit.");
        }
        fight.usages[kind] = { count: 1, round: fight.round };
        if (kind === "graveMomentum") fight.graveMomentum = 2;
        else fight.graveResolve = { round: fight.round, resource };
    }

    function chooseLunation(fight, resource) {
        if (fight.pending[0]?.kind !== "lunation" || !["health", "spirit"].includes(resource)) {
            throw Error("Choose health or spirit for Lunation.");
        }
        fight.pending.shift();
        fight.hero[resource] += resource === "health" ? 2 : 3;
    }

    function queueCounterChoice(fight, name, side, types, remaining, change, distinct = false, ranged = false) {
        if (!remaining || (change < 0 && !types.some(type => fight.hero.counters[type]))) return;
        if (change > 0 && !allowsCombatEffect(fight, side, ranged ? rangedEffect : undefined)) return;
        fight.pending.push({ kind: "counterChoice", name, side, types, remaining, change, distinct, ...(ranged ? { ranged } : {}),
            index: fight.strike?.targetIndex ?? fight.targetIndex });
    }

    function queueAdditionalCounters(fight, name, side, types, remaining, outcome) {
        const target = targetOf(fight, side);
        remaining ??= types.reduce((sum, status) => sum + target.counters[status], 0);
        if (remaining > 0 && types.some(type => target.counters[type])) {
            fight.pending.push({ kind: "additionalCounters", name, side, types, remaining, outcome, index: fight.targetIndex });
        }
    }

    function additionalCounterOptions(fight) {
        const effect = fight.pending[0];
        if (effect?.kind !== "additionalCounters") return [];
        const target = targetOf(fight, effect.side, effect.index);
        return effect.types.filter(type => target.counters[type] > 0);
    }

    function chooseAdditionalCounter(fight, type) {
        const effect = fight.pending[0];
        if (effect?.kind !== "additionalCounters" || (type && !additionalCounterOptions(fight).includes(type))) {
            throw Error("Choose a valid counter.");
        }
        fight.pending.shift();
        if (!type) return;
        changeCounter(fight, effect.side, type, -1, effect.index);
        if (effect.outcome === "heal") fight.hero.health++;
        if (effect.outcome === "transfer") addCounters(fight, "enemy", type, 1, effect.index);
        if (effect.outcome === "damage") damage(fight, "hero", 1, true);
        if (fight.hero.health > 0 && --effect.remaining && effect.types.some(status =>
            targetOf(fight, effect.side, effect.index).counters[status] > 0)) fight.pending.push(effect);
    }

    function counterChoiceOptions(fight) {
        const effect = fight.pending[0];
        if (effect?.kind !== "counterChoice") return [];
        const target = targetOf(fight, effect.side, effect.index);
        return effect.types.filter(type => effect.change > 0 || target.counters[type] > 0);
    }

    function changeCounter(fight, side, type, amount, index = fight.targetIndex, source) {
        if (amount > 0) {
            addCounters(fight, side, type, amount, index, source);
            return;
        }
        if (side === "hero" || !fight.enemy.targets) index = undefined;
        const target = targetOf(fight, side, index);
        target.counters[type] = Math.max(0, target.counters[type] + amount);
        if (target.counters[type] < 6) {
            fight.pending = fight.pending.filter(effect => effect.kind !== "threshold" ||
                effect.status !== type || effect.side !== side || effect.index !== index);
        }
    }

    function chooseCounter(fight, type) {
        if (!counterChoiceOptions(fight).includes(type)) throw Error("Choose a valid counter.");
        const effect = fight.pending.shift();
        changeCounter(fight, effect.side, type, effect.change, effect.index, effect.ranged ? rangedEffect : undefined);
        if (effect.distinct) effect.types = effect.types.filter(choice => choice !== type);
        if (--effect.remaining && (effect.change > 0 || effect.types.some(type => fight.hero.counters[type]))) {
            fight.pending.unshift(effect);
        }
    }

    function defenceChoices(label) {
        return ["parry", "evade"].map(mode => ({ id: mode, label: label + " " + mode }));
    }

    function queueStrikeChoice(fight, name, options, optional = true) {
        if (options.length) fight.pending.push({ kind: "strikeChoice", name, options, optional, index: fight.strike?.targetIndex ?? fight.targetIndex });
    }

    function chooseStrikeEffect(fight, id, random = Math.random) {
        const effect = fight.pending[0];
        if (effect?.kind !== "strikeChoice" || !(effect.options.some(option => option.id === id) || (id === "skip" && effect.optional))) {
            throw Error("Choose a valid effect.");
        }
        fight.pending.shift();
        if (effect.name === "Riptide" && id !== "skip") {
            const { resource, amount } = effect.options.find(option => option.id === id);
            changeCounter(fight, "enemy", "drenched", -amount, effect.index);
            fight.hero[resource] += amount;
        }
        if (effect.name === "Entrapment" && id !== "skip") {
            changeCounter(fight, "enemy", "venom", -1, effect.index);
            (fight.checkBonuses ??= []).push({ round: fight.round + 1, mode: id, amount: 1 });
        }
        if (effect.name === "Harvest" && id === "heal") {
            changeCounter(fight, "enemy", "bleed", -2, effect.index);
            fight.hero.health += 3;
        }
        if (id === "refund") {
            const resource = effect.name === "Cheap Shot" ? "stamina" : "spirit";
            const amount = effect.options[0].amount;
            fight.hero[resource] += amount;
            fight.usages[effect.name === "Cheap Shot" ? "cheapShot" : "renewal"] = { count: 1, round: fight.round };
        }
        if (effect.name === "Spores" && id === "release") {
            fight.usages.spores = { count: 1, round: fight.round };
            const face = rollHero("1d6", random, "Spores").total;
            fight.hero.health += rollHero(face <= 2 ? "1d3" : face <= 4 ? "1d3+2" : "2d3", random, "Spores healing").total;
            if (face >= 5 && !isEncounter(fight, 4, 369)) damage(fight, "enemy", rollHero("2d3", random, "Spores damage").total, true, effect.index);
        }
        if (effect.name === "Dagger Flurry" && id === "flurry") {
            fight.usages.daggerFlurry = { count: 1, round: fight.round };
            damage(fight, "enemy", rollHero(effect.options[0].dice, random, effect.name + " damage").total, true, effect.index);
        }
        if (effect.name === "Awakened Vigour" && id !== "skip") {
            fight.usages.awakenedVigour = { count: 1, round: fight.round };
            fight.hero[id]++;
        }
        if (id === "damage" && effect.name === "Perfect Block") damage(fight, "enemy", 1, true, effect.index);
        if (id === "damage" && effect.name === "Stone Block") damage(fight, "enemy", 3, true, effect.index);
        if (id === "damage" && effect.name === "Falling Edge") {
            damage(fight, "enemy", rollHero("1d3", random, effect.name + " damage").total, true, effect.index);
            addCounters(fight, "enemy", "bleed", 2, effect.index);
        }
        if (effect.name === "Stance Break" && id === "break") {
            fight.hero.stamina--;
            fight.attackModifier += 2;
        }
        if (effect.name === "Iron Rebound" && id === "rebound") {
            fight.hero.stamina--;
            damage(fight, "enemy", rollHero("1d3", random, effect.name + " damage").total, true, effect.index);
        }
        if (effect.name === "Predator’s Step" && id === "restore") delete fight.usages.rebound;
        if (effect.name === "Hamstring Strike" && id !== "skip") {
            fight.hero.stamina--;
            defencePenalty(fight, -1, [id]);
        }
        if (effect.name === "Reverb Strike" && id === "transfer") {
            changeCounter(fight, "hero", "curse", -1);
            addCounters(fight, "enemy", "curse", 1, effect.index);
        }
        if (effect.name === "Blood Mantra" && id !== "skip") {
            changeCounter(fight, id, "bleed", -1, effect.index);
            fight.hero.spirit += 3;
        }
        if (effect.name === "Harmonic Cycles") {
            const amount = rollHero("1d3", random, effect.name).total;
            if (id === "heal") fight.hero.health += amount;
            else damage(fight, "enemy", amount, false, effect.index);
        }
    }

    function chooseResource(fight, resource) {
        const effect = fight.pending[0];
        if (effect?.kind !== "resourceChoice" || !(Object.prototype.hasOwnProperty.call(effect.rewards, resource) || (resource === "skip" && effect.optional))) {
            throw Error("Choose a resource.");
        }
        fight.pending.shift();
        if (resource !== "skip") fight.hero[resource] += effect.rewards[resource];
    }

    function useAbility(fight, ability, triggered = false) {
        if (fight.warSuit) throw Error("The war-suit prevents access to your other abilities.");
        if (isEncounter(fight, 4, 369) && ability.target === "enemy" && ability.stat === "health") {
            throw Error("Only the equipped ranged weapon can damage this opponent.");
        }
        if (!triggered && (fight.prone || fight.broken || fight.phase === "finished")) {
            throw Error("This ability is unavailable while prone, broken, or out of combat.");
        }
        if (!available(fight, ability)) throw Error("This ability has reached its use limit.");
        fight.usages[ability.id] = {
            count: (fight.usages[ability.id]?.count ?? 0) + 1, round: fight.round
        };
        const target = ability.target === "fight" ? fight : (ability.target === "enemy" && ability.stat === "health" ?
            targetOf(fight, "enemy") : fight[ability.target]);
        if (ability.target === "hero" && ability.stat === "health" && ability.change < 0) spendHeroHealth(fight, -ability.change);
        else target[ability.stat] = Math.max(0, target[ability.stat] + ability.change);
        if (ability.target === "enemy" && ability.stat === "health") syncEnemyHealth(fight);
    }

    function queuePassives(fight, trigger) {
        if (fight.warSuit) return;
        for (const ability of fight.abilities) {
            if (ability.trigger === trigger && available(fight, ability)) {
                fight.pending.push({ kind: "ability", ability });
            }
        }
    }

    function threshold(fight, side, status, targetIndex) {
        const target = targetOf(fight, side, targetIndex);
        target.counters[status] = 0;
        if (side === "enemy" && fight.enemy.skins > 0) {
            fight.enemy.skins--;
            fight.enemy.armour--;
            return;
        }
        if (status === "bleed") return damage(fight, side, equippedTrait(fight, "BLOOD MARK") ? 7 : 6, true, targetIndex, undefined, rangedEffect);
        if (status === "lightning") return damage(fight, side, effectiveArmour(fight, side), true, targetIndex, undefined, rangedEffect);
        if (status === "curse" && side === "hero") target.spirit = 0;
        if (status === "frost" && side === "hero") target.stamina = 0;
        if (status === "venom" && side === "hero" && isEncounter(fight, 4, 259)) {
            fight.poisonStacks = (fight.poisonStacks ?? 0) + 1;
        }
        target.conditions[status] = true;
        if (side === "hero" && status === "frost") applyTwinResolve(fight);
        if (side === "enemy") syncEnemyHealth(fight);
    }

    function canEchoStillness(fight) {
        const effect = fight.pending[0];
        return !fight.echoStillnessUsed && passive(fight, "Echo of Stillness") &&
            effect?.kind === "threshold" && effect.side === "hero";
    }

    function echoStillness(fight) {
        if (!canEchoStillness(fight)) throw Error("Echo of Stillness requires a pending hero status effect.");
        const effect = fight.pending.shift();
        fight.hero.counters[effect.status] = 0;
        fight.echoStillnessUsed = true;
        if (effect.extra) applyCounters(fight, "hero", effect.status, effect.extra);
    }

    function allowsCombatEffect(fight, side, source) {
        return side !== "enemy" || source === rangedEffect || !isEncounter(fight, 4, 369);
    }

    function addCounters(fight, side, status, amount, index = fight.targetIndex, source) {
        if (!statuses.includes(status) || !["hero", "enemy"].includes(side)) throw Error("Invalid counter.");
        if (!allowsCombatEffect(fight, side, source)) return;
        if (side === "hero" || !fight.enemy.targets) index = undefined;
        const target = targetOf(fight, side, index);
        if (side === "enemy" && !target.health) return;
        if (side === "enemy" && isEncounter(fight, 4, 299) && fight.phase !== "roundStart" &&
            fight.attackIndex != null && currentAttack(fight).name.startsWith("Shield Slam")) return;
        if ((side === "hero" && fight.fallenHalo) || target.immune.includes(status) ||
            (["curse", "drenched", "venom"].includes(status) && target.conditions[status] &&
                !(status === "venom" && side === "hero" && isEncounter(fight, 4, 259)))) return;
        if (side === "hero" && ["curse", "frost"].includes(status) && fight.elements.includes("fire") &&
            equippedTrait(fight, "HOWLER’S DEFIANCE")) amount--;
        if (side === "hero" && status === "bleed" && amount === 1 && passive(fight, "Artificer Arm")) amount = 0;
        if (side === "hero" && status === "drenched" && equippedTrait(fight, "TIDEWALKER")) {
            amount = Math.max(0, amount - 1);
        }
        if (side === "hero" && amount > 0 && fight.darklingWretch?.round === fight.round) {
            const prevented = Math.min(amount, fight.darklingWretch.remaining);
            fight.darklingWretch.remaining -= prevented;
            amount -= prevented;
        }
        if (amount <= 0) return;
        if (side === "hero" && fight.shadowClone >= 2 && !fight.warSuit) {
            fight.pending.push({ kind: "shadowCounter", name: "Shadow Clone", status, amount });
            return;
        }
        applyCounters(fight, side, status, amount, index);
    }

    function applyCounters(fight, side, status, amount, index) {
        if (!amount) return;
        const target = targetOf(fight, side, index);
        const pending = fight.pending.find(effect =>
            effect.kind === "threshold" && effect.side === side && effect.status === status && effect.index === index);
        if (pending) {
            pending.extra = (pending.extra ?? 0) + amount;
            return;
        }
        target.counters[status] += amount;
        if (target.counters[status] >= 6) fight.pending.push({ kind: "threshold", side, status, index });
    }

    function clearCounters(fight, side, types, index = fight.targetIndex) {
        if (side === "hero" || !fight.enemy.targets) index = undefined;
        const target = targetOf(fight, side, index);
        let removed = 0;
        for (const status of types) {
            removed += target.counters[status];
            target.counters[status] = 0;
        }
        fight.pending = fight.pending.filter(effect => effect.kind !== "threshold" || effect.side !== side ||
            (side === "enemy" && effect.index !== index) || !types.includes(effect.status));
        return removed;
    }

    function loadoutArmour(loadout) {
        if (loadout[0]?.kind.includes("(RANGED)")) return 0;
        return loadout.reduce((sum, item) => sum + (item?.armour ?? 0), 0);
    }

    function applyTwinResolve(fight) {
        if (fight.hero.stamina === 0 && !fight.usages.twinResolve && equippedTrait(fight, "TWIN RESOLVE")) {
            fight.usages.twinResolve = { count: 1, round: fight.round };
            fight.hero.stamina = 4;
            fight.hero.conditions.frost = false;
            fight.prone = false;
            return true;
        }
        return false;
    }

    function effectiveArmour(fight, side) {
        if (side === "hero" && fight.warSuit) return fight.hero.armour;
        if (side === "hero") return fight.hero.armour + (!fight.ranged ? loadoutArmour(fight.loadout) : 0) +
            Number(Boolean(passive(fight, "Artificer Arm"))) + Number(fight.hero.health <= 10 && equippedTrait(fight, "LAST STAND")) +
            (fight.spellArmour?.round === fight.round ? fight.spellArmour.value : 0) + (fight.gearArmour ?? 0);
        if ((isEncounter(fight, 3, 184) || isEncounter(fight, 3, 306)) && fight.enemy.health <= 20) return 0;
        if (isEncounter(fight, 4, 299) && fight.attackIndex != null && currentAttack(fight).name.startsWith("Shield Slam")) return 10;
        const spell = fight.armourDebuff;
        return Math.max(0, fight.enemy.armour - (spell && fight.round >= spell.from && fight.round <= spell.through ? spell.amount : 0));
    }

    function applyLastBreath(fight) {
        if (fight.usages.lastBreath || !(passive(fight, "Last Breath") || equippedTrait(fight, "LAST BREATH"))) return false;
        fight.usages.lastBreath = { count: 1, round: fight.round };
        fight.hero.health = 1;
        return true;
    }

    function spendHeroHealth(fight, amount) {
        const before = fight.hero.health;
        fight.hero.health = Math.max(0, before - amount);
        if (before > 0 && !fight.hero.health && !fight.warSuit) applyLastBreath(fight);
    }

    function commitHeroLoss(fight, loss) {
        const hero = fight.hero;
        const before = hero.health;
        hero.health = Math.max(0, before - loss);
        if (before > 0 && !hero.health) {
            if (fight.warSuit) fight.pending.push({ kind: "exitWarSuit" });
            else if (!applyLastBreath(fight) && !fight.usages.ascension && equippedTrait(fight, "ASCENSION")) {
                fight.usages.ascension = { count: 1, round: fight.round };
                hero.health = 4;
                hero.stamina += 3;
                hero.spirit += 3;
                if (!isEncounter(fight, 4, 369)) fight.pending.push({ kind: "ascension", name: "Ascension", index: fight.targetIndex });
            }
        }
        if (hero.health < before) {
            if (fight.roundHealthLoss?.round !== fight.round) fight.roundHealthLoss = { round: fight.round, amount: 0 };
            fight.roundHealthLoss.amount += before - hero.health;
            if (hero.health <= 15 && fight.elements.includes("water") && equippedTrait(fight, "WATERY GRAVE") &&
                !targetOf(fight, "enemy").conditions.drenched && !isEncounter(fight, 4, 369)) addCounters(fight, "enemy", "drenched", 6);
            if (before >= 10 && hero.health > 0 && hero.health < 10 && equippedTrait(fight, "TENACIOUS") && !fight.usages.tenacious) {
                fight.usages.tenacious = { count: 1, round: fight.round };
                fight.pending.push({ kind: "resourceChoice", name: "Tenacious", rewards: { stamina: 2, spirit: 2 } });
            }
            if (hero.health > 0 && fight.flameShield && !fight.enemy.immuneElements?.includes("fire") &&
                !isEncounter(fight, 4, 369)) {
                (fight.enemy.targets ?? [fight.enemy]).forEach((target, index) => {
                    if (target.health) damage(fight, "enemy", 1, true, index);
                });
            }
            if (fight.elements.includes("water") && equippedTrait(fight, "WEEPING SAP") && !fight.usages.weepingSap) {
                fight.usages.weepingSap = { count: 1, round: fight.round };
                if (!isEncounter(fight, 4, 369)) addCounters(fight, "enemy", "drenched", 2);
            }
            if (hero.health > 0 && equippedTrait(fight, "SPORES") && !fight.usages.spores &&
                !fight.pending.some(effect => effect.name === "Spores")) {
                queueStrikeChoice(fight, "Spores", [{ id: "release", label: "Release spores" }]);
            }
            if (equippedTrait(fight, "POISON SKIN") && !fight.usages.poisonSkin) {
                fight.usages.poisonSkin = { count: 1, round: fight.round };
                if (!isEncounter(fight, 4, 369)) addCounters(fight, "enemy", "venom", 2);
            }
        }
        return hero.health;
    }

    function resolveResilient(fight, effect, random) {
        fight.lastRoll = rollHero("1d6", random, "Resilient");
        const saved = fight.lastRoll.total >= 2;
        fight.usages.resilient = { count: 1, round: fight.round };
        const result = effect.result;
        if (saved) {
            fight.resilientRound = fight.round;
            if (fight.roundHealthLoss?.round === fight.round) fight.hero.health += fight.roundHealthLoss.amount;
            result.note = "Resilient ignored this round’s health damage";
        } else {
            commitHeroLoss(fight, effect.loss);
            result.note = "Resilient failed";
        }
        result.after = fight.hero.health;
        if (effect.enemyHit) resolveEnemyHit(fight, result, random);
        return result;
    }

    function damageReviewOptions(fight) {
        const effect = fight.pending[0];
        if (effect?.kind === "shadowCounter") {
            const count = Math.min(effect.amount, Math.floor((fight.shadowClone ?? 0) / 2));
            return [
                ...Array.from({ length: count }, (_, index) => ({
                    id: String(index + 1), label: "Clone absorbs " + (index + 1) + " " + effect.status
                })),
                { id: "0", label: "Take counters" }
            ];
        }
        if (effect?.kind !== "damageReview") return [];
        const count = Math.min(fight.shadowClone ?? 0, effect.loss);
        const options = Array.from({ length: count }, (_, index) => ({
            id: String(index + 1), label: "Redirect " + (index + 1) + " damage to clone"
        }));
        if (effect.shield && effect.loss > 0 && fight.hero.spirit >= 4) {
            options.push({ id: "plate", label: effect.shield + " · Roll for 4 spirit" });
        }
        return [...options, { id: "0", label: "Take damage" }];
    }

    function damageDecision(fight, id, random = Math.random) {
        if (!damageReviewOptions(fight).some(option => option.id === id)) throw Error("Choose a valid damage response.");
        const effect = fight.pending[0];
        if (id === "plate") {
            fight.hero.spirit -= 4;
            const rolled = { dice: Array.from({ length: effect.loss }, () => roll("1d6", random).total), modifier: 0 };
            rolled.total = rolled.dice.reduce((sum, face) => sum + face, 0);
            const review = random.heroDice?.(rolled, effect.shield) ?? rolled;
            const saved = review.dice.filter(face => face >= 5).length;
            effect.loss -= saved;
            effect.result.note = effect.shield + " blocked " + saved + " damage";
            delete effect.shield;
            if (effect.loss > 0 && fight.shadowClone > 0) return;
            id = "0";
        }
        fight.pending.shift();
        const redirected = Number(id);
        if (effect.kind === "shadowCounter") {
            if (redirected) fight.shadowClone -= 2 * redirected;
            applyCounters(fight, "hero", effect.status, effect.amount - redirected);
            return;
        }
        if (redirected) fight.shadowClone -= redirected;
        const result = applyHeroDamageLoss(fight, effect.result, effect.loss - redirected);
        if (effect.enemyHit) {
            if (result) resolveEnemyHit(fight, result, random);
            else fight.pending[0].enemyHit = true;
        }
        return result;
    }

    function applyHeroDamageLoss(fight, result, loss) {
        const pending = fight.pending.find(effect => effect.kind === "resilient");
        if (pending) {
            pending.loss += loss;
            return;
        }
        if (!fight.usages.resilient && result.before > 0 && loss >= result.before && equippedTrait(fight, "RESILIENT")) {
            fight.pending.unshift({ kind: "resilient", name: "Resilient", loss, result });
            return;
        }
        result.after = commitHeroLoss(fight, loss);
        return result;
    }

    function damage(fight, side, amount, bypass, index = fight.targetIndex, rolledArmour, source) {
        const target = targetOf(fight, side, index);
        const packets = (Array.isArray(amount) ? amount : [amount]).map(value => Math.max(value, 0));
        const armour = bypass ? 0 : (rolledArmour ?? effectiveArmour(fight, side));
        const before = target.health;
        const result = { kind: "damage", side, packets, armour, bypass: Boolean(bypass), before, after: before };
        if (!allowsCombatEffect(fight, side, source)) return result;
        if (side === "hero" && !fight.warSuit && fight.resilientRound === fight.round) return result;
        let availableDamage = packets.reduce((sum, value) => sum + Math.max(0, value - armour), 0);
        if (side === "hero" && fight.fallenHalo) {
            const absorbed = Math.min(fight.fallenHalo, availableDamage);
            fight.fallenHalo -= absorbed;
            availableDamage -= absorbed;
        }
        const resolve = side === "hero" && !fight.warSuit && fight.graveResolve?.round === fight.round && fight.graveResolve.resource;
        const redirected = resolve ? Math.min(target[resolve], availableDamage) : 0;
        if (redirected) target[resolve] -= redirected;
        const loss = availableDamage - redirected;
        if (side === "hero") {
            const pending = fight.pending.find(effect => ["resilient", "damageReview"].includes(effect.kind));
            if (pending) {
                pending.loss += loss;
                return;
            }
            const shield = fight.hero.spirit >= 4 && !fight.broken && !fight.prone &&
                (equippedTrait(fight, "POLISHED PLATE") ? "Polished Plate" : carriedTrait(fight, "GOLDEN GLAMOUR") ? "Golden Glamour" : null);
            if (loss > 0 && (shield || (fight.shadowClone > 0 && !fight.warSuit))) {
                fight.pending.unshift({ kind: "damageReview", name: shield || "Shadow Clone", shield, loss, result });
                return;
            }
            return applyHeroDamageLoss(fight, result, loss);
        }
        target.health = Math.max(0, before - loss);
        const after = target.health;
        if (side === "enemy") {
            if (after < before) fight.enemyTookDamage = true;
            if (after < before) fight.enemyDamageThisRound = (fight.enemyDamageThisRound ?? 0) + (before - after);
            if (after < before && isEncounter(fight, 2, 200)) fight.ash = (fight.ash ?? 0) + 1;
            if (isEncounter(fight, 2, 297) || isEncounter(fight, 2, 483)) {
                for (const limit of [40, 20]) {
                    if (before > limit && after <= limit && !fight.darknessChecked?.includes(limit)) {
                        (fight.darknessChecked ??= []).push(limit);
                        fight.pending.push({ kind: "attachmentTest", limit });
                    }
                }
            }
            if (after < before && isEncounter(fight, 1, 96)) damage(fight, "hero", 1, true);
            if (!after && !fight.reborn && isEncounter(fight, 2, 492)) {
                fight.reborn = true;
                const immune = [...target.immune];
                Object.assign(target, effects(), { health: 25, immune });
                fight.pending = fight.pending.filter(effect => effect.side !== "enemy");
                phaseChange(fight, 0);
            }
            syncEnemyHealth(fight);
        }
        return { ...result, after };
    }

    function finish(fight) {
        fight.outcome = fight.hero.health <= 0 || (isEncounter(fight, 4, 369) && !fight.ammo && fight.enemy.health > 0) ? "Defeat" : "Victory";
        if (fight.recoverSupplies) Object.assign(fight.supplies, copy(fight.recoverSupplies));
        if (fight.warSuit) leaveWarSuit(fight);
        Object.assign(fight.hero, fight.baseline);
        fight.phase = "finished";
    }

    function canClaimChippedWealth(fight) {
        return fight.phase === "finished" && fight.outcome === "Victory" && !fight.usages.chippedWealth &&
            equippedTrait(fight, "CHIPPED WEALTH") && (fight.supplies?.inventory?.length ?? 12) < 12;
    }

    function claimChippedWealth(fight) {
        if (!canClaimChippedWealth(fight)) throw Error("Chipped Wealth requires a victory and a free inventory slot.");
        fight.supplies.inventory.push({ name: "Gemstone", barter: 3, uses: 0, details: [] });
        fight.usages.chippedWealth = { count: 1, round: fight.round };
    }

    function combatEnded(fight) {
        return fight.hero.health <= 0 || fight.enemy.health <= (fight.enemy.resolution?.stopHealth ?? 0);
    }

    function currentAttack(fight) {
        return fight.enemy.actions[fight.attackIndex];
    }

    function enemyAbility(rule) {
        const text = rule.text.replace(/\s*\(You may wish to read[^)]*\)\.?$/i, "").trim().replace(/\.$/, "")
            .replace(/^The vultures regurgitate a stream of foul vomit\. /i, "");
        const immunity = /^(?:[^.!?]+?) (?:is|are) immune to (.+)$/i.exec(text);
        if (immunity) {
            const remainder = immunity[1].toLowerCase().replace(/\b(?:the|status effects?)\b/g, "").trim();
            if (remainder === "all") return { type: "immune", statuses };
            const words = remainder.replace(/\band\b/g, ",").split(",").map(word => word.trim()).filter(Boolean)
                .map(word => ({ frozen: "frost", sodden: "drenched", poisoned: "venom", cursed: "curse" })[word] ?? word);
            if (words.length && words.every(word => statuses.includes(word))) return { type: "immune", statuses: words };
        }
        const startHealth = /^If you have the keyword ([\w-]+), (?:the )?[^.!?]+? (?:starts|begins)(?: the)? combat with (\d+) health instead of \d+$/i.exec(text);
        if (startHealth) return { type: "setup", keyword: startHealth[1].toLowerCase(), health: +startHealth[2] };
        const startArmour = /^If you have the keyword ([\w-]+), [^.!?]+[.!?] Your opponent starts combat with (\d+) armour instead of \d+$/i.exec(text);
        if (startArmour) return { type: "setup", keyword: startArmour[1].toLowerCase(), armour: +startArmour[2] };
        const initialCounters = /^You (?:begin|start) this combat with (\d+) (\w+) counters? on your hero$/i.exec(text);
        if (initialCounters && statuses.includes(initialCounters[2])) {
            return { type: "initialCounters", status: initialCounters[2], amount: +initialCounters[1] };
        }
        if (/^You start this combat with the sodden status effect$/i.test(text)) return { type: "initialCondition", status: "drenched" };
        const loss = /^If this (?:ability|attack) hits(?: and your hero is (cursed|sodden|poisoned))?, (?:then )?(?:your hero loses|lose) (\d+) current stamina and spirit$/i.exec(text);
        if (loss) return { type: "hit", counters: [], loss: +loss[2], condition: { cursed: "curse", sodden: "drenched", poisoned: "venom" }[loss[1]] };
        const heal = /^(?:If this (?:ability|attack) hits, [^.!?]+? (?:heals|restores) |At the end of (this|each) combat round,? [^.!?]+? (?:heals|restores) )(\d+(?:d\d+(?:\+\d+)?)?) health(?:\. This cannot take [^.!?]+ (?:above|over) (?:its|their) maximum health)?$/i.exec(text);
        if (heal) return heal[1] ? { type: "roundEnd", side: "enemy", heal: heal[2], each: heal[1] === "each" } :
            { type: "hit", counters: [], heal: heal[2] };
        const support = /^(?:If you have the keyword ([\w-]+), )?(At the end of any non-red combat round, )?[^.!?]+? (?:will )?deal (\d+d\d+(?:\+\d+)?) damage(?: to [^.!?]+?)?, ignoring armour(?:,? to [^.!?]+?)?( at the end of each non-red combat round)?$/i.exec(text);
        if (support && (support[2] || support[4])) return { type: "roundEnd", nonRed: true, side: "enemy", damage: support[3], keyword: support[1] };
        const countdown = /^At the end of each combat round, [^.!?]+ (?:suffers|lose) (\d+) (?:damage|health)$/i.exec(text);
        if (countdown) return { type: "roundEnd", each: true, side: "enemy", damage: countdown[1] };
        const roundCounter = /^At the end of each combat round, your hero gains (\d+) (\w+) counters?$/i.exec(text);
        if (roundCounter && statuses.includes(roundCounter[2])) return { type: "roundEnd", each: true, side: "hero", status: roundCounter[2], amount: +roundCounter[1] };
        const extra = /^(?:If this ability hits, (?:[^.!?]+? deals|deal)|This ability deals) (?:an additional )?\+1 (?:additional )?damage for each bleed counter (?:currently )?on your hero$/i.test(text);
        if (extra) return { type: "hit", counters: [], damagePerCounter: "bleed" };
        const bleedHeal = /^If this (?:ability|attack) hits, [^.!?]+? (?:heals?|restores?) 1 health (?:for each|per) (bleed|bleed and venom) counters?(?: currently)? on your hero(?:\. This ability cannot take [^.!?]+ above (?:its|their) starting health)?$/i.exec(text);
        if (bleedHeal) return { type: "hit", counters: [], healPerCounter: bleedHeal[1].split(" and ") };
        const siphon = /^This ability heals [^.!?]+? for the same amount of unblocked damage it deals$/i.test(text);
        if (siphon) return { type: "hit", counters: [], siphon: true };
        const attachment = /^This ability deals \+?1 (?:extra )?damage for each attachment keyword you have recorded\. Ignore this damage bonus if you have the cosmic wisdom talent$/i.test(text);
        if (attachment) return { type: "hit", counters: [], damagePerAttachment: true };
        const roundAttrition = /^At the end of any non-red combat round, [^.!?]+? (?:will )?deal damage to [^.!?]+? equal to (half )?your attrition score(?: \(rounding up\))?, ignoring armour$/i.exec(text);
        if (roundAttrition) return { type: "roundEnd", nonRed: true, side: "enemy", attrition: roundAttrition[1] ? 2 : 1 };
        const fireImmune = /^.+ is immune to any damage from fire combat moves and spells$/i.test(text);
        if (fireImmune) return { type: "elementImmune", element: "fire" };
        const defence = /^If this (?:ability|attack) hits, (?:then )?(?:the difficulty of (parry and evade|parry|evade) checks is increased by (\d+) (?:in|for) the next(?: (two|three))? (?:combat )?rounds?|increase the difficulty of (parry and evade|parry|evade) checks (?:by (\d+) in the next (?:combat )?round|in the next (?:combat )?round by (\d+)))$/i.exec(text);
        if (defence) return { type: "hit", counters: [], defence: { modes: (defence[1] ?? defence[4]).split(" and "),
            increase: +(defence[2] ?? defence[5] ?? defence[6]), rounds: ({ two: 2, three: 3 })[defence[3]] ?? 1 } };
        const flowery = /^At the end of this combat round, [^.!?]+ suffers (\d+d\d+) damage, ignoring armour$/i.exec(text);
        if (flowery) return { type: "roundEnd", side: "enemy", damage: flowery[1] };
        const followingDefence = /^If this ability hits, (?:your next (parry or evade|evade) check suffers a -(\d+) penalty|the difficulty of your next (evade) check is increased by (\d+))$/i.exec(text);
        if (followingDefence) return { type: "hit", counters: [], nextDefence: { modes: (followingDefence[1] ?? followingDefence[3]).split(" or "),
            increase: +(followingDefence[2] ?? followingDefence[4]) } };
        const statusList = "(?:bleed|curse|drenched|frost|lightning|venom)";
        const grant = new RegExp("\\b(?:apply|applies) ((?:\\d+(?:d\\d+)? " + statusList +
            "(?: counters?)?(?:,? and |, )?)+) counters?(?: to your hero)?$", "i").exec(text);
        const condition = /^(?:If [^.!?,]+ hits?, )?(?:then )?apply /i;
        const bypass = /^(?:If this (?:ability|attack) hits?, )?(?:(?:its damage|Damage from (?:this ability|[^.!?]+?)|This damage|This ability) )?ignores (?:your hero['’]s )?armour$/i.test(text);
        const bypassAnd = /^(?:Damage from this ability|This ability) ignores armour and (?:will apply|applies) /i.test(text);
        const bypassSentence = /^If this (?:ability|attack) hits, its damage ignores armour\. Apply /i.test(text);
        const allAttacks = /^(?:Each time an ability hits|For each ability that hits), apply /i.test(text);
        if (bypass || (grant && (condition.test(text) || bypassAnd || bypassSentence || allAttacks))) {
            const counters = Array.from((grant?.[1] ?? "").matchAll(new RegExp("(\\d+(?:d\\d+)?) (" + statusList + ")", "gi")),
                match => ({ amount: match[1].toLowerCase(), status: match[2].toLowerCase() }));
            return { type: "hit", bypass: bypass || bypassAnd || bypassSentence, counters, allAttacks };
        }
        return { type: "manual" };
    }

    function enemyRuleMatches(rule, attack) {
        if (!attack) return false;
        const name = normalize(attack.name.replace(/\(\*+\)/g, ""));
        return Boolean(rule.marker && rule.marker === attack.marker) || normalize(rule.name) === name;
    }

    const encounterRulesImplemented = {
        "1:27": ["Swarm"], "1:40": ["Spore Cloud"], "1:48": ["Dire Growth"], "1:96": ["Shattered obsidian"],
        "1:222": ["Surprise Attack"], "1:232": ["Slow Recovery", "Enraged Protector"], "1:296": ["Devour"], "1:345": ["Healing Heart"],
        "1:412": ["Bestial Cry"], "1:475": ["Surprise Attack"],
        "1:461": ["Weak Spot"], "1:495": ["Fire Dancer", "Charmer"], "1:505": ["Shimmering Dust"], "1:514": ["Void Chains", "Flame-born"],
        "2:30": ["Cracking the Carapace"], "2:68": ["Restricted Access"],
        "2:154": ["Savage Bite"], "2:180": ["Spectral Tides", "Sunken Echoes"], "2:194": ["Tidal Surge"], "2:200": ["Blinding Ash"],
        "2:204": ["Sisters of Damnation"], "2:207": ["Favoured weapon"], "2:222": ["Tail Snare", "Slick Reversal"],
        "2:230": ["Haunting Howl", "Twin Rage", "Loyal to the Last"], "2:232": ["Breath of Silence", "Ashen Cyclone"],
        "2:297": ["Perilous Pruning", "Unravelling Darkness"], "2:318": ["First Blood", "Blindsided", "Tail Swipe"],
        "2:310": ["Twin Fury", "Double Trouble", "Multiple Foes"], "2:356": ["Eye Storm"], "2:467": ["The Eyes Have It"],
        "2:341": ["Drowning Cloak", "Screaming Skulls"], "2:475": ["Crushing Roots", "Burning Doom"], "2:483": ["Unravelling Darkness"],
        "2:492": ["Solar Flare", "Back From the Ashes"],
        "2:499": ["Maddened Flurry"], "3:47": ["Siren’s Call", "Failing Breath"],
        "3:83": ["Shifting Chitin"], "3:100": ["Shifting Chitin"], "3:124": ["Shifting Chitin"],
        "3:127": ["Soul Burn", "A Song of Fire"], "3:143": ["Ambush Predator", "Poison Bite", "Web Spray", "Falling Knockdown"],
        "3:148": ["Ripple Guard", "Honour in Battle"], "3:184": ["Blood-mad Frenzy"], "3:188": ["Flinging Frenzy"], "3:195": ["Piercing Teeth"],
        "3:204": ["Drowned Faces", "Cold Revenge"], "3:291": ["Out of Body", "Melted Clone", "Song from the Shore"],
        "3:306": ["Skyfall Slammer", "Enraged Fury"],
        "3:341": ["Drowned Chorus", "Tidal Lash"], "3:351": ["Echolocation", "Sonic Burst", "Bat Swarm"], "3:352": ["Zealous Verdict"],
        "3:355": ["Order of the Circle", "Spirit Drain"], "3:415": ["Spore Burst", "Blooming Death"],
        "3:422": ["Clinging Tar", "No Space to Swing"], "3:423": ["Crushing Grip"], "3:493": ["Enraged Surge"],
        "3:478": ["Devouring Rot", "Stinking Breath"], "3:481": ["Chitinous plate", "Crushing Depths"], "3:523": ["Consuming Rake"],
        "3:498": ["Patchwork Renewal", "Skin Work", "Enchanted Flesh", "Sharp mind"], "3:502": ["Whispering Chorus"],
        "3:507": ["Breaking the Circuit", "Thunder Coils", "Nature’s Dance"], "3:511": ["Digestive Acids", "Mischievous toxin"],
        "4:108": ["Hallowed Strike", "Shadow’s Mercy"], "4:115": ["Dragging Currents"], "4:119": ["Impalement", "One Lucky Shot"],
        "4:127": ["Black Ice", "Cold Front", "Rime Skin"], "4:133": ["Molten Spray", "Effigy of Flame"],
        "4:146": ["Downed Goliath", "Battering Ram"], "4:156": ["Rolling Thunder"], "4:177": ["Corridor Crawler", "Corrosive Tide"],
        "4:178": ["Surprise Ambush"], "4:182": ["Gnashing Frenzy", "Bring the Thunder"],
        "4:259": ["Baleful Eye", "Lethal Venom"], "4:260": ["Treasure Blind", "Shedding Riches", "Opulent Decay"],
        "4:272": ["Eagle Spirit", "Smash Down", "Corrosive Gore"], "4:275": ["Impaling Charge"], "4:277": ["Molten Venom", "Greater Swarm"],
        "4:281": ["Constellation Shift", "Devouring Void", "Break the Cycle", "Weightless Burden"],
        "4:298": ["Moonwise Multitude"], "4:299": ["Shield Slam", "Falling Daggers"], "4:337": ["Ledge Leaper"],
        "4:350": ["Fractured Weakness", "Hardened Scales", "Perilous Strain"], "4:369": ["Ranged Adversary"], "4:408": ["Avalanche Smash", "Multiple Foes"],
        "4:419": ["Full Metal Jacket"], "4:431": ["Flesh Frenzy", "Crushing Tentacles"],
        "4:433": ["Molten Blood", "Dripping Roots"], "4:443": ["Mire Dancer"], "4:444": ["Frost Fire"]
    };

    function enemyRuleHandled(enemy, rule) {
        return enemyAbility(rule).type !== "manual" ||
            Boolean(encounterRulesImplemented[enemy.book + ":" + enemy.entry]?.includes(rule.name));
    }

    function hitRules(fight) {
        const attack = currentAttack(fight);
        return (fight.enemy.rules ?? []).flatMap(rule => {
            const effect = enemyAbility(rule);
            return effect.type === "hit" && (effect.allAttacks || enemyRuleMatches(rule, attack)) ? [effect] : [];
        });
    }

    function isEncounter(fight, book, entry) {
        return fight.enemy.book === book && fight.enemy.entry === entry;
    }

    function hasKeyword(fight, keyword) {
        return fight.keywords?.some(value => normalize(value) === keyword);
    }

    function phaseChange(fight, phase) {
        fight.enemyPhase = phase;
        fight.cursor = 0;
    }

    function livingTargets(fight) {
        return fight.enemy.targets?.filter(target => target.health > 0).length ?? 0;
    }

    function orderedAttack(fight) {
        if (isEncounter(fight, 2, 492) && fight.reborn) return fight.cursor++ % 2;
        if (isEncounter(fight, 4, 133)) return fight.enemy.ignited ? 4 : fight.cursor++ % 4;
        const phases = fight.enemy.phases ?? [0];
        const phase = fight.enemyPhase ?? 0;
        const start = phases[phase];
        const end = phases[phase + 1] ?? fight.enemy.actions.length;
        let index = start + fight.cursor++ % (end - start);
        if ((["1:27", "1:296", "2:154", "2:180", "3:143", "3:195"].includes(fight.enemy.book + ":" + fight.enemy.entry) &&
                fight.previousAvoided && /^(Swarm|Devour|Savage Bite|Spectral Tides|Falling Knockdown|Piercing Teeth)\b/i.test(fight.enemy.actions[index].name)) ||
            (isEncounter(fight, 2, 310) && index === 3 && livingTargets(fight) === 1)) {
            index = start + fight.cursor++ % (end - start);
        }
        const name = fight.enemy.actions[index].name;
        if ((isEncounter(fight, 3, 306) && name.startsWith("Skyfall Slammer") && fight.previousAvoided) ||
            (isEncounter(fight, 3, 511) && name.startsWith("Digestive Acids") && fight.previousAvoided) ||
            (isEncounter(fight, 4, 119) && name.startsWith("Impalement") && fight.previousAvoided) ||
            (isEncounter(fight, 3, 351) && name.startsWith("Bat Swarm") && hasKeyword(fight, "tremors")) ||
            (isEncounter(fight, 3, 341) && name.startsWith("Drowned Chorus") &&
                !(fight.hero.conditions.drenched || fight.hero.counters.drenched >= 4)) ||
            (isEncounter(fight, 3, 493) && name.startsWith("Enraged Surge") && !hasKeyword(fight, "torrent")) ||
            (isEncounter(fight, 4, 156) && name.startsWith("Rolling Thunder") && fight.round !== 1)) {
            index = start + fight.cursor++ % (end - start);
        }
        return index;
    }

    function advanceEnemyPhase(fight, random) {
        const attack = fight.attackIndex == null ? null : currentAttack(fight);
        if (!attack) return;
        if (isEncounter(fight, 4, 146)) {
            if (attack.name === "Falling Debris" && rollEncounter("1d6", random, "Falling Debris · Phase change").total <= 3) phaseChange(fight, 1);
            if (attack.name.startsWith("Battering Ram") && rollEncounter("1d6", random, "Battering Ram · Phase change").total >= 5) phaseChange(fight, 0);
        }
        if (isEncounter(fight, 4, 281) && attack.name.startsWith("Constellation Shift") && fight.hit) {
            phaseChange(fight, 1);
        }
        if (isEncounter(fight, 3, 507) && /^(Winding Momentum|Pylon Surge)/.test(attack.name) && fight.previousAvoided) {
            phaseChange(fight, 0);
        }
    }

    function applyFireWall(fight, random) {
        if (fight.fireWall && redAttack(fight) && !fight.enemy.immuneElements?.includes("fire") && !fight.warSuit) {
            return damage(fight, "enemy", rollHero("2d3", random, "Fire Wall damage").total, true);
        }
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
        if (isEncounter(fight, 2, 310) && fight.enemy.targets && /^\d+\/\d+$/.test(value)) {
            return { type: "fixed", amounts: value.split("/").map(Number)
                .filter((amount, index) => fight.enemy.targets[index].health > 0) };
        }
        if (isEncounter(fight, 4, 281) && name === "devouring void") {
            return fight.elements.length ? { type: "element" } : { type: "dice", expression: "5d6", lowDice: true, bypass: true };
        }
        if (isEncounter(fight, 3, 423) && name === "crushing grip") {
            return { type: "dice", expression: "8d6", lowDice: true, bypass: true };
        }
        if (isEncounter(fight, 4, 408) && name === "avalanche smash" && livingTargets(fight)) {
            return { type: "dice", expression: livingTargets(fight) + "d3", bypass: true, blockParry: true };
        }
        const namedDamage = { "2:180": ["sunken echoes"], "2:356": ["eye storm"], "2:467": ["the eyes have it"],
            "2:475": ["crushing roots"], "3:47": ["sirens call"], "3:188": ["flinging frenzy"],
            "3:291": ["melted clone"], "3:351": ["echolocation"], "3:502": ["whispering chorus"],
            "3:511": ["digestive acids"], "4:119": ["impalement"], "4:127": ["black ice"],
            "4:260": ["treasure blind"], "4:337": ["ledge leaper"], "4:431": ["crushing tentacles"] };
        if (!fixedRoll.test(value) && namedDamage[book + ":" + entry]?.includes(name)) return { type: "rule", name };
        if (fixedRoll.test(value)) return { type: "fixed", expression: value };
        if (diceRoll.test(value)) return { type: "dice", expression: value };
        return { type: "manual" };
    }

    function applyEnemyDamage(fight, amounts, bypass, random = Math.random) {
        const effects = hitRules(fight);
        const name = currentAttack(fight).name.split(" (")[0];
        const key = fight.enemy.book + ":" + fight.enemy.entry + " " + name;
        const conditioned = fight.hero.conditions;
        const diced = expression => rollEncounter(expression, random, name + " · Extra damage").total;
        if (key === "3:127 Soul Burn" && fight.special?.some(item => ["smoked mirror", "magnifying lens"].includes(normalize(item))) &&
            rollHero("1d6", random, "Soul Burn reflection").total >= 3) {
            damage(fight, "enemy", rollHero("2d3", random, "Soul Burn reflected damage").total, true);
            amounts = 0;
        }
        if (!Array.isArray(amounts)) {
            amounts += effects.reduce((sum, effect) => sum + (fight.hero.counters[effect.damagePerCounter] ?? 0), 0);
            if (effects.some(effect => effect.damagePerAttachment) && !fight.talents?.includes("Cosmic Wisdom")) amounts += fight.attachment ?? 0;
            if (isEncounter(fight, 1, 412) && currentAttack(fight).name.startsWith("Charging Horns")) amounts += fight.bestialCries ?? 0;
            if (isEncounter(fight, 3, 351) && currentAttack(fight).name.startsWith("Sonic Burst")) amounts += 2 * (fight.echoes ?? 0);
            if (["3:184", "3:306", "4:108"].includes(fight.enemy.book + ":" + fight.enemy.entry) && fight.enemy.health <= 20) amounts++;
            if (key === "2:341 Drowning Cloak" && conditioned.drenched) amounts += 2;
            if (key === "2:341 Screaming Skulls") amounts += conditioned.drenched ? 2 : fight.hero.counters.drenched;
            if (key === "3:143 Poison Bite" && conditioned.venom) amounts += diced("2d3");
            if (key === "4:115 Dragging Currents" && conditioned.curse) amounts += diced("1d3");
            if (key === "4:277 Molten Venom" && conditioned.drenched) amounts += diced("2d3");
            if (key === "2:499 Maddened Flurry" && !rollCombatChallenge(fight, "agility", 9, random, "Maddened Flurry · Agility challenge")) amounts += 3;
        }
        if (isEncounter(fight, 3, 498) && name.startsWith("Patchwork Renewal") && fight.enemy.skins) {
            amounts += diced(fight.enemy.skins + "d3");
            healEnemy(fight, fight.enemy.skins);
        }
        if (isEncounter(fight, 2, 222) && name.startsWith("Slick Reversal") && Math.min(fight.hero.stamina, fight.hero.spirit) <= 4) amounts += 2;
        const damagePenalty = (fight.crushingBlowRound === fight.round ? 2 : 0) + (fight.flyingRushRound === fight.round ? 3 : 0) + (fight.gnatSwarmRound === fight.round ? 2 : 0);
        if (damagePenalty) {
            const reduce = amount => Math.max(0, amount - damagePenalty);
            amounts = Array.isArray(amounts) ? amounts.map(reduce) : reduce(amounts);
        }
        for (const reduction of [fight.codexDamageReduction, fight.gearDamageReduction]) {
            if (reduction?.round !== fight.round) continue;
            const reduce = amount => Math.min(amount, Math.max(reduction.minimum, amount - reduction.amount));
            amounts = Array.isArray(amounts) ? amounts.map(reduce) : reduce(amounts);
        }
        delete fight.codexDamageReduction;
        delete fight.gearDamageReduction;
        if (fight.ignoreEnemyDamageRound === fight.round) amounts = Array.isArray(amounts) ? amounts.map(() => 0) : 0;
        const result = damage(fight, "hero", amounts, bypass || key === "4:299 Falling Daggers" || effects.some(effect => effect.bypass));
        if (!result) {
            fight.pending.find(effect => ["resilient", "damageReview"].includes(effect.kind)).enemyHit = true;
            return;
        }
        resolveEnemyHit(fight, result, random);
        return result;
    }

    function resolveEnemyHit(fight, result, random) {
        const effects = hitRules(fight);
        const name = currentAttack(fight).name.split(" (")[0];
        const key = fight.enemy.book + ":" + fight.enemy.entry + " " + name;
        applyEncounterOnHit(fight, key, result, random);
        if (isEncounter(fight, 2, 222) && name.startsWith("Tail Snare")) defencePenalty(fight, 2);
        if (isEncounter(fight, 4, 127) && name.startsWith("Cold Front")) {
            const sodden = fight.hero.conditions.drenched;
            addCounters(fight, "hero", "frost", sodden ? 3 : 1);
            if (!sodden) addCounters(fight, "hero", "drenched", 2);
        }
        if (isEncounter(fight, 4, 259) && currentAttack(fight).name.startsWith("Baleful Eye")) {
            for (let stack = 0; stack < (fight.poisonStacks ?? 0); stack++) {
                if (rollEncounter("1d6", random, "Baleful Eye · Outcome").total <= 3) healEnemy(fight, 4);
                else damage(fight, "hero", rollEncounter("1d3", random, "Baleful Eye · Damage").total, false);
            }
        }
        for (const effect of effects) {
            if (effect.condition && !fight.hero.conditions[effect.condition]) continue;
            for (const grant of effect.counters) {
                addCounters(fight, "hero", grant.status, rollEncounter(grant.amount, random, name + " · " + grant.status + " counters").total);
            }
            if (effect.loss) for (const stat of ["stamina", "spirit"]) fight.hero[stat] = Math.max(0, fight.hero[stat] - effect.loss);
            if (effect.heal) healEnemy(fight, rollEncounter(effect.heal, random, name + " · Enemy healing").total);
            if (effect.healPerCounter) healEnemy(fight, effect.healPerCounter.reduce((sum, status) => sum + fight.hero.counters[status], 0));
            if (effect.siphon) healEnemy(fight, result.before - result.after);
            if (effect.defence) (fight.defencePenalties ??= []).push({ ...effect.defence,
                from: fight.round + 1, through: fight.round + effect.defence.rounds });
            if (effect.nextDefence) (fight.nextDefence ??= []).push(effect.nextDefence);
        }
        if (result.after < result.before) {
            if (fight.cracklingShield > 0) {
                fight.cracklingShield--;
                if (!isEncounter(fight, 4, 369)) addCounters(fight, "enemy", "lightning", 2);
            }
            queuePassives(fight, "afterDamage");
            if (redAttack(fight) && equippedTrait(fight, "FERAL COUNTER") && !isEncounter(fight, 4, 369)) {
                fight.pending.push({ kind: "feralCounter", name: "Feral Counter" });
            }
        }
        applyTwinResolve(fight);
        fight.phase = "afterDefence";
        return result;
    }

    function applyEncounterOnHit(fight, key, result, random) {
        const hero = fight.hero;
        const counter = (status, amount) => addCounters(fight, "hero", status, amount);
        const dice = expression => rollEncounter(expression, random, key.slice(key.indexOf(" ") + 1) + " · Effect").total;
        const harm = expression => damage(fight, "hero", dice(expression), true);
        const check = (attribute, target) => rollCombatChallenge(fight, attribute, target, random,
            key.split(" ").slice(1).join(" ") + " · " + attribute + " check");
        switch (key) {
            case "1:48 Dire Growth": {
                const roots = fight.enemy.actions.find(attack => attack.name.startsWith("Biting Roots"));
                roots.damage = String(Number(roots.damage) + 1);
                break;
            }
            case "1:505 Shimmering Dust":
                fight.evadeDifficulty = (fight.evadeDifficulty ?? 0) + 1;
                break;
            case "1:514 Void Chains": fight.evadeBlocked = fight.round + 1; break;
            case "2:194 Tidal Surge":
                if (!check("agility", hero.conditions.drenched ? 12 : 10)) defencePenalty(fight, 1, ["evade"]);
                break;
            case "2:232 Ashen Cyclone": loseResources(fight, 2); defencePenalty(fight, 1); break;
            case "2:232 Breath of Silence": {
                const total = Object.values(targetOf(fight, "enemy").counters).reduce((sum, value) => sum + value, 0);
                if (total) fight.pending.push({ kind: "cleanseEnemy", remaining: Math.min(total, 2) });
                break;
            }
            case "2:318 Tail Swipe":
                counter("drenched", 2);
                (fight.nextDefence ??= []).push({ modes: ["parry", "evade"], increase: 1 });
                break;
            case "2:341 Drowning Cloak": if (!hero.conditions.drenched) counter("drenched", 2); break;
            case "3:143 Poison Bite": counter("venom", 2); break;
            case "3:143 Web Spray": fight.webs = (fight.webs ?? 0) + 1; break;
            case "3:148 Ripple Guard":
                if (fight.freeEvades) fight.freeEvades--;
                else loseResources(fight, 1);
                break;
            case "3:204 Drowned Faces": if (!check("will", 9)) harm("1d3"); break;
            case "3:204 Cold Revenge": if (hero.conditions.drenched) counter("frost", 3); break;
            case "3:341 Tidal Lash": if (hero.conditions.drenched && !check("agility", 10)) loseResources(fight, 2); break;
            case "3:352 Zealous Verdict": if (hero.conditions.drenched) harm("1d3"); break;
            case "3:355 Spirit Drain":
                if (fight.enemy.health < 40) {
                    const amount = Math.min(hero.spirit, dice("2d3"));
                    hero.spirit -= amount;
                    healEnemy(fight, amount);
                }
                break;
            case "3:415 Spore Burst": {
                const face = dice("1d6");
                if (face <= 2) counter("drenched", 1);
                else if (face <= 4) counter("curse", 3);
                else harm("1d3");
                break;
            }
            case "3:415 Blooming Death":
                if (hero.conditions.drenched) counter("bleed", 3);
                if (hero.conditions.curse) harm("2d3");
                break;
            case "3:478 Devouring Rot": {
                const target = targetOf(fight, "enemy");
                const total = Object.values(target.counters).reduce((sum, value) => sum + value, 0);
                target.counters = counters();
                fight.pending = fight.pending.filter(effect => effect.kind !== "threshold" || effect.side !== "enemy");
                for (let count = 0; count < total; count++) if (dice("1d6") >= 5) healEnemy(fight, 2);
                break;
            }
            case "3:478 Stinking Breath": {
                const stat = dice("1d6") <= 3 ? "stamina" : "spirit";
                hero[stat] = Math.max(0, hero[stat] - 2);
                break;
            }
            case "3:481 Crushing Depths":
                if (rollHero("1d6", random, "Crushing Depths", fight.talents?.includes("Cosmic Wisdom") ? 3 : 0).total <= fight.attachment) {
                    harm(String(fight.attachment));
                }
                break;
            case "3:523 Consuming Rake": {
                const total = hero.counters.bleed;
                for (let count = 0; count < total; count++) if (dice("1d6") >= 5) {
                    hero.counters.bleed--;
                    harm("3");
                }
                break;
            }
            case "4:108 Hallowed Strike":
                counter("curse", 3);
                if (hero.conditions.curse) healEnemy(fight, result.before - result.after);
                break;
            case "4:156 Rolling Thunder": defencePenalty(fight, 1, ["parry"], 2); break;
            case "4:177 Corrosive Tide": counter("drenched", 2); hero.armour = Math.max(0, hero.armour - 1); break;
            case "4:182 Gnashing Frenzy": counter("drenched", 2); counter("bleed", 2); healEnemy(fight, dice("1d3+1")); break;
            case "4:272 Corrosive Gore":
                counter("venom", 2);
                if (dice("1d6") <= 2) hero.armour = Math.max(0, hero.armour - 1);
                break;
            case "4:275 Impaling Charge": counter("bleed", 2); defencePenalty(fight, 1); break;
            case "4:277 Molten Venom": counter("drenched", 3); break;
            case "4:444 Frost Fire":
                counter("frost", 2);
                counter("curse", 2);
                if (hero.conditions.curse) harm("1d3");
                break;
        }
    }

    function healEnemy(fight, amount) {
        const enemy = targetOf(fight, "enemy");
        enemy.health = Math.min(enemy.maxHealth, enemy.health + amount);
        syncEnemyHealth(fight);
    }

    function loseResources(fight, amount) {
        for (const stat of ["stamina", "spirit"]) fight.hero[stat] = Math.max(0, fight.hero[stat] - amount);
    }

    function defencePenalty(fight, increase, modes = ["parry", "evade"], rounds = 1) {
        (fight.defencePenalties ??= []).push({ modes, increase, from: fight.round + 1, through: fight.round + rounds });
    }

    function resolveEncounterDamage(fight, name, random) {
        fight.phase = "afterDefence";
        const dice = expression => rollEncounter(expression, random, currentAttack(fight).name.split(" (")[0] + " · Effect").total;
        const check = (stat, difficulty, bonus = 0) => rollCombatChallenge(fight, stat, difficulty, random,
            stat + " check · " + name, bonus);
        const hurt = (amount, bypass = true) => applyEnemyDamage(fight, amount, bypass, random);
        switch (name) {
            case "sunken echoes":
            case "echolocation":
                fight.echoes = (fight.echoes ?? 0) + 1;
                break;
            case "melted clone":
                fight.clones = (fight.clones ?? 0) + 1;
                break;
            case "eye storm": {
                const face = dice("1d6");
                if (face <= 2) return hurt(dice("2d3"));
                if (face <= 4) addCounters(fight, "hero", "bleed", 2);
                else loseResources(fight, 2);
                break;
            }
            case "the eyes have it":
                fight.sight = { type: dice("1d6") <= 3 ? "foresight" : "hindsight", through: fight.round + 3 };
                fight.phase = "roundEnd";
                break;
            case "crushing roots":
                return hurt((check("might", 8) ? 5 : 10) - (targetOf(fight, "enemy").conditions.venom ? 1 : 0), false);
            case "sirens call":
                defencePenalty(fight, 2);
                if (fight.hero.conditions.drenched) return hurt(dice("2d3"));
                break;
            case "flinging frenzy": {
                const result = hurt(dice("2d3"));
                damage(fight, "enemy", dice("2d3"), true);
                fight.phase = "roundEnd";
                return result;
            }
            case "whispering chorus": {
                let result;
                if (!check("will", 10)) {
                    result = hurt(dice("2d3"));
                    loseResources(fight, 2);
                }
                fight.phase = "roundEnd";
                return result;
            }
            case "digestive acids":
            case "impalement": {
                const impaled = name === "impalement";
                if (impaled) addCounters(fight, "hero", "bleed", 1);
                const result = impaled ? null : hurt(dice("1d3"));
                fight.pending.push({ kind: "escape", impaled });
                return result;
            }
            case "black ice":
                addCounters(fight, "hero", "frost", 2);
                defencePenalty(fight, 1);
                break;
            case "treasure blind":
                defencePenalty(fight, 1, ["parry", "evade"], 2);
                break;
            case "ledge leaper": {
                const bonus = fight.talents?.includes("Athletics") ? 2 : 0;
                for (let test = 0; test < 3; test++) if (fight.prone || fight.broken || !check("agility", 12, bonus)) {
                    addCounters(fight, "hero", "frost", 1);
                    addCounters(fight, "hero", "lightning", 1);
                }
                break;
            }
            case "crushing tentacles": {
                const result = check("might", 12) ? null : hurt(dice("3d3"));
                fight.phase = "roundEnd";
                return result;
            }
        }
    }

    function dispelEcho(fight) {
        if (!isEncounter(fight, 2, 180) || !fight.echoes || fight.prone || fight.broken ||
            !["stamina", "spirit"].every(stat => fight.hero[stat] >= 1) ||
            !(fight.talents?.includes("Insight") || fight.special?.some(name => normalize(name) === "snake charmers flute"))) {
            throw Error("You need an echo, Insight or the Snake-charmer’s Flute, and 1 stamina and spirit.");
        }
        loseResources(fight, 1);
        fight.echoes--;
    }

    function resolveRoundRules(fight, random) {
        const attack = fight.attackIndex == null ? null : currentAttack(fight);
        const name = attack?.name.split(" (")[0];
        const dice = expression => rollEncounter(expression, random, (name ?? fight.enemy.name) + " · Round-end effect").total;
        if (isEncounter(fight, 4, 127) && fight.enemyTookDamage) fight.enemy.armour = Math.max(3, fight.enemy.armour - 1);
        if (isEncounter(fight, 1, 345)) fight.hero.health = Math.min(20, fight.hero.health + 1);
        if (isEncounter(fight, 2, 30) && fight.enemyTookDamage && fight.enemy.armour > 1) fight.pending.push({ kind: "carapace" });
        if (isEncounter(fight, 2, 475)) damage(fight, "enemy", 2, true);
        if (isEncounter(fight, 4, 133)) {
            if (fight.enemy.ignited) damage(fight, "enemy", rollEncounter("3d3", random, "Effigy of Flame · Damage").total, true);
            if (attack?.name.startsWith("Molten Spray")) {
                fight.enemy.fire = (fight.enemy.fire ?? 0) + 1;
                if (fight.enemy.fire >= 6) fight.enemy.ignited = true;
            }
        }
        if (isEncounter(fight, 4, 260)) {
            if (fight.enemy.armour <= 5) addCounters(fight, "hero", "venom", 1);
            if (attack?.name.startsWith("Shedding Riches")) fight.enemy.armour = Math.max(5, fight.enemy.armour - 1);
        }
        if (isEncounter(fight, 4, 182) && attack && attack.parry == null) {
            damage(fight, "enemy", dice(hasKeyword(fight, "quelled") ? "1d3+1" : "1d6"), true);
        }
        if (isEncounter(fight, 4, 272) && name === "Smash Down") {
            fight.templeDamage = (fight.templeDamage ?? 0) + 1;
            if (fight.templeDamage >= 3) {
                damage(fight, "hero", dice("1d3+1"), true);
                damage(fight, "enemy", dice("2d6"), true);
                fight.templeDamage = 0;
            }
        }
        if (isEncounter(fight, 4, 298) && attack?.parry != null) {
            damage(fight, "enemy", dice(hasKeyword(fight, "dwindling") ? "1d3+1" : "1d6"), true);
        }
        if (isEncounter(fight, 4, 299) && name === "Falling Daggers") {
            const attackRoll = rollEncounter("4d6", random, "Falling Daggers · Damage");
            damage(fight, "enemy", attackRoll.dice.filter(face => face <= 3).reduce((sum, face) => sum + face, 0), true);
        }
        if (isEncounter(fight, 4, 350) && ["Grinding Strain", "Friction Sparks"].includes(name)) {
            addCounters(fight, "hero", "lightning", 1);
            addCounters(fight, "enemy", "lightning", 1);
        }
        if (isEncounter(fight, 4, 433)) {
            if (fight.enemyDamageThisRound >= 5) {
                addCounters(fight, "hero", "drenched", 1);
                damage(fight, "hero", fight.hero.conditions.drenched ? 3 : 2, true);
            }
            if (name === "Dripping Roots") {
                const face = dice("1d6");
                if (face <= 2) {
                    const damageRoll = dice("1d3");
                    damage(fight, "hero", damageRoll, true);
                    damage(fight, "enemy", damageRoll, true);
                } else if (face >= 5) {
                    damage(fight, "hero", dice("1d3"), true);
                    defencePenalty(fight, 1, ["evade"]);
                }
            }
        }
        if (isEncounter(fight, 4, 431) && attack?.name.startsWith("Flesh Frenzy")) {
            attack.evade = Math.min(14, attack.evade + 1);
            attack.damage = String(Math.min(9, Number(attack.damage) + 1));
        }
        if (isEncounter(fight, 3, 291) && fight.clones) damage(fight, "hero", fight.clones, true);
        if (isEncounter(fight, 2, 180) && fight.echoes) damage(fight, "hero", fight.echoes * 2, true);
        for (const rule of fight.enemy.rules ?? []) {
            const effect = enemyAbility(rule);
            if (effect.type !== "roundEnd" || (effect.keyword && !hasKeyword(fight, effect.keyword)) ||
                (!effect.each && (effect.nonRed ? attack?.parry == null : !enemyRuleMatches(rule, attack)))) continue;
            if (effect.status) addCounters(fight, effect.side, effect.status, effect.amount);
            if (effect.damage) damage(fight, effect.side, rollEncounter(effect.damage, random, rule.name + " · Damage").total, true);
            if (effect.attrition && fight.attrition) damage(fight, effect.side, Math.ceil(fight.attrition / effect.attrition), true);
            if (effect.heal && fight.enemy.health > 0) healEnemy(fight, rollEncounter(effect.heal, random, rule.name + " · Enemy healing").total);
        }
    }

    function enemyOpening(fight, random) {
        const attack = currentAttack(fight);
        if (isEncounter(fight, 1, 232) && attack.name.startsWith("Slow Recovery")) return true;
        if (isEncounter(fight, 1, 412) && attack.name.startsWith("Bestial Cry")) {
            fight.bestialCries = (fight.bestialCries ?? 0) + 1;
            return true;
        }
        if (!isEncounter(fight, 4, 281) || !attack.name.startsWith("Break the Cycle")) return false;
        const wisdom = fight.talents?.includes("Cosmic Wisdom") ? 2 : 0;
        if (rollCombatChallenge(fight, "will", 13, random, "Break the Cycle · Will check", wisdom)) phaseChange(fight, 0);
        else {
            phaseChange(fight, 1);
            addCounters(fight, "hero", "curse", 2);
        }
        if (fight.hero.conditions.curse) damage(fight, "hero", rollEncounter("2d3", random, "Break the Cycle · Curse damage").total, true);
        return true;
    }

    function removeEncounterElement(fight, element) {
        if (fight.phase !== "enemyDamage" || enemyDamageSpec(fight).type !== "element" ||
            !fight.elements.includes(element)) throw Error("Choose an active element.");
        fight.elements = fight.elements.filter(value => value !== element);
        fight.phase = "afterDefence";
    }

    function resolveSpecialEnemyDamage(fight, amounts, bypass, random) {
        if (fight.phase !== "enemyDamage" || enemyDamageSpec(fight).type !== "manual") {
            throw Error("There is no special enemy damage to resolve.");
        }
        if (!amounts.length || !amounts.every(value => Number.isInteger(value) && value >= 0)) {
            throw Error("Enter damage as whole numbers, or 0 if no HP is lost.");
        }
        return applyEnemyDamage(fight, amounts, bypass, random);
    }

    function chooseCarapace(fight, lower) {
        if (fight.pending[0]?.kind !== "carapace") throw Error("There is no carapace choice available.");
        fight.pending.shift();
        if (lower) fight.enemy.armour = Math.max(1, fight.enemy.armour - 1);
    }

    function removeEnemyCounter(fight, status) {
        const effect = fight.pending[0];
        const target = targetOf(fight, "enemy");
        if (effect?.kind !== "cleanseEnemy" || !statuses.includes(status) || !target.counters[status]) {
            throw Error("Choose a counter on the opponent.");
        }
        target.counters[status]--;
        if (!--effect.remaining) fight.pending.shift();
    }

    function canDefend(fight, mode) {
        const attack = currentAttack(fight);
        if (fight.heroRollReview || fight.phase !== "defend" || !attack || fight.pending.length) return false;
        if (mode === "take") return true;
        if (fight.prone) return false;
        if (mode === "parry") return attack.parry != null && !fight.ranged && fight.parryBlocked !== fight.round;
        if (attack.evade == null || equippedTrait(fight, "IMMOVABLE MASS") || fight.broken || fight.evadeBlocked === fight.round) return false;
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
        applyTwinResolve(fight);
        if (mode === "parry" && fight.temporalShiftRound === fight.round) {
            fight.hit = false;
            fight.phase = "afterDefence";
        } else if (mode === "take") {
            fight.hit = true;
            fight.phase = "enemyDamage";
        } else {
            fight.phase = "defenceRoll";
        }
    }

    function rerollOffers(fight, kind, difficulty) {
        if (fight.warSuit) return [];
        const offers = [];
        const flute = fight.special?.some(item => normalize(item) === "snake charmers flute");
        const parry = kind === "defence" && fight.response === "parry";
        const evade = kind === "defence" && fight.response === "evade";
        const failed = fight.lastRoll.total < difficulty;
        if (kind === "attack" && fight.watchfulGazeRound === fight.round) offers.push({ id: "watchfulGaze", name: "Watchful Gaze" });
        if (kind === "attack" && fight.winnowRoll) offers.push({ id: "winnowTheWeak", name: "Winnow the Weak", remaining: 1 });
        if (parry && failed && fight.faithfulGuard === fight.round) {
            offers.push({ id: "faithfulGuard", name: "Faithful Guard", all: true, failedOnly: true });
        }
        if (parry && flute && isEncounter(fight, 1, 495) && (fight.usages.charmer?.count ?? 0) < 2) {
            offers.push({ id: "charmer", name: "Charmer", limit: 2 });
        }
        if (evade && !fight.usages.pounce && equippedTrait(fight, "POUNCE")) {
            offers.push({ id: "pounce", name: "Pounce", all: true, limit: 1, bonus: 1 });
        }
        if ((fight.usages.eldersForesight?.count ?? 0) < 2 && equippedTrait(fight, "ELDER’S FORESIGHT")) {
            offers.push({ id: "eldersForesight", name: "Elder’s Foresight", limit: 2 });
        }
        if (parry && failed && !fight.usages.obsidianRam && equippedTrait(fight, "OBSIDIAN RAM")) {
            offers.push({ id: "obsidianRam", name: "Obsidian Ram", all: true, limit: 1, bonus: 1, failedOnly: true });
        }
        if (evade && flute && isEncounter(fight, 3, 507)) offers.push({ id: "naturesDance", name: "Nature’s Dance" });
        if ((kind === "attack" || parry || evade) && ((flute && isEncounter(fight, 3, 127)) || isEncounter(fight, 3, 291))) {
            const shore = isEncounter(fight, 3, 291);
            const id = shore ? "songFromShore" : "songOfFire";
            const limit = shore ? 4 : 3;
            const remaining = limit - (fight.usages[id]?.count ?? 0);
            if (remaining > 0) offers.push({ id, name: shore ? "Song from the Shore" : "A Song of Fire", limit, remaining });
        }
        if (kind === "defence" && fight.stingroot && fight.lastRoll.dice.some(die => die <= 2)) {
            offers.push({ id: "sharpMind", name: "Sharp mind", maxFace: 2 });
        }
        if (parry && failed && equippedTrait(fight, "SHIELD BASH") && !fight.usages.shieldBash) {
            offers.push({ id: "shieldBash", name: "Shield Bash", all: true, limit: 1, failedOnly: true });
        }
        if (evade && isEncounter(fight, 4, 443) && fight.special?.some(item => normalize(item) === "silent waders") &&
            fight.lastRoll.dice.includes(1)) {
            offers.push({ id: "mireDancer", name: "Mire Dancer", maxFace: 1 });
        }
        return offers;
    }

    function reviewRerollOptions(fight) {
        const review = fight.rollReview;
        if (!review) return [];
        const offers = review.offers ?? (review.offer ? [review.offer] : []);
        return offers.filter(option =>
            (!option.failedOnly || fight.lastRoll.total < review.difficulty) &&
            (!option.maxFace || fight.lastRoll.dice.some(die => die <= option.maxFace)));
    }

    function resolveShadowLeap(fight, random) {
        if (!isEncounter(fight, 4, 369)) damage(fight, "enemy", rollHero("1d3", random, "Shadow Leap damage").total, true);
        fight.hero.stamina += 3;
    }

    function canArtfulDodge(fight) {
        return canDefend(fight, "evade") && !fight.usages.artfulDodger && equippedTrait(fight, "ARTFUL DODGER");
    }

    function artfulDodge(fight, random = Math.random) {
        if (!canArtfulDodge(fight)) throw Error("Artful Dodger is unavailable.");
        defend(fight, "evade");
        fight.usages.artfulDodger = { count: 1, round: fight.round };
        fight.hero.stamina += 4;
        fight.hero.spirit += 4;
        fight.rollReview = { kind: "defence", wind: fight.windEvade === fight.round, leap: fight.shadowLeapRound === fight.round };
        delete fight.shadowLeapRound;
        finishReviewedRoll(fight, random, true);
    }

    function reviewSuccessOptions(fight) {
        const review = fight.rollReview;
        if (!review || fight.lastRoll.total >= (review.difficulty ?? fight.enemy.defence)) return [];
        const options = [];
        const gap = (review.difficulty ?? fight.enemy.defence) - fight.lastRoll.total;
        if (review.kind === "defence" && fight.elements.includes("wind") && !fight.usages.rebound &&
            equippedTrait(fight, "REBOUND") && gap <= fight.hero.stamina) {
            options.push({ id: "rebound", name: "Rebound", cost: gap, resource: "stamina" });
        }
        if (review.kind === "defence" && fight.response === "evade" &&
            !fight.usages.slippery && equippedTrait(fight, "SLIPPERY")) {
            options.push({ id: "slippery", name: "Slippery", cost: 0 });
        }
        if (review.kind === "attack" && equippedTrait(fight, "FATED HERO") && !fight.usages.fatedHero) {
            options.push({ id: "fatedHero", name: "Fated Hero", cost: 0 });
        }
        if (passive(fight, "Blind Devotion") && !fight.usages.blindDevotion && fight.hero.spirit >= 2 &&
            !fight.prone && !fight.broken) {
            options.push({ id: "blindDevotion", name: "Blind Devotion", cost: 2 });
        }
        return options;
    }

    function acceptWithAbility(fight, id, random = Math.random) {
        const ability = reviewSuccessOptions(fight).find(option => option.id === id);
        if (fight.phase !== "reviewRoll" || !ability) throw Error("That roll override is unavailable.");
        fight.usages[id] = { count: 1, round: fight.round };
        fight.hero[ability.resource ?? "spirit"] -= ability.cost;
        if (id === "fatedHero") fight.strike.fatedHero = true;
        finishReviewedRoll(fight, random, true);
    }

    function reviewRoll(fight, kind, random, difficulty = fight.enemy.defence, wind, leap) {
        const offers = rerollOffers(fight, kind, difficulty);
        fight.rollReview = { kind, difficulty, wind, leap, offers, offer: offers[0] ?? null };
        const grease = kind === "defence" && fight.response === "evade" && availableRollSupplies(fight, "evadeRoll").length;
        if (offers.length || reviewDiceOptions(fight).length || reviewSuccessOptions(fight).length || grease) fight.phase = "reviewRoll";
        else finishReviewedRoll(fight, random);
    }

    function reviewDiceOptions(fight) {
        if (!fight.rollReview) return [];
        const { dice } = fight.lastRoll;
        const choices = faceReplacements(fight, dice);
        const defence = fight.rollReview.kind === "defence";
        for (const [id, name, allowed] of [
            ["darkFate", "Dark Fate", defence],
            ["fangedAbyss", "Fanged Abyss", defence],
            ["dissonantSlice", "Dissonant Slice", true],
            ["charm", "Charm", defence],
            ["purgingCharm", "Purging Charm", defence],
            ["rhythmicStrike", "Rhythmic Strike", defence]
        ]) {
            if (allowed && rerollBank(fight, id)) choices.push({ id, name: name + " · reroll one die",
                reroll: true, indices: dice.map((_, index) => index) });
        }
        if (fight.rollReview.kind === "defence") {
            for (const item of availableRollSupplies(fight, "charmSupply")) {
                choices.push({ id: "supply:" + item.index, name: item.name, indices: dice.map((_, index) => index), reroll: true });
            }
            for (const [index, value] of (fight.skullDice ?? []).entries()) {
                choices.push({ id: "skullTally", name: "Spend skull die", face: value,
                    modified: fight.skullDiceModified?.includes(index), skull: index, indices: dice.map((_, position) => position) });
            }
        }
        return choices;
    }

    function replaceReviewedDie(fight, id, index, skull, random = Math.random) {
        const choice = reviewDiceOptions(fight).find(option => option.id === id && option.skull === skull);
        if (fight.pending.length || fight.phase !== "reviewRoll" || !choice?.indices.includes(index)) throw Error("Choose a valid die.");
        if (id.startsWith("supply:")) {
            useSupply(fight, "inventory", +id.slice(7), random, { review: true, die: index });
            return;
        }
        const value = choice.reroll ? roll("1d6", random).total : id === "skullTally" ? fight.skullDice.splice(skull, 1)[0] : 6;
        if (id === "skullTally" && fight.skullDiceModified) {
            fight.skullDiceModified = fight.skullDiceModified.filter(die => die !== skull).map(die => die > skull ? die - 1 : die);
        }
        const result = fight.lastRoll;
        result.total += value - result.dice[index];
        changeDie(result, index, value);
        if (choice.reroll) spendReroll(fight, id);
        else if (id !== "skullTally") useFaceReplacement(fight, id);
    }

    function finishReviewedRoll(fight, random, forcedSuccess = false) {
        const { kind, difficulty, wind, leap, parryReroll } = fight.rollReview;
        delete fight.rollReview;
        const total = fight.lastRoll?.total;
        if (kind === "attack") {
            if (fight.strike.id === "luckyShot") defencePenalty(fight, -1);
            if (forcedSuccess || total >= (difficulty ?? fight.enemy.defence)) fight.phase = "heroDamage";
            else if (fight.strike.rule === "MATADOR’S COUNTER") {
                fight.response = null;
                fight.phase = "defend";
            } else {
                if (fight.strike.paid?.stamina && equippedTrait(fight, "CHEAP SHOT") && !fight.usages.cheapShot) {
                    queueStrikeChoice(fight, "Cheap Shot", [{ id: "refund", amount: fight.strike.paid.stamina, label: "Refund stamina" }]);
                }
                if (fight.strike.paid?.spirit && !fight.strike.recover && equippedTrait(fight, "RENEWAL") && !fight.usages.renewal) {
                    queueStrikeChoice(fight, "Renewal", [{ id: "refund", amount: fight.strike.paid.spirit, label: "Refund spirit" }]);
                }
                endStrike(fight);
            }
            return;
        }
        fight.hit = !forcedSuccess && total < difficulty;
        if (parryReroll && !fight.hit) {
            fight.attackModifier++;
            if (parryReroll === "obsidianRam" && !isEncounter(fight, 4, 369)) {
                damage(fight, "enemy", rollHero("2d3", random, "Obsidian Ram damage").total, true);
            }
        }
        if (fight.response === "parry" && !isEncounter(fight, 4, 369)) {
            if (!forcedSuccess && total === difficulty && equippedTrait(fight, "PERFECT BLOCK")) {
                queueStrikeChoice(fight, "Perfect Block", [{ id: "damage", label: "Deal 1 damage" }]);
            }
            if (!forcedSuccess && total === difficulty && fight.elements.includes("earth") && equippedTrait(fight, "STONE BLOCK")) {
                queueStrikeChoice(fight, "Stone Block", [{ id: "damage", label: "Deal 3 damage" }]);
            }
            if (!forcedSuccess && total >= difficulty + 2 && fight.hero.stamina > 0 && equippedTrait(fight, "STANCE BREAK")) {
                queueStrikeChoice(fight, "Stance Break", [{ id: "break", label: "Spend one stamina for +2 to hit" }]);
            }
            if (fight.hit && fight.hero.stamina > 0 && equippedTrait(fight, "IRON REBOUND")) {
                queueStrikeChoice(fight, "Iron Rebound", [{ id: "rebound", label: "Spend one stamina to deal 1d3 damage" }]);
            }
            if (fight.hit && equippedTrait(fight, "TARNISHED PRIDE")) fight.tarnishedPrideRound = fight.round;
        }
        if (!forcedSuccess && fight.response === "evade" && total === difficulty &&
            fight.elements.includes("wind") && equippedTrait(fight, "FALLING EDGE") && !isEncounter(fight, 4, 369)) {
            queueStrikeChoice(fight, "Falling Edge", [{ id: "damage", label: "Deal 1d3 and apply two bleed" }]);
        }
        if (!fight.hit && fight.response === "evade" && fight.freeEvade && !isEncounter(fight, 4, 369)) {
            if (equippedTrait(fight, "SIDE SWIPE")) fight.pending.push({ kind: "evadeDamage", name: "Side Swipe" });
            if (equippedTrait(fight, "NIGHT MIND") && fight.elements.includes("dark")) {
                fight.pending.push({ kind: "evadeDamage", name: "Night Mind", status: "curse" });
            }
            if (equippedTrait(fight, "STONE RIPPER") && fight.elements.includes("earth")) {
                fight.pending.push({ kind: "evadeDamage", name: "Stone Ripper", status: "venom" });
            }
        }
        if (fight.response === "evade" && !forcedSuccess && new Set(fight.lastRoll.dice).size < fight.lastRoll.dice.length &&
            equippedTrait(fight, "PERFECT BEAT")) fight.freeEvades++;
        if (fight.response === "evade" && !fight.hit && fight.freeEvade && equippedTrait(fight, "SENTINEL’S FLIGHT")) {
            fight.hero.stamina++;
            fight.hero.spirit++;
        }
        if (fight.response === "parry" && !fight.hit && fight.twinStrikeAttempt === fight.round) {
            fight.usages.twinStrike = { count: 1, round: fight.round };
            fight.twinStrikeRound = fight.round;
        }
        if (leap && !fight.hit) resolveShadowLeap(fight, random);
        if (wind) {
            delete fight.windEvade;
            if (!fight.hit && !isEncounter(fight, 4, 369)) {
                damage(fight, "enemy", rollHero("2d3", random, "Wind Rush damage").total, true);
            }
        }
        const checks = fight.response === "evade" && currentAttack(fight).evadeChecks;
        if (!fight.hit && checks && (fight.evadeChecksMade = (fight.evadeChecksMade ?? 0) + 1) < checks.length) {
            fight.phase = "defend";
            return;
        }
        fight.phase = fight.hit ? "enemyDamage" : "afterDefence";
    }

    function rerollDice(fight, indices, random = Math.random, offerId) {
        const offers = reviewRerollOptions(fight);
        const offer = offerId ? offers.find(item => item.id === offerId) : offers[0];
        if (fight.phase !== "reviewRoll" || !offer || !indices.length || new Set(indices).size !== indices.length ||
            !indices.every(index => Number.isInteger(index) && index >= 0 && index < fight.lastRoll.dice.length &&
                (!offer.maxFace || fight.lastRoll.dice[index] <= offer.maxFace)) ||
            (offer.remaining && indices.length > offer.remaining) || (offer.all && indices.length !== fight.lastRoll.dice.length)) {
            throw Error("Choose one or more dice to reroll.");
        }
        for (const index of indices) changeDie(fight.lastRoll, index, roll("1d6", random).total);
        fight.lastRoll.modifier += offer.bonus ?? 0;
        fight.lastRoll.total = fight.lastRoll.dice.reduce((sum, die) => sum + die, fight.lastRoll.modifier);
        if (offer.id === "shieldBash" || offer.id === "obsidianRam") fight.rollReview.parryReroll = offer.id;
        if (offer.limit) fight.usages[offer.id] = { count: (fight.usages[offer.id]?.count ?? 0) + (offer.remaining ? indices.length : 1), round: fight.round };
        const canStillReview = reviewSuccessOptions(fight).length || reviewDiceOptions(fight).length ||
            (fight.rollReview.kind === "defence" && fight.response === "evade" && availableRollSupplies(fight, "evadeRoll").length);
        if (canStillReview) {
            fight.rollReview.offer = null;
            fight.rollReview.offers = [];
        } else finishReviewedRoll(fight, random);
    }

    function spiritDrainCount(fight) {
        if (fight.warSuit || fight.ranged) return 0;
        return fight.loadout.filter(item => item?.actions.some(action => hasPrintedTrait(action, "SPIRIT DRAIN"))).length;
    }

    function firstStrikeBonus(fight) {
        return !fight.warSuit && fight.round === 1 &&
            fight.supplies?.inventory.some(item => normalize(item.name) === "scaled sheathe") ? 2 : 0;
    }

    function spiritCost(fight, cost, elements) {
        const heartwood = equippedTrait(fight, "HEARTWOOD") && elements?.some(element => element === "water" || element === "earth");
        const tides = passive(fight, "Glyph: Tides") && elements?.includes("water");
        return cost ? Math.max(1, cost - Number(Boolean(heartwood)) - Number(Boolean(tides))) : cost;
    }

    function hasFreeGlyphMove(fight) {
        return !fight.surprise && !fight.usages.glyphStalker &&
            (passive(fight, "Glyph: Stalker") || passive(fight, "M Glyph: Predator"));
    }

    function strikeCosts(fight, action) {
        const costs = fight.surprise ? {} : { ...(action.costs ?? (action.cost ? { [action.resource]: action.cost } : {})) };
        if (action.rule === "CELESTIAL SCARS" && action.sacrificeElement && costs.spirit) costs.spirit = 2;
        if (action.weapon && isEncounter(fight, 3, 422)) {
            const payment = action.resource ?? "stamina";
            costs[payment] = (costs[payment] ?? 0) + 1;
        }
        if (action.weapon && fight.hero.health <= 10 && spiritDrainCount(fight)) {
            for (const resource of ["stamina", "spirit"]) {
                if (costs[resource]) costs[resource] = Math.max(1, costs[resource] - 2);
            }
        }
        if (costs.stamina && hasFreeGlyphMove(fight)) delete costs.stamina;
        if (costs.stamina && fight.windSurge) costs.stamina = Math.max(0, costs.stamina - 1);
        if (action.echoed) delete costs.spirit;
        if (costs.spirit) costs.spirit = spiritCost(fight, costs.spirit, action.elements);
        if (action.ferocity && costs.stamina) {
            costs.health = (costs.health ?? 0) + costs.stamina;
            delete costs.stamina;
        }
        if (fight.graveMomentum && fight.elements.includes("dark") && action.sacrificeElement !== "dark") {
            costs.health = (costs.health ?? 0) + (costs.stamina ?? 0) + (costs.spirit ?? 0);
            delete costs.stamina;
            delete costs.spirit;
        }
        return costs;
    }

    function canSunkenEcho(fight) {
        const echo = fight.echoSpell;
        return (fight.phase === "roundEnd" || (fight.phase === "roundStart" && echo?.surprise)) &&
            !fight.pending.length && !combatEnded(fight) && !fight.usages.sunkenEcho &&
            echo?.round === fight.round && equippedTrait(fight, "SUNKEN ECHO") &&
            !missingElements(fight, fight.echoSpell.action).length;
    }

    function useSunkenEcho(fight) {
        if (!canSunkenEcho(fight)) throw Error("There is no combat spell to repeat.");
        const { action, surprise } = fight.echoSpell;
        fight.usages.sunkenEcho = { count: 1, round: fight.round };
        fight.phase = "attack";
        strike(fight, action);
        if (surprise) fight.strike.echoSurprise = true;
    }

    function canFerocity(fight, action) {
        return !action.ferocity && action.resource === "stamina" && equippedTrait(fight, "FEROCITY") &&
            !fight.usages.ferocity && Boolean(strikeCosts(fight, action).stamina);
    }

    function canAffordStrike(fight, action) {
        if (action.ferocity && !canFerocity(fight, { ...action, ferocity: false })) return false;
        if (action.dry && fight.hero.conditions.drenched) return false;
        if (action.id && fight.usages[action.id]?.count >= (action.limit ?? 1)) return false;
        return Object.entries(strikeCosts(fight, action)).every(([resource, cost]) =>
            (resource === "freeEvades" ? fight : fight.hero)[resource] >= cost);
    }

    function strike(fight, action) {
        if (fight.heroRollReview) throw Error("Resolve the current die roll first.");
        const matador = action.rule === "MATADOR’S COUNTER";
        if (matador && !matadorCounter(fight)) throw Error("Matador’s Counter requires an available unblockable attack.");
        if ((!matador && fight.phase !== "attack") || fight.pending.length) throw Error("Wait for the attack phase.");
        if (fight.warSuit && !action.warSuit) throw Error("Only the war-suit’s attack is available.");
        if (isEncounter(fight, 4, 369) && !action.ranged) throw Error("Only the equipped ranged weapon can affect this opponent.");
        if (missingElements(fight, action).length) throw Error("The required elements are not active.");
        if (action.ranged && (!fight.ranged || !fight.ammo || fight.hit || fight.response !== "evade")) {
            throw Error("Ranged attacks require ammo and a successful evade.");
        }
        if (fight.surprise === "weapon" && !action.weapon) throw Error("The surprise attack must use a weapon.");
        if (action.sacrificeElement && (action.rule !== "CELESTIAL SCARS" || !fight.elements.includes(action.sacrificeElement))) {
            throw Error("Choose an active element to remove.");
        }
        const costs = strikeCosts(fight, action);
        if (action.dry && fight.hero.conditions.drenched) throw Error("You cannot use this ability while sodden.");
        if (action.id && fight.usages[action.id]?.count >= (action.limit ?? 1)) {
            throw Error(action.limit ? "This ability has reached its per-fight limit." : "This ability is limited to once per fight.");
        }
        if (!canAffordStrike(fight, action)) throw Error("Insufficient resources.");
        if (!action.echoed && equippedTrait(fight, "SUNKEN ECHO") && !fight.usages.sunkenEcho &&
            action.resource === "spirit" && !action.recover && (action.rule || action.codexSpell)) {
            const echo = { ...action, echoed: true };
            delete echo.sacrificeElement;
            delete echo.id;
            fight.echoSpell = { action: echo, round: fight.round, surprise: Boolean(fight.surprise) };
        }
        if (action.sacrificeElement) fight.elements = fight.elements.filter(element => element !== action.sacrificeElement);
        if (hasFreeGlyphMove(fight) && (action.costs?.stamina || (action.resource === "stamina" && action.cost))) {
            fight.usages.glyphStalker = { count: 1, round: fight.round };
        }
        if (action.ferocity) fight.usages.ferocity = { count: 1, round: fight.round };
        if (action.id) fight.usages[action.id] = { count: (fight.usages[action.id]?.count ?? 0) + 1, round: fight.round };
        if (fight.graveMomentum && fight.elements.includes("dark")) fight.graveMomentum--;
        if (matador) {
            fight.matadorRound = fight.round;
            fight.response = "counter";
        }
        fight.strike = copy(action);
        fight.strike.targetIndex = fight.targetIndex;
        fight.strike.paid = costs;
        if (fight.windSurge && (action.costs?.stamina ?? (action.resource === "stamina" ? action.cost : 0))) {
            fight.strike.ignoreAccuracyPenalty = true;
            delete fight.windSurge;
        }
        if (action.rule === "TAXCALAN KISS") fight.strike.bypass = strikeTarget(fight).conditions.curse;
        weaponRules[action.rule]?.onUse?.(fight);
        delete fight.damagePools;
        delete fight.extraDamageDie;
        delete fight.damageRerolled;
        delete fight.bonusDamageDice;
        delete fight.bonusDamageModified;
        for (const [resource, cost] of Object.entries(costs)) {
            const pool = resource === "freeEvades" ? fight : fight.hero;
            if (resource === "health") spendHeroHealth(fight, cost);
            else pool[resource] -= cost;
        }
        if (action.ranged) fight.ammo--;
        applyTwinResolve(fight);
        if (!isEncounter(fight, 4, 369) && passive(fight, "Boon of Flame") && action.elements?.includes("fire") &&
            !fight.enemy.immuneElements?.includes("fire")) {
            damage(fight, "enemy", 1, true, fight.strike.targetIndex);
        }
        if (fight.boonOfWind && action.weapon && action.elements?.includes("wind") && !isEncounter(fight, 4, 369)) {
            damage(fight, "enemy", 2, true, fight.strike.targetIndex);
        }
        fight.phase = action.ranged || action.automatic || fight.temporalShiftRound === fight.round ||
            fight.twinStrikeRound === fight.round ? "heroDamage" : "attackRoll";
    }

    function endStrike(fight) {
        fight.phase = fight.surprise || fight.strike?.echoSurprise ? "roundStart" : "roundEnd";
        fight.surprise = null;
    }

    function advance(fight, random = Math.random) {
        if (fight.phase === "finished") throw Error("The encounter has ended.");
        if (fight.pending.length) {
            if (["cleanseEnemy", "carapace", "lunation", "resourceChoice", "counterChoice", "strikeChoice", "additionalCounters", "shadowCounter", "damageReview"].includes(fight.pending[0].kind)) throw Error("Choose how to resolve the encounter effect.");
            const effect = fight.pending.shift();
            if (effect.kind === "ascension") return damage(fight, "enemy", rollHero("1d3", random, effect.name + " damage").total, true, effect.index);
            if (effect.kind === "resilient") return resolveResilient(fight, effect, random);
            if (effect.kind === "ability") useAbility(fight, effect.ability, true);
            if (effect.kind === "threshold") {
                const result = threshold(fight, effect.side, effect.status, effect.index);
                if (effect.extra) addCounters(fight, effect.side, effect.status, effect.extra, effect.index);
                return result;
            }
            if (effect.kind === "weapon") weaponRules[effect.rule].effect(fight, effect.dice, effect.damage, effect.bonusDice, effect.total, random);
            if (effect.kind === "feralCounter" && rollHero("1d6", random, "Feral Counter").total >= 3) {
                return damage(fight, "enemy", rollHero("1d3", random, "Feral Counter damage").total, true);
            }
            if (effect.kind === "spiritRoots" && !isEncounter(fight, 4, 369)) return damage(fight, "enemy", rollHero("1d3", random, "Spirit Roots damage").total, true);
            if (effect.kind === "evadeDamage" || effect.kind === "sideSwipe") {
                const result = damage(fight, "enemy", 2, true);
                if (effect.status) addCounters(fight, "enemy", effect.status, 1);
                return result;
            }
            if (effect.kind === "crimsonSwipe") {
                damage(fight, "enemy", 2, true);
                addCounters(fight, "enemy", "bleed", 1);
            }
            if (effect.kind === "exitWarSuit") leaveWarSuit(fight);
            if (effect.kind === "attachmentTest") {
                if (!rollCombatChallenge(fight, "will", 9, random, "Unravelling Darkness · Will check")) {
                    fight.attachment = (fight.attachment ?? 0) + 1;
                }
            }
            if (effect.kind === "escape" && fight.hero.health > 0 && rollHero("1d6", random, "Break free").total < (effect.impaled ? 4 : 3)) {
                if (effect.impaled) addCounters(fight, "hero", "bleed", 2);
                const result = effect.impaled ? undefined : damage(fight, "hero", 2, true);
                if (fight.hero.health > 0) fight.pending.push(effect);
                return result;
            }
            return;
        }
        if (combatEnded(fight) ||
            (isEncounter(fight, 4, 369) && !fight.ammo && ["roundStart", "roundEnd"].includes(fight.phase))) {
            finish(fight);
            return;
        }
        switch (fight.phase) {
            case "roundStart":
                if (fight.echoSpell?.surprise) delete fight.echoSpell;
                if (fight.round === 1 && !fight.openingTraits) {
                    fight.openingTraits = true;
                    if (equippedTrait(fight, "RHYTHMIC STRIKE")) fight.rhythmicRerolls = 4;
                    if (!isEncounter(fight, 4, 369)) {
                        if (equippedTrait(fight, "WATERY GRAVE") && fight.elements.includes("water")) addCounters(fight, "enemy", "drenched", 1);
                        if (equippedTrait(fight, "UNSPOKEN WILL")) {
                            queueCounterChoice(fight, "Unspoken Will", "enemy", statuses, 3, 1, true);
                        }
                        if (equippedTrait(fight, "HUNTER’S MARK")) {
                            damage(fight, "enemy", rollHero("1d3", random, "Hunter’s Mark damage").total, true);
                            queueCounterChoice(fight, "Hunter’s Mark", "enemy", statuses, 1, 1);
                        }
                    }
                    if (passive(fight, "Starlit Champion")) {
                        fight.hero.health += fight.elements.length;
                        fight.pending.push({ kind: "resourceChoice", name: "Starlit Champion", rewards: { stamina: 2, spirit: 2 } });
                    }
                }
                if (fight.round === 1 && fight.darkFate == null && fight.elements.includes("dark") && equippedTrait(fight, "DARK FATE")) {
                    fight.darkFate = Math.floor((fight.attachment ?? 0) / 2);
                }
                if (fight.round === 1 && !fight.skullDice && (equippedTrait(fight, "SKULL TALLY") || passive(fight, "Skull Tally"))) {
                    const skulls = rollHero("3d6", random, "Skull Tally");
                    fight.skullDice = skulls.dice;
                    if (skulls.modified) fight.skullDiceModified = skulls.modified;
                }
                if (!fight.surpriseUsed && !fight.ranged && (isEncounter(fight, 1, 222) || isEncounter(fight, 1, 475))) {
                    fight.surpriseUsed = true;
                    fight.surprise = isEncounter(fight, 1, 475) ? "weapon" : "action";
                    fight.phase = "attack";
                    break;
                }
                applyTwinResolve(fight);
                fight.prone = fight.hero.stamina === 0;
                fight.broken = fight.hero.spirit === 0;
                delete fight.brokenSpiritRestored;
                if (!isEncounter(fight, 4, 369) && fight.elements.includes("water") && equippedTrait(fight, "COLD DOMINION")) {
                    addCounters(fight, "enemy", "frost", Number(fight.prone) + Number(fight.broken));
                }
                fight.response = null;
                fight.freeEvade = false;
                fight.evadeChecksMade = 0;
                fight.hit = false;
                fight.attackIndex = null;
                fight.strike = null;
                fight.frozenAttackBonus = 0;
                fight.enemyTookDamage = false;
                fight.enemyDamageThisRound = 0;
                if (isEncounter(fight, 3, 47)) addCounters(fight, "hero", "drenched", 1);
                queuePassives(fight, "roundStart");
                fight.phase = fight.broken ? "brokenRoll" : "enemySelect";
                break;
            case "brokenRoll": {
                const test = setRoll(fight, passive(fight, "Tainted Spirit") ? "6d6" : "5d6", 0, random);
                fight.brokenDamage = brokenRollDamage(test.dice);
                fight.phase = "brokenDamage";
                break;
            }
            case "brokenDamage":
                damage(fight, "hero", fight.brokenDamage, true);
                if (equippedTrait(fight, "MIND DRENCH") && !isEncounter(fight, 4, 369)) {
                    damage(fight, "enemy", fight.lastRoll.dice.filter(die => die === 3 || die === 4).length, true);
                    addCounters(fight, "enemy", "drenched", fight.lastRoll.dice.filter(die => die === 6).length);
                }
                fight.phase = "enemySelect";
                break;
            case "enemySelect": {
                const attacks = fight.enemy.actions;
                if (fight.enemy.random) {
                    const teotal = isEncounter(fight, 2, 204) ? fight.enemy.targets?.[0] : null;
                    const { total } = setRoll(fight, "1d6", teotal?.health > 0 && teotal.health <= 15 ? 2 : 0, random, "Enemy attack selection");
                    fight.attackIndex = attacks.findIndex(action => action.faces.includes(Math.min(total, 6)));
                    if (fight.attackIndex < 0) throw Error("This attack table has an uncovered dice face. Edit the fight state to set the attack.");
                } else fight.attackIndex = orderedAttack(fight);
                const enemy = targetOf(fight, "enemy");
                if (enemy.conditions.frost) {
                    enemy.conditions.frost = false;
                    fight.response = "frozen";
                    fight.frozenAttackBonus = 1;
                    fight.phase = "afterDefence";
                } else if (enemyOpening(fight, random)) {
                    fight.response = "opening";
                    fight.phase = "afterDefence";
                } else {
                    if (isEncounter(fight, 4, 277) && currentAttack(fight).name.startsWith("Greater Swarm")) fight.enemy.armour++;
                    fight.phase = "defend";
                    return applyFireWall(fight, random);
                }
                break;
            }
            case "enemyDamage": {
                const spec = enemyDamageSpec(fight);
                if (["manual", "element"].includes(spec.type)) throw Error("Use the encounter rules to resolve this attack.");
                if (spec.type === "rule") return resolveEncounterDamage(fight, spec.name, random);
                const modifier = targetOf(fight, "enemy").conditions.venom ? -1 : 0;
                if (spec.type === "fixed") {
                    const amounts = spec.amounts?.map(amount => amount + modifier) ??
                        setRoll(fight, spec.expression, modifier, random).total;
                    const extra = isEncounter(fight, 2, 230) && currentAttack(fight).name.startsWith("Haunting Howl") &&
                        fight.hero.conditions.curse ? (fight.attachment ?? 0) : 0;
                    const tazola = isEncounter(fight, 2, 204) && currentAttack(fight).name.startsWith("Piercing Shriek")
                        ? fight.enemy.targets?.[1] : null;
                    const bonus = extra + (tazola?.health > 0 && tazola.health <= 15 ? 3 : 0);
                    const applied = applyEnemyDamage(fight, bonus ? amounts + bonus : amounts, spec.bypass, random);
                    if (modifier && applied) applied.note = "−1 from poison";
                    return applied;
                }
                setRoll(fight, spec.expression, modifier, random, currentAttack(fight).name.split(" (")[0] + " · Enemy damage");
                fight.phase = "applyEnemyDamage";
                break;
            }
            case "applyEnemyDamage": {
                const spec = enemyDamageSpec(fight);
                const result = fight.lastRoll;
                const amount = spec.onlyOnes || spec.lowDice
                    ? result.dice.filter(die => die <= (spec.onlyOnes ? 1 : 2)).reduce((total, die) => total + die, result.modifier)
                    : result.total;
                const applied = applyEnemyDamage(fight, amount, spec.bypass, random);
                if (spec.blockParry) fight.parryBlocked = fight.round + 1;
                if (spec.onlyOnes && applied) applied.note = "Only dice showing 1 count";
                return applied;
            }
            case "defenceRoll": {
                const evadeBonus = fight.response === "evade" && isEncounter(fight, 2, 204) && livingTargets(fight) === 1 ? 2 : 0;
                const guardianBonus = isEncounter(fight, 4, 408) && livingTargets(fight) === 1 ? 1 : 0;
                const wind = fight.response === "evade" && fight.windEvade === fight.round;
                const printedBonus = fight.response === "evade" && ((isEncounter(fight, 2, 318) && hasKeyword(fight, "blinded")) ||
                    (isEncounter(fight, 1, 495) && fight.special?.some(item => normalize(item) === "flamewalker boots")) ||
                    (isEncounter(fight, 2, 207) && hasKeyword(fight, "roots") && currentAttack(fight).name.includes("(*)"))) ? 1 : 0;
                const evading = fight.response === "evade";
                const vineShot = evading && fight.vineShotRound === fight.round;
                const lice = evading && equippedTrait(fight, "LICE-RIDDLED");
                const kidney = fight.kidneyShot;
                const kidneyBonus = !evading && kidney && fight.round >= kidney.from && (kidney.through == null || kidney.through === fight.round);
                if (kidneyBonus) delete fight.kidneyShot;
                const firstStrike = !evading && firstStrikeBonus(fight);
                const haste = evading && fight.hasteRound === fight.round;
                const ensnared = fight.ensnareRound === fight.round;
                setRoll(fight, haste ? "3d6" : "2d6", fight.hero.agility + (ensnared ? Math.max(0, fight.nextModifier) : fight.nextModifier) + evadeBonus + guardianBonus +
                    printedBonus + (firstStrike || 0) + (wind ? 2 : 0) + Number(vineShot) + Number(Boolean(kidneyBonus)) - Number(lice && !ensnared), random);
                if (vineShot) delete fight.vineShotRound;
                if (haste) delete fight.hasteRound;
                fight.nextModifier = 0;
                const nextDefence = (fight.nextDefence ?? []).filter(penalty => penalty.modes.includes(fight.response))
                    .reduce((total, penalty) => total + (ensnared ? Math.min(0, penalty.increase) : penalty.increase), 0);
                fight.nextDefence = (fight.nextDefence ?? []).filter(penalty => !penalty.modes.includes(fight.response));
                const attack = currentAttack(fight);
                const needed = fight.response === "evade" && attack.evadeChecks ? attack.evadeChecks[fight.evadeChecksMade ?? 0] : attack[fight.response];
                const difficulty = (fight.defencePenalties ?? []).reduce((total, penalty) =>
                    penalty.from <= fight.round && fight.round <= penalty.through && penalty.modes.includes(fight.response) ?
                        total + (ensnared ? Math.min(0, penalty.increase) : penalty.increase) : total, needed) +
                    nextDefence + (!ensnared && fight.response === "parry" && fight.sight?.type === "foresight" && fight.round <= fight.sight.through ? 1 : 0);
                const additional = !ensnared && fight.response === "evade" ? (fight.evadeDifficulty ?? 0) + Math.floor((fight.webs ?? 0) / 2) +
                    Math.floor((fight.ash ?? 0) / 3) : 0;
                const bonus = (fight.checkBonuses ?? []).findIndex(item => item.round === fight.round && item.mode === fight.response);
                const checkBonus = bonus < 0 ? 0 : fight.checkBonuses.splice(bonus, 1)[0].amount;
                const leap = evading && fight.shadowLeapRound === fight.round;
                if (leap) delete fight.shadowLeapRound;
                const reactionBonus = checkBonus + (leap ? 2 : 0) + Number(fight.tidalPoolRound === fight.round) +
                    Number(fight.splinteredWebRound === fight.round) +
                    (fight.response === "parry" && fight.relentlessStaggerRound === fight.round ? 2 : 0) +
                    (fight.response === "parry" && fight.twinStrikeAttempt === fight.round ? 2 : 0) + (fight.futureDefenceBonus ?? 0);
                delete fight.futureDefenceBonus;
                fight.lastRoll.modifier += reactionBonus;
                fight.lastRoll.total += reactionBonus;
                reviewRoll(fight, "defence", random, difficulty + additional, wind, leap);
                break;
            }
            case "reviewRoll":
                finishReviewedRoll(fight, random);
                break;
            case "afterDefence":
                if (fight.response === "parry" && !fight.hit) {
                    queuePassives(fight, "parry");
                    if (!fight.warSuit && equippedActions(fight).some(action => hasPrintedTrait(action, "SNAGGED"))) {
                        const ability = { id: "snagged", name: "Snagged", limit: "fight",
                            target: "fight", stat: "attackModifier", change: 2 };
                        if (available(fight, ability)) fight.pending.push({ kind: "ability", ability });
                    }
                }
                if (fight.response === "evade" && !fight.hit) {
                    queuePassives(fight, "evade");
                    if (!fight.warSuit && fight.freeEvade && equippedActions(fight).some(action => hasPrintedTrait(action, "CRIMSON SWIPE"))) {
                        fight.pending.push({ kind: "crimsonSwipe" });
                    }
                }
                fight.phase = !fight.prone && !fight.broken &&
                    (fight.response === "frozen" || (!fight.ranged && ["parry", "opening"].includes(fight.response)) ||
                        (fight.ranged && fight.response === "evade" && !fight.hit && fight.ammo))
                    ? "attack" : "roundEnd";
                break;
            case "attackRoll": {
                fight.winnowRoll = equippedTrait(fight, "WINNOW THE WEAK") && strikeTarget(fight).counters.bleed >= 4;
                const printedAccuracy = weaponRules[fight.strike.rule]?.accuracy;
                const accuracy = typeof printedAccuracy === "function" ? printedAccuracy(fight) : printedAccuracy ?? 0;
                const willBonus = fight.strike.attribute === "will" && fight.willBonusRound === fight.round ? 2 : 0;
                const pride = fight.strike.attribute === "might" && fight.tarnishedPrideRound === fight.round;
                if (pride) delete fight.tarnishedPrideRound;
                const ensnared = fight.ensnareRound === fight.round;
                const modifier = value => ensnared ? Math.max(0, value) : value;
                setRoll(fight, "2d6", fight.hero[fight.strike.attribute] +
                    willBonus + Number(pride) + firstStrikeBonus(fight) + modifier(fight.nextModifier) +
                    modifier(fight.attackModifier) + (fight.frozenAttackBonus ?? 0) + Number(fight.winnowRoll) +
                    (ensnared || fight.strike.ignoreAccuracyPenalty ? Math.max(0, accuracy) : accuracy), random);
                fight.nextModifier = 0;
                fight.attackModifier = 0;
                fight.frozenAttackBonus = 0;
                reviewRoll(fight, "attack", random, fight.enemy.defence - (fight.warCryRound === fight.round ? 3 : 0));
                break;
            }
            case "heroDamage":
                if (fight.strike.armourDebuff) {
                    if (!["4:260", "4:350", "3:498"].includes(fight.enemy.book + ":" + fight.enemy.entry)) {
                        fight.armourDebuff = { amount: fight.strike.armourDebuff, from: fight.round + 1, through: fight.round + 2 };
                    }
                    endStrike(fight);
                } else if (fight.strike.recover) {
                    fight.hero[fight.strike.recover] += fight.strike.recover === "spirit" ? 2 : 1;
                    endStrike(fight);
                } else {
                    const rule = weaponRules[fight.strike.rule];
                    const expression = rule?.flatDamage ? String(rule.flatDamage(fight)) : fight.strike.dice;
                    fight.damagePools = Array.from({ length: rule?.damageSets ?? 1 }, () => roll(expression, random));
                    const bonusRoll = rule?.bonusRoll?.(fight);
                    if (bonusRoll) {
                        const bonus = rollHero(bonusRoll, random, fight.strike.name + " extra dice");
                        fight.bonusDamageDice = bonus.dice;
                        fight.bonusDamageModified = bonus.modified ?? [];
                    }
                    if (fight.twinStrikeRound === fight.round) {
                        fight.strike.damageBonus = (fight.strike.damageBonus ?? 0) + rollHero("2d3", random, "Twin Strike bonus damage").total;
                        delete fight.twinStrikeRound;
                    }
                    const selected = highestDamagePool(damagePools(fight));
                    fight.lastRoll = copy(fight.damagePools[selected.index]);
                    fight.phase = "applyHeroDamage";
                }
                break;
            case "applyHeroDamage": {
                const rule = weaponRules[fight.strike.rule];
                const pool = highestDamagePool(damagePools(fight));
                if (!pool.ready) throw Error("Choose the damage dice first.");
                const dice = pool.appliedDice;
                let adjusted = pool.total;
                if (isEncounter(fight, 1, 461) && fight.talents?.includes("Insight")) adjusted += 2;
                if (isEncounter(fight, 3, 481) && adjusted > effectiveArmour(fight, "enemy") &&
                    rollEncounter("1d6", random, "Chitinous Plate · Damage reduction").total >= 5) adjusted -= 2;
                const hindsight = fight.sight?.type === "hindsight" && fight.round <= fight.sight.through ?
                    dice.reduce((sum, die) => sum + Math.min(die - 1, 2), 0) : 0;
                const rolled = fight.enemy.dynamicArmour && !fight.strike.bypass ?
                    rollEncounter("1d6", random, "Enemy armour").total : effectiveArmour(fight, "enemy");
                const armour = Math.max(0, rolled - (rule?.armourPierce ?? 0) - (fight.strike.resonance ?? 0));
                const immune = fight.strike.elements?.some(element => fight.enemy.immuneElements?.includes(element));
                const result = damage(fight, "enemy", immune ? 0 : adjusted - hindsight, fight.strike.bypass, fight.strike.targetIndex,
                    armour, fight.strike.ranged ? rangedEffect : undefined);
                if (fight.strike.healDamage) fight.hero.health += result.before - result.after;
                if (immune) result.note = "Opponent is immune to this element’s damage";
                else if (pool.dice.some((die, index) => die !== pool.raw[index])) result.note = fight.strike.name + " used adjusted dice";
                if (!immune && rule?.effect) fight.pending.push({ kind: "weapon", rule: fight.strike.rule, dice,
                    bonusDice: fight.bonusDamageDice, damage: result.before - result.after, total: adjusted });
                if (!immune && result.after < result.before && fight.strike.ranged && fight.elements.includes("wind") &&
                    equippedTrait(fight, "STORM SHOT")) strikeCounters(fight, "lightning", 2);
                if (!immune && fight.strike.weapon && fight.fireAura && !fight.enemy.immuneElements?.includes("fire") &&
                    new Set(dice).size < dice.length && !isEncounter(fight, 4, 369)) {
                    damage(fight, "enemy", 1, true, fight.strike.targetIndex);
                }
                if (!immune && result.after < result.before && fight.strike.weapon && fight.frostEdge &&
                    fight.frostEdge === strikeWeapon(fight)?.name && rollHero("1d6", random, "Frost Edge").total === 6) strikeCounters(fight, "frost", 1);
                const daggers = fight.loadout.filter(item => item?.kind === "DAGGER").length;
                if (result.after < result.before && fight.strike.weapon && strikeWeapon(fight)?.kind === "DAGGER" &&
                    equippedTrait(fight, "DAGGER FLURRY") && !fight.usages.daggerFlurry) {
                    queueStrikeChoice(fight, "Dagger Flurry", [{ id: "flurry", dice: 2 * daggers + "d3", label: "Use Dagger Flurry" }]);
                }
                if (!immune && fight.strike.weapon) {
                    for (const status of actionCoatings(fight, fight.strike.name)) strikeCounters(fight, status, 1);
                }
                if (!immune && fight.strike.tidebrand) strikeCounters(fight, "venom", 1);
                if (fight.strike.fatedHero && !immune) queueCounterChoice(fight, "Fated Hero", "enemy", statuses, 1, 1, false, fight.strike.ranged);
                if (!immune && fight.strike.venom) strikeCounters(fight, "venom", fight.strike.venom);
                endStrike(fight);
                return result;
            }
            case "roundEnd":
                delete fight.echoSpell;
                fight.previousAvoided = !fight.hit && ["parry", "evade"].includes(fight.response);
                advanceEnemyPhase(fight, random);
                resolveRoundRules(fight, random);
                const drain = spiritDrainCount(fight);
                if (drain && fight.hero.health > 10) damage(fight, "hero", drain, true);
                const conflagration = fight.conflagration;
                if (conflagration && fight.round >= conflagration.from && fight.round <= conflagration.through) {
                    damage(fight, "enemy", rollHero("1d3", random, "Conflagration damage").total, true, conflagration.index);
                }
                if (fight.poisonCloud && !fight.warSuit) damage(fight, "enemy", 1, true, fight.poisonCloud.index);
                if (fight.coyoteCall && !fight.warSuit) damage(fight, "enemy", 1, false);
                for (const undertow of fight.undertows ?? []) {
                    if (undertow.round === fight.round && targetOf(fight, "enemy", undertow.index).health > 0) {
                        const armour = fight.enemy.dynamicArmour ? rollEncounter("1d6", random, "Undertow · Enemy armour").total : undefined;
                        damage(fight, "enemy", rollHero("3d3", random, "Undertow damage").total, false, undertow.index, armour);
                    }
                }
                if (fight.undertows) fight.undertows = fight.undertows.filter(undertow => undertow.round > fight.round);
                if (fight.roundHealing && !fight.usages.lastBreath) fight.hero.health += fight.roundHealing;
                queuePassives(fight, "roundEnd");
                fight.phase = "recover";
                break;
            case "recover": {
                const recovery = 6 + fight.hero.will - (fight.hero.conditions.venom ? 2 : 0);
                if (fight.prone) {
                    fight.hero.stamina = recovery;
                    fight.hero.conditions.frost = false;
                }
                if (fight.broken) {
                    fight.hero.spirit = recovery + Math.min(fight.hero.spirit, fight.brokenSpiritRestored ?? 0);
                    if (fight.elements.includes("water") && equippedTrait(fight, "MIND WELL")) {
                        fight.hero.spirit += recovery;
                    }
                }
                if (passive(fight, "Awakened Vigour") && !fight.usages.awakenedVigour && (fight.prone || fight.broken)) {
                    const options = [];
                    if (fight.prone) options.push({ id: "stamina", label: "Restore 1 extra stamina" });
                    if (fight.broken) options.push({ id: "spirit", label: "Restore 1 extra spirit" });
                    queueStrikeChoice(fight, "Awakened Vigour", options);
                }
                fight.phase = "nextRound";
                break;
            }
            case "nextRound":
                fight.round++;
                if (fight.checkBonuses) fight.checkBonuses = fight.checkBonuses.filter(bonus => bonus.round >= fight.round);
                fight.phase = "roundStart";
                break;
            default:
                throw Error("Choose a combat action first.");
        }
    }

    function canCinderDash(fight) {
        return fight.phase === "afterDefence" && fight.response === "evade" && fight.freeEvade && !fight.hit &&
            fight.elements.includes("fire") && fight.hero.spirit >= 2 && !fight.prone && !fight.broken &&
            fight.supplyUsed?.codices !== fight.round && !isEncounter(fight, 4, 369) &&
            fight.supplies?.codices.some(item => item.uses > 0 && codexSpell(item)?.cinderDash);
    }

    function advanceRoutineSteps(history, random = Math.random) {
        while (true) {
            const fight = history.present;
            if (fight.heroRollReview || fight.pending.length || combatEnded(fight)) return history;
            const labels = {
                afterDefence: "Resolve defence",
                roundEnd: "Resolve round end",
                recover: "Round recovery",
                ...(!fight.enemy.random ? { enemySelect: "Determine enemy attack" } : {})
            };
            const label = canReposition(fight) || canSunkenEcho(fight) || canCinderDash(fight) ? null : labels[fight.phase];
            if (!label) return history;
            history = transition(history, label, state => runHeroRolls(state, "advance", [], random));
        }
    }

    function advanceActionRolls(history, random = Math.random) {
        while (true) {
            const fight = history.present;
            if (fight.heroRollReview || fight.pending.length || combatEnded(fight)) break;
            const label = {
                defenceRoll: "Roll defence",
                attackRoll: "Roll to hit",
                heroDamage: fight.strike?.recover ? "Resolve recovery" : "Roll damage"
            }[fight.phase];
            if (!label) break;
            history = transition(history, label, state => runHeroRolls(state, "advance", [], random));
        }
        return advanceRoutineSteps(history, random);
    }

    function normalize(text) {
        return text.normalize("NFD").toLowerCase().replace(/\p{M}|['’]/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
    }

    function uniqueOptions(records, { location = false, definitions = [] } = {}) {
        const canonical = value => {
            if (Array.isArray(value)) return value.map(canonical);
            if (value == null || typeof value !== "object") return value;
            return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
        };
        const seen = new Set();
        const rulesByName = new Map();
        for (const rule of definitions) {
            const name = normalize(rule.name);
            if (!rulesByName.has(name)) rulesByName.set(name, []);
            rulesByName.get(name).push(rule);
        }
        return records.filter(record => {
            const { id, book, page, entry, ...properties } = record;
            const parts = [properties];
            if (location) parts.push({ book, entry });
            if (definitions.length) {
                const traits = record.actions ?? gearTraits(record);
                parts.push(traits.map(trait => {
                    const name = normalize(trait.name.split(" (")[0].split(" · ")[0]);
                    const rule = findAbility(rulesByName.get(name) ?? [], trait.name, record);
                    return rule ? [rule.cost, rule.text] : null;
                }));
            }
            const key = JSON.stringify(canonical(parts));
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }

    function findAbility(definitions, name, source = {}) {
        const key = passiveKey(name.split(" (")[0].split(" · ")[0]);
        const matches = definitions.filter(rule => passiveKey(rule.name) === key);
        return matches.find(rule => rule.book === source.book && rule.entry === source.entry && rule.page === source.page) ??
            (source.entry != null ? matches.find(rule => rule.book === source.book && rule.entry === source.entry) : undefined) ??
            matches.find(rule => rule.book === source.book && rule.page === source.page) ??
            matches.find(rule => rule.book === source.book) ?? matches[0];
    }

    function startTlachtli(hero, opponent, target) {
        const pools = [hero, opponent].flatMap(player => [player.agility, player.might]);
        if (!pools.every(value => Number.isInteger(value) && value >= 1 && value <= 6) ||
            !Number.isInteger(target) || target < 1) throw Error("Enter valid dice pools and a target score.");
        return { players: [{ agility: hero.agility, might: hero.might }, { ...opponent }], target, zone: 0,
            points: [0, 0], maxRerolls: hero.will, rerolls: hero.will, round: 1, dice: null, tie: false, winner: null };
    }

    function tlachtliRoll(match, random = Math.random) {
        if (match.dice || match.winner != null) throw Error("Resolve the current roll first.");
        const attribute = Math.abs(match.zone) === 2 ? "might" : "agility";
        match.dice = match.players.map(player => roll(player[attribute] + "d6", random).dice);
        delete match.modifiedDice;
    }

    function tlachtliReroll(match, index, random = Math.random) {
        if (!match.dice?.[0][index] || match.rerolls < 1) throw Error("No reroll is available for this die.");
        const rollResult = { dice: match.dice[0], modified: match.modifiedDice };
        changeDie(rollResult, index, roll("1d6", random).total);
        match.modifiedDice = rollResult.modified;
        match.rerolls--;
    }

    function tlachtliResolve(match) {
        if (!match.dice) throw Error("Roll both dice pools first.");
        const [hero, opponent] = match.dice.map(pool => pool.filter(face => face >= 5).length);
        if (Math.abs(match.zone) === 1 && !match.tie) {
            match.dice.forEach((pool, index) => {
                if (pool.some(face => pool.filter(die => die === face).length >= 3)) match.points[index] += 4;
            });
        }
        match.lastDice = match.dice;
        match.dice = null;
        match.tie = hero === opponent;
        if (match.tie) return;
        const direction = hero > opponent ? 1 : -1;
        if (Math.abs(match.zone) !== 2) match.zone += direction;
        else {
            if (Math.sign(match.zone) === direction) {
                match.points[direction === 1 ? 0 : 1] += 2;
                match.rerolls = match.maxRerolls;
            }
            match.zone = 0;
        }
        const [heroPoints, opponentPoints] = match.points;
        if (Math.max(heroPoints, opponentPoints) >= match.target && heroPoints !== opponentPoints) {
            match.winner = heroPoints > opponentPoints ? 0 : 1;
        }
        match.round++;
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

    const heroRollOperations = {
        advance: (fight, args, random) => advance(fight, random),
        invoke: (fight, [invocation, supply], random) => invoke(fight, invocation, random, supply),
        useSupply: (fight, [key, index, selection], random) => useSupply(fight, key, index, random, selection),
        useGearAbility: (fight, [id, selection], random) => useGearAbility(fight, id, random, selection),
        useDamageAddon: (fight, [id], random) => useDamageAddon(fight, id, random),
        chooseStrikeEffect: (fight, [id], random) => chooseStrikeEffect(fight, id, random),
        damageDecision: (fight, [id], random) => damageDecision(fight, id, random),
        rerollDice: (fight, [indices, id], random) => rerollDice(fight, indices, random, id ?? undefined),
        acceptWithAbility: (fight, [id], random) => acceptWithAbility(fight, id, random),
        modifyDamageDice: (fight, [id, pool, indices], random) => modifyDamageDice(fight, id, pool, indices, random),
        replaceReviewedDie: (fight, [id, index, skull], random) => replaceReviewedDie(fight, id, index, skull ?? undefined, random),
        resolveSpecialEnemyDamage: (fight, [amounts, bypass], random) => resolveSpecialEnemyDamage(fight, amounts, bypass, random),
        artfulDodge: (fight, args, random) => artfulDodge(fight, random)
    };

    function isHeroRollOperation(name) {
        return Object.hasOwn(heroRollOperations, name);
    }

    function combatChallengeOptions(fight, attribute) {
        if (fight.warSuit) return [];
        const inventory = supplyBlockedReason(fight, "inventory") ? [] : fight.supplies?.inventory ?? [];
        return challengeOptions({ inventory, passives: fight.passives ?? [], echoKnowingUsed: fight.echoKnowingUsed }, { attribute });
    }

    function applyEffectRollChoice(fight, result, choice, random) {
        const { id, die, face } = choice;
        if (id === "echo") {
            fight.echoKnowingUsed = true;
            result.automatic = "Echo of Knowing";
        } else if (id === "diviner") {
            result.total += face - result.dice[die];
            changeDie(result, die, face);
        } else if (id.startsWith("item:")) {
            const index = Number(id.slice(5));
            const items = fight.supplies.inventory;
            const item = items[index];
            if (normalize(item.name) === "obsidian figurine") result.automatic = item.name;
            else {
                result.modifier += 2;
                result.total += 2;
            }
            if (!(equippedTrait(fight, "SCAVENGE") && rollHero("1d6", random, "Scavenge").total === 6) && !--item.uses) items.splice(index, 1);
            (fight.supplyUsed ??= {}).inventory = fight.round;
        } else {
            result.total += 6 - result.dice[die];
            changeDie(result, die, 6);
            useFaceReplacement(fight, id);
        }
    }

    function runHeroRolls(fight, operation, args, random = Math.random, previous) {
        if (fight.heroRollReview) throw Error("Resolve the current die roll first.");
        const handler = heroRollOperations[operation];
        const darkMayBeInvoked = operation === "invoke" && hasShadowLuck(fight);
        const challengeMayBeRolled = ["advance", "damageDecision", "resolveSpecialEnemyDamage"].includes(operation) &&
            combatChallengeOptions(fight, "will").length;
        if (!previous && !darkMayBeInvoked && !challengeMayBeRolled && !faceReplacements(fight, [1]).length) return handler(fight, args, random);
        const before = copy(fight);
        // Replay the action from its unchanged starting state with the rolls already shown to the player.
        const draws = [...(previous?.draws ?? [])];
        const choices = previous?.choices ?? {};
        let draw = 0;
        let group = 0;
        let review;
        const stop = {};
        const recordedRandom = () => {
            if (draw === draws.length) draws.push(random());
            return draws[draw++];
        };
        recordedRandom.heroDice = (result, label, challenge, allowShadowLuck = true) => {
            const index = group++;
            if (Object.hasOwn(choices, index)) {
                for (const choice of choices[index]) applyEffectRollChoice(fight, result, choice, recordedRandom);
                return result;
            }
            const helpers = challenge ? combatChallengeOptions(fight, challenge.attribute).map(option => ({
                ...option, id: option.index == null ? option.id : "item:" + option.index
            })) : [];
            const faces = helpers.some(option => option.reroll) ? result.dice.map(() => 1) : result.dice;
            const options = faceReplacements(fight, faces, allowShadowLuck).map(option => ({
                ...option, indices: option.indices.filter(die => option.id !== "shadowLuck" || result.dice[die] === 1),
                remaining: option.id === "shadowLuck" ? 2 - (fight.usages.shadowLuck?.count ?? 0) : 1
            }));
            if (!options.length && !helpers.length) return result;
            review = { operation, args: copy(args), draws, choices, index, label, result, replacements: [], options };
            if (challenge) review.challenge = { ...challenge, options: helpers };
            throw stop;
        };
        try {
            return handler(fight, args, recordedRandom);
        } catch (error) {
            restoreFight(fight, before);
            if (error !== stop) throw error;
            fight.heroRollReview = review;
        }
    }

    function changeHeroEffectDie(fight, id, die) {
        const review = fight.heroRollReview;
        const option = review?.options.find(value => value.id === id);
        if (!option?.remaining || !option.indices.includes(die)) throw Error("Choose an available die.");
        review.result.total += 6 - review.result.dice[die];
        changeDie(review.result, die, 6);
        review.replacements.push({ id, die });
        option.remaining--;
        for (const choice of review.options) choice.indices = choice.indices.filter(index => index !== die);
    }

    function helpHeroEffectChallenge(fight, id, indices = [], random = Math.random) {
        const review = fight.heroRollReview;
        const options = review?.challenge?.options;
        const option = options?.find(value => value.id === id);
        if (!option) throw Error("That challenge ability is unavailable.");
        if (option.reroll) {
            if (!indices.length || new Set(indices).size !== indices.length || indices.some(die => die !== 0 && die !== 1)) {
                throw Error("Choose one or both challenge dice.");
            }
            for (const die of indices) {
                const face = roll("1d6", random).total;
                review.result.total += face - review.result.dice[die];
                changeDie(review.result, die, face);
                review.replacements.push({ id, die, face });
            }
            for (const replacement of review.options) {
                for (const die of indices) {
                    replacement.indices = replacement.indices.filter(index => index !== die);
                    if (replacement.id !== "shadowLuck" || review.result.dice[die] === 1) replacement.indices.push(die);
                }
                replacement.indices.sort((a, b) => a - b);
            }
        } else {
            review.replacements.push({ id });
            if (option.automatic) review.result.automatic = option.label.split(" · ")[0];
            else {
                review.result.modifier += 2;
                review.result.total += 2;
            }
        }
        review.challenge.options = option.automatic ? [] : options.filter(value => value.id !== id &&
            (option.index == null || value.index == null));
        if (option.automatic) review.options = [];
    }

    function acceptHeroEffectRoll(fight, random = Math.random) {
        const review = fight.heroRollReview;
        if (!review || !isHeroRollOperation(review.operation)) throw Error("There is no hero roll to resolve.");
        delete fight.heroRollReview;
        try {
            return runHeroRolls(fight, review.operation, review.args, random, {
                draws: review.draws, choices: { ...review.choices, [review.index]: review.replacements }
            });
        } catch (error) {
            fight.heroRollReview = review;
            throw error;
        }
    }

    globalThis.Sunfall = { copy, roll, statuses, createHero, timeline, transition, undo, redo, start,
        startChallenge, challengeOptions, helpChallenge, brokenDiceOptions, replaceBrokenDie, isCursedItem, effectiveTalents, transcribeCodex,
        currentAttack, defend, canDefend, strike, available, useAbility, addCounters, damage, search,
        supportedActions, equippedActions, switchWeapon, findAbility, combatSteps, effectiveArmour, canEchoStillness, echoStillness,
        enemyDamageSpec, advanceRoutineSteps, advanceActionRolls,
        talismanHealthBonus, loadoutArmour, gearTraits,
        canInvoke, invocationSupplyOptions, canCinderDash, gearAbilities, gearSelections, combatHealthMax, parseElements, missingElements, enemyAbility, enemyRuleMatches, enemyRuleHandled,
        removeEncounterElement, selectTarget, supplyBlockedReason, supplyEffects, supplyTargets, targetOf, syncEnemyHealth, applyAugment, augmentEffect,
        preserveAugment, bindAugment, hasPassive, recordPassive, removePassive, passiveTalentChoices,
        canEchoHolding, narrativeLoss, useBrotulaRoe, redeemFoolsGlamour,
        startTlachtli, tlachtliRoll, tlachtliReroll, tlachtliResolve, dispelEcho, isPersistent, codexSpell, canSpellbind, frostEdgeWeapons,
        savageCounter, useSavageCounter, matadorCounter, useMatadorCounter, canElementalFlux, elementalFlux, canClaimChippedWealth, claimChippedWealth, endStrike, reviewRerollOptions, chooseCarapace, removeEnemyCounter, combatEnded,
        clearCombat, restartCombat, restoreClearedCombat, updateCombatSupplies, isTalisman, moveTalisman, damagePools, damageDiceOptions, damageAddons, damageReviewOptions, canSunkenEcho, useSunkenEcho,
        canArtfulDodge, reviewSuccessOptions, availableRollSupplies, strikeCosts, canFerocity, canAffordStrike, canUseGraveAugment, useGraveAugment, chooseLunation, chooseResource, chooseCounter, counterChoiceOptions, additionalCounterOptions, chooseAdditionalCounter, canReposition, reposition, uniqueOptions, reviewDiceOptions, normalize,
        advance: (fight, random) => runHeroRolls(fight, "advance", [], random),
        invoke: (fight, spell, random, supply) => runHeroRolls(fight, "invoke", [spell, supply], random),
        useSupply: (fight, key, index, random, selection) => runHeroRolls(fight, "useSupply", [key, index, selection], random),
        useGearAbility: (fight, id, random, selection) => runHeroRolls(fight, "useGearAbility", [id, selection], random),
        useDamageAddon: (fight, id, random) => runHeroRolls(fight, "useDamageAddon", [id], random),
        chooseStrikeEffect: (fight, id, random) => runHeroRolls(fight, "chooseStrikeEffect", [id], random),
        damageDecision: (fight, id, random) => runHeroRolls(fight, "damageDecision", [id], random),
        rerollDice: (fight, indices, random, id) => runHeroRolls(fight, "rerollDice", [indices, id], random),
        acceptWithAbility: (fight, id, random) => runHeroRolls(fight, "acceptWithAbility", [id], random),
        modifyDamageDice: (fight, id, pool, indices, random) => runHeroRolls(fight, "modifyDamageDice", [id, pool, indices ?? []], random),
        replaceReviewedDie: (fight, id, index, skull, random) => runHeroRolls(fight, "replaceReviewedDie", [id, index, skull], random),
        resolveSpecialEnemyDamage: (fight, amounts, bypass, random) => runHeroRolls(fight, "resolveSpecialEnemyDamage", [amounts, bypass], random),
        artfulDodge: (fight, random) => runHeroRolls(fight, "artfulDodge", [], random),
        changeHeroEffectDie, helpHeroEffectChallenge, acceptHeroEffectRoll, isHeroRollOperation };
})();
