(() => {
    const format = "sunfall-companion-save";
    const version = 1;
    const maxBytes = 16 * 1024 * 1024;
    const phases = new Set(["roundStart", "brokenRoll", "brokenDamage", "enemySelect", "defend", "defenceRoll",
        "enemyDamage", "applyEnemyDamage", "afterDefence", "attack", "attackRoll", "heroDamage",
        "applyHeroDamage", "roundEnd", "recover", "nextRound", "finished", "reviewRoll"]);
    const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
    const string = value => typeof value === "string";
    const nonnegative = value => Number.isFinite(value) && value >= 0;
    const list = (value, check) => Array.isArray(value) && value.every(check);
    const named = value => record(value) && string(value.name);
    const gear = value => named(value) &&
        (value.traits == null || list(value.traits, named)) && (value.details == null || list(value.details, string));
    const weapon = value => gear(value) && string(value.kind) && [1, 2].includes(value.hands) && list(value.actions, named);
    const invocation = value => named(value) && string(value.elements);

    function validHero(hero) {
        if (!named(hero) || !string(hero.armourName)) return false;
        const values = ["book", "entry", "might", "agility", "will", "attachment", "health", "stamina", "spirit",
            "maxHealth", "maxStamina", "maxSpirit", "armour"];
        const lists = ["talents", "keywords", "special", "achievements", "passives"];
        return values.every(key => nonnegative(hero[key])) && lists.every(key => list(hero[key], string)) &&
            list(hero.weapons, weapon) && list(hero.invocations, invocation) &&
            ["talismans", "inventory", "codices", "journal"].every(key => list(hero[key], gear)) &&
            (hero.stash == null || list(hero.stash, gear)) && (hero.attrition == null || nonnegative(hero.attrition)) &&
            (hero.echoStillnessUsed == null || typeof hero.echoStillnessUsed === "boolean") &&
            (hero.echoKnowingUsed == null || typeof hero.echoKnowingUsed === "boolean") &&
            (hero.echoHoldingUsed == null || typeof hero.echoHoldingUsed === "boolean") &&
            (hero.passiveAcquisitions == null || list(hero.passiveAcquisitions, string)) &&
            (hero.armourItem == null || gear(hero.armourItem));
    }

    function fighter(value) {
        return record(value) && nonnegative(value.health) && nonnegative(value.armour) &&
            record(value.conditions) && record(value.counters) && Sunfall.statuses.every(key => nonnegative(value.counters[key])) &&
            list(value.immune, string);
    }

    function heroRollReview(value) {
        const index = value => Number.isInteger(value) && value >= 0;
        const itemId = value => string(value) && /^item:\d+$/.test(value);
        const replacement = item => record(item) &&
            ((["beyondTheGrave", "shadowLuck"].includes(item.id) && index(item.die)) ||
                (item.id === "diviner" && [0, 1].includes(item.die) && Number.isInteger(item.face) && item.face >= 1 && item.face <= 6) ||
                item.id === "echo" || itemId(item.id));
        const challenge = value => record(value) && ["might", "agility", "will"].includes(value.attribute) &&
            index(value.target) && value.target > 0 && list(value.options, option => record(option) &&
                string(option.label) && (["echo", "diviner"].includes(option.id) || itemId(option.id)));
        return record(value) && Sunfall.isHeroRollOperation(value.operation) && Array.isArray(value.args) &&
            list(value.draws, draw => Number.isFinite(draw) && draw >= 0 && draw < 1) &&
            record(value.choices) && Object.values(value.choices).every(items => list(items, replacement)) &&
            index(value.index) && string(value.label) && record(value.result) &&
            list(value.result.dice, Number.isInteger) && Number.isInteger(value.result.total) &&
            Number.isInteger(value.result.modifier) && list(value.replacements, replacement) &&
            list(value.options, option => named(option) && ["beyondTheGrave", "shadowLuck"].includes(option.id) &&
                index(option.remaining) && list(option.indices, die => index(die) && die < value.result.dice.length)) &&
            (value.challenge == null || challenge(value.challenge));
    }

    function combatState(fight) {
        if (fight === null) return true;
        if (!record(fight) || !phases.has(fight.phase) || !Number.isInteger(fight.round) || fight.round < 1 ||
            !fighter(fight.hero) || !fighter(fight.enemy) || !named(fight.enemy) ||
            !list(fight.enemy.actions, named) || !fight.enemy.actions.length) return false;
        return record(fight.baseline) && ["health", "stamina", "spirit"].every(key => nonnegative(fight.baseline[key])) &&
            ["stamina", "spirit", "might", "agility", "will"].every(key => nonnegative(fight.hero[key])) &&
            nonnegative(fight.enemy.defence) && list(fight.elements, string) &&
            list(fight.loadout, item => item === null || weapon(item)) &&
            (fight.reservePistols == null || list(fight.reservePistols, item => weapon(item) && item.kind === "PISTOL")) &&
            (fight.flourishWeapons == null || list(fight.flourishWeapons, weapon)) &&
            (fight.echoStillnessUsed == null || typeof fight.echoStillnessUsed === "boolean") &&
            (fight.echoKnowingUsed == null || typeof fight.echoKnowingUsed === "boolean") &&
            (fight.heroRollReview == null || heroRollReview(fight.heroRollReview)) &&
            (fight.ranged == null || weapon(fight.ranged)) && (fight.rangedChoice == null || weapon(fight.rangedChoice)) &&
            list(fight.abilities, named) && list(fight.pending, record) && record(fight.usages) &&
            (fight.supplies == null || (record(fight.supplies) && list(fight.supplies.inventory, gear) &&
                list(fight.supplies.codices, gear) && (fight.supplies.stash == null || list(fight.supplies.stash, gear)) &&
                (fight.supplies.talismans == null || list(fight.supplies.talismans, gear)))) &&
            (fight.enemy.targets == null || (list(fight.enemy.targets, target => named(target) && fighter({ ...target, armour: 0 })) &&
                Number.isInteger(fight.targetIndex) && Boolean(fight.enemy.targets[fight.targetIndex]))) &&
            (!fight.enemy.random || fight.enemy.actions.every(action => list(action.faces, Number.isInteger))) &&
            (fight.attackIndex == null || (Number.isInteger(fight.attackIndex) && !!fight.enemy.actions[fight.attackIndex]));
    }

    function validHistory(history, validState) {
        const entry = value => record(value) && string(value.label) && validState(value.state);
        return record(history) && validState(history.present) && list(history.past, entry) && list(history.future, entry) &&
            (history.startingFight == null || (validState === combatState && combatState(history.startingFight) &&
                history.startingFight.round === 1 && history.startingFight.phase === "roundStart"));
    }

    function challengeState(challenge) {
        return record(challenge) && ["might", "agility", "will"].includes(challenge.attribute) &&
            Number.isInteger(challenge.target) && challenge.target >= 1 && list(challenge.inventory, gear) &&
            typeof challenge.echoKnowingUsed === "boolean" && (challenge.automatic == null || string(challenge.automatic)) &&
            (challenge.divinerUsed == null || typeof challenge.divinerUsed === "boolean") &&
            record(challenge.result) && Number.isInteger(challenge.result.modifier) && Number.isInteger(challenge.result.total) &&
            list(challenge.result.dice, value => Number.isInteger(value) && value >= 1 && value <= 6) && challenge.result.dice.length === 2;
    }

    function storyGearState(state) {
        return record(state) && string(state.label) && list(state.inventory, gear) && list(state.codices, gear) &&
            typeof state.echoHoldingUsed === "boolean";
    }

    function encode(state) {
        return JSON.stringify({ format, version, state });
    }

    function decode(json) {
        let file;
        try {
            file = JSON.parse(json.replace(/^\uFEFF/, ""));
        } catch {
            throw Error("This file does not contain valid JSON.");
        }
        if (!record(file)) throw Error("Choose a Sunfall Companion save file.");
        if (Object.hasOwn(file, "format") && (file.format !== format || file.version !== version)) {
            throw Error("This Sunfall backup format or version is unsupported.");
        }
        const state = file.format === format ? file.state : file;
        if (!record(state) || !validHero(state.hero) || (state.fight !== null && !validHistory(state.fight, combatState)) ||
            (state.challenge != null && !validHistory(state.challenge, challengeState)) ||
            (state.storyGear != null && !validHistory(state.storyGear, storyGearState))) {
            throw Error("This file does not contain a complete Sunfall save.");
        }
        return state;
    }

    globalThis.SunfallSave = { encode, decode, maxBytes };
})();
