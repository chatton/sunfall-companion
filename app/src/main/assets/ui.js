(() => {
    const S = globalThis.Sunfall;
    const catalog = (globalThis.AndroidBooks ? JSON.parse(AndroidBooks.data("catalog") ?? "null") : globalThis.sunfallCatalog) ??
        { weapons: [], encounters: [], checklists: {} };
    const root = document.querySelector("#screen");
    const game = SunfallReader.create(root, bookSetup);
    const navigation = document.querySelector("nav");
    const settingsEntry = document.querySelector("#settings-entry");
    const notice = document.querySelector("#notice");
    const storageKey = "sunfall-save-v1";
    const fresh = () => ({ hero: S.createHero(), fight: null });
    let saved = fresh();
    let tab = game.deepLink ? "Game" : "Hero";
    let noticeTimer;
    let lastFreeRoll;
    let controlId = 0;
    let manualControlsOpen = false;
    let attackTableOpen = false;
    let backupMessage = "";
    let bookMessage = "";
    let bookBusy = false;
    const openSections = new Map();

    function report(error) {
        const active = Array.from(document.querySelectorAll("dialog[open] .dialog-message")).at(-1);
        if (active) {
            active.textContent = error.message || String(error);
            active.hidden = false;
            return;
        }
        notice.textContent = error.message || String(error);
        notice.hidden = false;
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => { notice.hidden = true; }, 7000);
    }

    try {
        const data = localStorage.getItem(storageKey);
        if (data) saved = JSON.parse(data);
    } catch (error) {
        report(error);
    }

    function update(change, redraw = true) {
        const next = { ...saved };
        change(next);
        persist(next);
        if (redraw) render();
    }

    function persist(next) {
        localStorage.setItem(storageKey, JSON.stringify(next));
        saved = next;
    }

    function heroChange(change, redraw = true) {
        update(data => {
            const previous = data.hero;
            data.hero = S.copy(data.hero);
            change(data.hero, data);
            const keys = ["inventory", "codices", "stash", "talismans"];
            if (data.fight?.present?.heroRollReview && [...keys, "attachment", "echoKnowingUsed", "echoStillnessUsed"].some(key =>
                JSON.stringify(previous[key]) !== JSON.stringify(data.hero[key]))) {
                throw Error("Resolve the current combat die roll first.");
            }
            if (data.fight?.present && Boolean(previous.echoKnowingUsed) !== Boolean(data.hero.echoKnowingUsed)) {
                data.fight = S.transition(data.fight, "Update Echo of Knowing", state => {
                    state.echoKnowingUsed = Boolean(data.hero.echoKnowingUsed);
                });
            }
            if (data.fight?.present?.supplies && keys.some(key =>
                JSON.stringify(previous[key] ?? []) !== JSON.stringify(data.hero[key] ?? []))) {
                if (keys.some(key => !data.fight.present.supplies[key])) {
                    const present = S.copy(data.fight.present);
                    for (const key of keys) present.supplies[key] ??= S.copy(previous[key] ?? []);
                    data.fight = { ...data.fight, present };
                }
                data.fight = S.transition(data.fight, "Update carried supplies or stash", state => S.updateCombatSupplies(state, data.hero));
            }
            if (data.fight?.present && previous.attachment !== data.hero.attachment) {
                data.fight = S.transition(data.fight, "Update attachment", state => { state.attachment = data.hero.attachment; });
            }
        }, redraw);
    }

    function step(label, change, settle = S.advanceRoutineSteps) {
        update(data => setFight(data, settle(S.transition(data.fight, label, change))));
    }

    function setFight(data, fight) {
        const before = data.fight?.present?.supplies;
        const after = fight.present?.supplies;
        const attachment = fight.present?.attachment;
        if (attachment != null && data.fight?.present?.attachment !== attachment) {
            data.hero = { ...data.hero, attachment };
        }
        for (const key of ["echoStillnessUsed", "echoKnowingUsed"]) {
            if (fight.present && Boolean(data.fight?.present?.[key]) !== Boolean(fight.present[key])) {
                data.hero = { ...data.hero, [key]: Boolean(fight.present[key]) };
            }
        }
        if (after) {
            for (const key of ["inventory", "codices", "stash", "talismans"]) {
                if (!after[key]) continue;
                if (JSON.stringify(before?.[key] ?? data.hero[key]) !== JSON.stringify(after[key])) {
                    if (before && JSON.stringify(before[key]) !== JSON.stringify(data.hero[key]) &&
                        JSON.stringify(after[key]) !== JSON.stringify(data.hero[key])) {
                        throw Error("Gear was edited after this combat step. Restore the prior gear before undoing or redoing the step.");
                    }
                    data.hero = { ...data.hero, [key]: S.copy(after[key]) };
                }
            }
        }
        data.fight = fight;
    }

    function node(tag, text, className) {
        const element = document.createElement(tag);
        if (text != null) element.textContent = text;
        if (className) element.className = className;
        return element;
    }

    function group(className, ...children) {
        const element = node("div", null, className);
        element.append(...children);
        return element;
    }

    function section(title, ...children) {
        const element = node("section");
        element.append(node("h3", title), ...children);
        return element;
    }

    function fold(title, ...children) {
        const element = node("details");
        element.append(node("summary", title), group("stack", ...children));
        return element;
    }

    function sheetGroup(title, ...children) {
        const element = node("fieldset", null, "sheet-group");
        element.append(node("legend", title), group("stack", ...children));
        return element;
    }

    function sheetFold(key, title, open, ...children) {
        const group = fold(title, ...children);
        group.classList.add("sheet-fold");
        group.open = openSections.get(key) ?? open;
        group.addEventListener("toggle", () => {
            if (group.isConnected) openSections.set(key, group.open);
        });
        return group;
    }

    function action(label, callback, { disabled = false, primary = false } = {}) {
        const button = node("button", label, primary ? "primary" : "");
        button.type = "button";
        button.disabled = disabled;
        button.addEventListener("click", () => {
            try { callback(); } catch (error) { report(error); }
        });
        return button;
    }

    function field(label, value = "", options = {}) {
        const { type = "text", min, max } = options;
        const input = node("input");
        input.type = type;
        input.value = value ?? "";
        if (min != null) input.min = min;
        if (max != null) input.max = max;
        if (type === "number") input.required = true;
        const wrapper = node("label", label);
        wrapper.append(input);
        return { element: wrapper, input, get: () => type === "number" ? input.valueAsNumber : input.value.trim() };
    }

    function select(label, options, current = "") {
        const input = node("select");
        for (const [value, caption] of options) {
            const option = node("option", caption);
            option.value = value;
            input.append(option);
        }
        input.value = current;
        const element = node("label", label);
        element.append(input);
        return { element, input, get: () => input.value };
    }

    function check(label, checked = false) {
        const input = node("input");
        input.type = "checkbox";
        input.checked = checked;
        const element = node("label", null, "check");
        element.append(input, node("span", label));
        return { element, input, get: () => input.checked };
    }

    function form(fields, label, callback) {
        const form = node("form");
        const submit = node("button", label, "primary");
        form.append(...fields, submit);
        form.addEventListener("submit", event => {
            event.preventDefault();
            try { callback(); } catch (error) { report(error); }
        });
        return form;
    }

    function modal(title, build, { dismissLabel = "Close", focusDismiss = false } = {}) {
        const dialog = node("dialog");
        const heading = node("h3", title);
        heading.id = "dialog-title-" + ++controlId;
        dialog.setAttribute("aria-labelledby", heading.id);
        const message = node("p", null, "dialog-message");
        message.setAttribute("role", "alert");
        message.hidden = true;
        const content = group("stack", heading, message);
        const close = () => dialog.close();
        const dismiss = action(dismissLabel, close);
        dismiss.autofocus = focusDismiss;
        content.append(...build(close), dismiss);
        dialog.append(content);
        dialog.addEventListener("close", () => dialog.remove());
        document.body.append(dialog);
        dialog.showModal();
    }

    function number(label, value, min = 0, max) {
        return field(label, value, { type: "number", min, max });
    }

    function textArea(label, value = "") {
        const input = node("textarea");
        input.rows = 2;
        input.value = value ?? "";
        const element = node("label", label);
        element.append(input);
        return { element, input, get: () => input.value.trim() };
    }

    function heroScreen() {
        const hero = saved.hero;
        const name = field("Name", hero.name);
        const attrs = ["might", "agility", "will"].map(key => [key, number(key, hero[key], 1, Math.max(6, hero[key]))]);
        const conditions = ["health", "stamina", "spirit"].map(key => {
            const max = "max" + key[0].toUpperCase() + key.slice(1);
            const current = number("Current " + key, hero[key]);
            const maximum = number("Maximum " + key, hero[max], 1);
            for (const field of [current, maximum]) {
                const label = field.element.firstChild;
                label.replaceWith(node("span", label.textContent, "visually-hidden"));
            }
            return [key, max, current, maximum];
        });
        const talentList = ["Athletics", "Celestial Lore", "Cosmic Wisdom", "Dual Wielding", "Forager",
            "Insight", "Iron Will", "Moon Cant", "Performance", "Pictography"];
        const effective = S.effectiveTalents(hero);
        const talentFields = [...new Set([...talentList, ...effective, ...hero.talents])].map(value => {
            const carried = !hero.talents.includes(value) && effective.includes(value);
            const toggle = check(value + (carried ? " · carried gear" : ""), carried || hero.talents.includes(value));
            toggle.input.disabled = carried;
            return { value, toggle, carried };
        });
        root.append(section("Hero sheet", form([
            name.element,
            sheetGroup("Attributes", group("grid sheet-attributes", ...attrs.map(([, f]) => f.element))),
            sheetGroup("Conditions",
                group("sheet-condition condition-headings", node("span", "Maximum"), node("span"), node("span", "Current")),
                ...conditions.map(([key, , current, max]) =>
                    group("sheet-condition", max.element, node("strong", key), current.element))),
            sheetGroup("Talents", group("sheet-checklist", ...talentFields.map(({ toggle }) => toggle.element)))
        ], "Save hero", () => heroChange(hero => {
            hero.name = name.get();
            for (const [key, f] of attrs) hero[key] = f.get();
            for (const [key, max, current, field] of conditions) {
                hero[key] = current.get();
                hero[max] = field.get();
            }
            hero.talents = talentFields.filter(({ toggle, carried }) => toggle.get() && !carried).map(({ value }) => value);
        }))));
    }

    function gearCard(record, type, open, { traits = [], stats = [], hands } = {}) {
        const card = action("", open);
        card.classList.add("gear-card");
        card.setAttribute("aria-label", record.name);
        card.setAttribute("aria-description", [type, ...(hands ? [hands + " hands"] : []),
            ...traits.map(trait => [trait.name, trait.dice].filter(Boolean).join(" ")), ...stats].join(", "));
        card.setAttribute("aria-haspopup", "dialog");
        const band = (className, ...text) => {
            const element = node("span", null, className);
            element.append(...text);
            return element;
        };
        card.append(band("gear-card-face",
            node("strong", record.name + (hands ? " (" + hands + "H)" : ""), "gear-card-name"),
            node("span", type, "gear-card-type"),
            ...(traits.length ? [band("gear-card-traits", ...traits.map(trait =>
                node("span", trait.name + (trait.dice ? " (" + trait.dice + ")" : ""),
                    trait.inline ? "gear-card-effect" : "")))] : []),
            ...(stats.length ? [band("gear-card-stats", ...stats.map(stat => node("span", stat)))] : [])));
        return card;
    }

    function gearStats(item) {
        return [item.armour ? "+" + item.armour + " armour" : null,
            item.health ? "+" + item.health + " health" : null,
            item.ammo != null ? "×" + item.ammo + " ammo" : null,
            item.uses ? "×" + item.uses + (item.uses === 1 ? " use" : " uses") : null,
            item.elements || null,
            item.barter ? item.barter + " barter" : null].filter(Boolean);
    }

    function gearCardTraits(item) {
        const lines = [];
        let inline;
        for (const trait of S.gearTraits(item)) {
            if (inline) inline.name += " " + trait.name;
            else if (trait.name.startsWith("(")) {
                inline = { name: trait.name, inline: true };
                lines.push(inline);
            } else lines.push(trait);
            if (inline?.name.endsWith(")")) inline = null;
        }
        return lines;
    }

    function itemCard(record, key, open, type = key === "codices" ? "Codex" : "Inventory") {
        const talisman = key === "talismans" || (["inventory", "stash"].includes(key) && S.isTalisman(record, catalog.talismans));
        const armour = key === "armour" || (["inventory", "stash"].includes(key) && record.id?.startsWith("armour-"));
        const item = talisman ? { ...record, health: S.talismanHealthBonus([record], catalog.talismans) } : record;
        return gearCard(record, talisman ? "Talisman" : armour ? "Body armour" : type, open, {
            traits: gearCardTraits(record),
            stats: [...gearStats(item), ...(key === "codices" && S.isPersistent(record) ? ["Once per fight"] : []),
                ...(S.isCursedItem(record) ? ["Must remain carried"] : [])]
        });
    }

    function traitEditor(source, weapon = false) {
        const list = group("stack");
        let rows = [];
        function add(entry) {
            const name = field("Trait or action name", entry.name);
            name.input.required = true;
            const rules = textArea("Custom rules (optional)", entry.ruleText);
            const attack = weapon ? attackFields(entry) : null;
            const row = {
                get: () => {
                    if (!name.get()) throw Error("Enter a trait name or remove the empty row.");
                    const trait = { name: name.get(), ...(rules.get() ? { ruleText: rules.get() } : {}) };
                    return attack ? { ...trait, ...attack.get() } : trait;
                }
            };
            const card = group("gear-trait", name.element, rules.element,
                ...(attack ? [attack.element] : []),
                group("row", ...(entry.name ? [abilityLink(entry.name, source, entry.dice)] : []),
                    action("Remove trait", () => {
                        rows = rows.filter(item => item !== row);
                        card.remove();
                    })));
            rows.push(row);
            list.append(card);
        }
        function replace(item) {
            source = item;
            rows = [];
            list.replaceChildren();
            for (const entry of weapon ? item.actions ?? [] : S.gearTraits(item)) add(entry);
        }
        const element = group("stack", node("h3", weapon ? "Traits and attacks" : "Traits"),
            node("small", "Custom rule text is for reference. Apply its effects manually."),
            list, action("Add trait", () => add({})), fold("Find printed trait", abilityPicker(rule => add({ name: rule.name }))));
        replace(source);
        return { element, replace, get: () => rows.map(row => row.get()) };
    }

    function attackFields(entry) {
        const dice = field("Damage dice (optional)", entry.dice);
        const cost = field("Cost override (optional)", entry.cost, { type: "number", min: 0 });
        cost.input.required = false;
        const resource = select("Cost resource", [["", "Default"], ["stamina", "Stamina"], ["spirit", "Spirit"]],
            entry.resource ?? "");
        const armour = select("Armour", [["", "Default"], ["apply", "Apply armour"], ["ignore", "Ignore armour"]],
            entry.bypass == null ? "" : entry.bypass ? "ignore" : "apply");
        const elements = field("Required elements (optional)", entry.elements?.join(", "));
        return {
            element: group("stack", group("grid", dice.element, cost.element, resource.element, armour.element), elements.element),
            get: () => {
                if (dice.get()) S.roll(dice.get(), () => 0);
                return { dice: dice.get() || null, elements: S.parseElements(elements.get()),
                    ...(cost.input.value ? { cost: cost.get() } : {}),
                    ...(resource.get() ? { resource: resource.get() } : {}),
                    ...(armour.get() ? { bypass: armour.get() === "ignore" } : {}) };
            }
        };
    }

    function armourPanel(hero) {
        const item = { ...hero.armourItem, name: hero.armourName, armour: hero.armour };
        return sheetGroup("Armour", hero.armourName ? itemCard(item, "armour", modifyArmour) :
            action("Equip armour", modifyArmour));
    }

    function modifyArmour() {
        const hero = saved.hero;
        let item = hero.armourItem ?? {};
        modal("Modify armour", close => {
            const name = field("Name", hero.armourName);
            const armour = number("Body armour rating", hero.armour);
            const health = number("Health bonus", item.health ?? 0);
            const barter = number("Barter value", item.barter ?? 0);
            const notes = textArea("Notes", item.notes);
            const traits = traitEditor(item);
            const find = catalogPicker("armour", "Find armour", selected => {
                item = selected;
                name.input.value = item.name;
                armour.input.value = item.armour;
                health.input.value = item.health ?? 0;
                barter.input.value = item.barter ?? 0;
                notes.input.value = item.notes ?? "";
                traits.replace(item);
            }, item => "+" + item.armour + " armour");
            return [find, form([name.element, group("grid", armour.element, health.element, barter.element), notes.element, traits.element],
                "Save armour", () => {
                    const updated = { ...item, name: name.get(), armour: armour.get(), health: health.get(), barter: barter.get(),
                        notes: notes.get(), traits: traits.get() };
                    if (!updated.name) throw Error("Enter an armour name.");
                    close();
                    heroChange(hero => {
                        hero.armourItem = updated;
                        hero.armourName = updated.name;
                        hero.armour = updated.armour;
                    });
                }), ...(hero.armourName ? [action("Unequip armour", () => {
                    close();
                    heroChange(hero => Object.assign(hero, { armourItem: null, armourName: "", armour: 0 }));
                })] : [])];
        });
    }

    function listEditor(label, key, fields, limit, caption = "Find " + label.toLowerCase()) {
        const records = saved.hero[key] ?? [];
        const editableTraits = ["talismans", "inventory", "stash", "codices"].includes(key);
        const fight = saved.fight?.present;
        const activeFight = fight && fight.phase !== "finished";
        const locked = activeFight && ["inventory", "codices"].includes(key);
        function itemActions(record, index, close) {
            const actions = [];
            const button = (label, change, disabled) => actions.push(action(label, () => {
                close();
                change();
            }, { disabled }));
            const equipped = key === "talismans";
            if (equipped || (key === "inventory" && S.isTalisman(record, catalog.talismans))) {
                const full = equipped ? saved.hero.inventory.length >= 12 : saved.hero.talismans.length >= 2;
                button(equipped ? "Move to inventory" : "Equip talisman",
                    () => heroChange(hero => S.moveTalisman(hero, key, index, catalog.talismans)), activeFight || full);
            }
            if (key === "inventory") {
                if (record.uses > 0 && S.gearTraits(record).some(trait => trait.name === "TRANSCRIBE")) {
                    button("Transcribe", () => chooseCodexToCopy(index),
                        activeFight || !saved.hero.codices.length || saved.hero.codices.length >= 6);
                }
                if (record.preservedAugment) button("Bind augment", () => chooseAugment(index), activeFight);
                if (S.normalize(record.name) === "brotula roe" && record.uses) {
                    button("Use for an Insight check", () => useStoryGear("Brotula Roe · Insight for this check",
                        hero => S.useBrotulaRoe(hero, index)), activeFight);
                }
                if (S.normalize(record.name) === "everbright gems") {
                    button("Trade Everbright Gems", () => chooseGlamourTrade(index), activeFight);
                }
            }
            if (["stash", "inventory"].includes(key)) {
                button(key === "inventory" ? "Stash" : "Carry", () => heroChange(hero => {
                    const destination = key === "inventory" ? "stash" : "inventory";
                    (hero[destination] ??= []).push(hero[key].splice(index, 1)[0]);
                }), activeFight || (key === "stash" && saved.hero.inventory.length >= 12));
            }
            return actions;
        }
        function edit(index) {
            const record = records[index] ?? {};
            const cursed = record.name && S.isCursedItem(record);
            modal(record.name || "Add " + label.toLowerCase(), close => {
                if (cursed || locked) return [
                    node("p", cursed ? "Cursed Eye · must remain carried" : "Gear editing is unavailable during combat."),
                    ...S.gearTraits(record).map(trait => abilityLink(trait.name, record))
                ];
                const inputs = fields.map(([fieldKey, caption, numeric]) => {
                    const value = key === "talismans" && fieldKey === "health"
                        ? S.talismanHealthBonus([record], catalog.talismans) : record[fieldKey];
                    return [fieldKey, numeric ? number(caption, value ?? 0) : field(caption, value)];
                });
                let selected = record;
                const traits = editableTraits ? traitEditor(record) : null;
                const selectItem = item => {
                    selected = item;
                    for (const [key, input] of inputs) {
                        input.input.value = item[key] ?? (input.input.type === "number" ? 0 : "");
                    }
                    traits?.replace(item);
                };
                return [catalogPicker(key, caption, selectItem, item => itemSummary(key, item)),
                form([...inputs.map(([, input]) => input.element), ...(traits ? [traits.element] : [])], "Save", () => {
                    const next = Object.fromEntries(inputs.map(([key, input]) => [key, input.get()]));
                    if (!next.name) throw Error("Enter a name.");
                    if (traits) next.traits = traits.get();
                    close();
                    heroChange(hero => { (hero[key] ??= [])[index] = { ...selected, ...next }; });
                }), ...(record.name ? [...itemActions(record, index, close), action("Remove", () => {
                    close();
                    heroChange(hero => hero[key].splice(index, 1));
                })] : []), ...(record.name && ["inventory", "codices"].includes(key) && !S.isCursedItem(record) ?
                    [action("Record narrative loss", () => { close(); chooseNarrativeLoss(key, index, record); })] : [])];
            });
        }
        const cards = records.map((record, index) => key === "journal" ?
            sheetEntry(record.name, () => edit(index), "Book " + record.book + " · §" + record.entry) :
            itemCard(record, key, () => edit(index), key === "invocations" ? "Invocation" : undefined));
        const addLabels = { talismans: "Add talisman", inventory: "Add item", codices: "Add codex" };
        const title = label + " (" + records.length + (limit ? "/" + limit : "") + ")";
        const contents = [
            ...(cards.length ? [group(key === "journal" ? "sheet-checklist" : "gear-grid", ...cards)] : []),
            action(addLabels[key] ?? "Add", () => edit(records.length), { disabled: locked || (limit != null && records.length >= limit) })
        ];
        return addLabels[key] ? sheetGroup(title, ...contents) : sheetFold(key, title, records.length > 0, ...contents);
    }

    function sheetEntry(name, open, detail) {
        const entry = action("", open);
        entry.classList.add("sheet-entry");
        entry.setAttribute("aria-haspopup", "dialog");
        entry.append(node("span", name), ...(detail ? [node("small", detail)] : []));
        return entry;
    }

    function storyGearState(hero, label = "") {
        return { label, inventory: S.copy(hero.inventory), codices: S.copy(hero.codices), echoHoldingUsed: Boolean(hero.echoHoldingUsed) };
    }

    function useStoryGear(label, change) {
        heroChange((hero, data) => {
            const history = S.timeline(storyGearState(hero));
            change(hero);
            data.storyGear = S.transition(history, label, state => Object.assign(state, storyGearState(hero, label)));
        });
    }

    function chooseNarrativeLoss(key, index, record) {
        modal("Narrative loss · " + record.name, close => {
            const choose = keep => {
                const label = (keep ? "Echo of Holding · Kept " : "Lost ") + record.name;
                useStoryGear(label, hero => S.narrativeLoss(hero, key, index, keep));
                close();
            };
            return [action("Lose " + record.name, () => choose(false)),
                ...(S.canEchoHolding(saved.hero) ? [action("Use Echo of Holding to keep it", () => choose(true))] : [])];
        });
    }

    function chooseGlamourTrade(index) {
        modal("Trade Everbright Gems", close => {
            const value = number("Barter value of the item you’re receiving", 0);
            return [node("p", "The gems cover that item’s full barter value. Record the item you received in Gear."),
                form([value.element], "Record payment", () => {
                    useStoryGear("Everbright Gems · Paid " + value.get() + " barter", hero => S.redeemFoolsGlamour(hero, index, value.get()));
                    close();
                })];
        });
    }

    function storyGearPanel() {
        const history = saved.storyGear;
        if (!history) return null;
        const change = move => heroChange((hero, data) => {
            const current = storyGearState(hero, history.present.label);
            if (JSON.stringify(current) !== JSON.stringify(history.present)) throw Error("Gear has changed since this book action.");
            const next = move(history);
            for (const key of ["inventory", "codices", "echoHoldingUsed"]) hero[key] = S.copy(next.present[key]);
            data.storyGear = next;
        });
        return section("Last book item action", node("p", history.present.label || "Undone"),
            ...(history.past.length ? [action("Undo book item action", () => change(S.undo))] : []),
            ...(history.future.length ? [action("Redo book item action", () => change(S.redo))] : []));
    }

    function chooseCodexToCopy(itemIndex) {
        modal("Copy a codex", close => saved.hero.codices.map((codex, codexIndex) =>
            action(codex.name + " · Copy with 1 use", () => {
                heroChange(hero => S.transcribeCodex(hero, itemIndex, codexIndex));
                close();
            })));
    }

    function itemSummary(key, item) {
        if (key === "journal") return "Book " + item.book + " · Entry " + item.entry;
        return [item.health ? "+" + item.health + " health" : "", item.uses ? item.uses + " uses" : "",
            item.elements, item.barter ? item.barter + " barter" : ""].filter(Boolean).join(" · ");
    }

    function catalogPicker(key, caption, onPick, display) {
        const target = group("stack");
        const records = ["inventory", "stash"].includes(key)
            ? [...(catalog.inventory ?? []), ...(catalog.armour ?? []), ...(catalog.talismans ?? [])]
            : catalog[key] ?? [];
        picker(() => records, caption, onPick, target, display, { location: key === "journal" });
        return target;
    }

    function picker(records, caption, onPick, target, display, options) {
        const query = field(caption);
        const results = group("picker-menu");
        const widget = group("picker", query.element, results);
        results.id = "picker-" + ++controlId;
        results.setAttribute("role", "listbox");
        query.input.autocomplete = "off";
        query.input.setAttribute("role", "combobox");
        query.input.setAttribute("aria-autocomplete", "list");
        query.input.setAttribute("aria-controls", results.id);
        let hits = [];
        let active = -1;
        const expand = expanded => {
            results.hidden = !expanded;
            query.input.setAttribute("aria-expanded", String(expanded));
            if (!expanded) query.input.removeAttribute("aria-activedescendant");
        };
        expand(false);
        const pick = record => {
            query.input.value = record.name;
            expand(false);
            onPick(record);
        };
        const draw = () => {
            active = -1;
            query.input.removeAttribute("aria-activedescendant");
            hits = S.search(S.uniqueOptions(records(), options), query.get());
            results.replaceChildren(...hits.map((record, index) => {
                const button = action(record.name, () => pick(record));
                button.className = "list";
                button.id = results.id + "-" + index;
                button.tabIndex = -1;
                button.setAttribute("role", "option");
                const description = display(record);
                if (description) button.append(node("small", description));
                return button;
            }), ...(!hits.length ? [node("small", "No matches.")] : []));
        };
        const open = () => { draw(); expand(true); };
        query.input.addEventListener("input", open);
        query.input.addEventListener("focus", open);
        query.input.addEventListener("click", () => { if (results.hidden) open(); });
        widget.addEventListener("focusout", event => {
            if (!widget.contains(event.relatedTarget)) expand(false);
        });
        query.input.addEventListener("keydown", event => {
            if (event.key === "Escape" && !results.hidden) {
                event.preventDefault();
                expand(false);
            } else if (event.key === "Enter" && !results.hidden) {
                event.preventDefault();
                if (hits.length) pick(hits[Math.max(0, active)]);
            } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
                event.preventDefault();
                if (results.hidden) open();
                if (!hits.length) return;
                if (active >= 0) results.children[active].setAttribute("aria-selected", "false");
                active = (active < 0 && event.key === "ArrowUp") ? hits.length - 1 :
                    (active + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
                const match = results.children[active];
                match.setAttribute("aria-selected", "true");
                query.input.setAttribute("aria-activedescendant", match.id);
                match.scrollIntoView({ block: "nearest" });
            }
        });
        target.append(widget);
        return draw;
    }

    function gearScreen() {
        const hero = saved.hero;
        const weaponLabel = record => record.kind + " · " + record.hands + "H" +
            (record.armour ? " · +" + record.armour + " armour" : "");
        const equipped = hero.weapons.map((record, index) => {
            const discard = action("Discard", () => modal("Discard " + record.name + "?", close => [
                node("p", "This removes the weapon from your gear."),
                action("Discard weapon", () => {
                    heroChange(hero => hero.weapons.splice(index, 1));
                    close();
                }, { primary: true })
            ], { dismissLabel: "Cancel", focusDismiss: true }));
            discard.setAttribute("aria-label", "Discard " + record.name);
            discard.setAttribute("aria-haspopup", "dialog");
            return group("weapon-slot", gearCard(record, record.kind, () => modifyWeapon(record, index),
                { hands: record.hands, traits: record.actions, stats: gearStats(weaponWithPrint(record)) }), discard);
        });
        const add = action("Add weapon", () => modal("Add weapon", close => {
            const container = group("stack");
            const results = group("stack");
            picker(() => catalog.weapons, "Search weapon names", item => {
                const preview = gearCard(item, item.kind, () => modal(item.name, () =>
                    item.actions.map(entry => abilityLink(entry.name, item, entry.dice))),
                { hands: item.hands, traits: item.actions, stats: gearStats(item) });
                container.replaceChildren(preview,
                    action("Add to gear", () => {
                        close();
                        heroChange(hero => hero.weapons.push(item));
                    }, { primary: true, disabled: hero.weapons.some(record => record.id === item.id) }));
            }, results, weaponLabel, { definitions: catalog.abilities });
            return [container, results];
        }), { primary: true, disabled: hero.weapons.length >= 6 });
        const inventoryFields = [["name", "Name"], ["uses", "Uses", true], ["barter", "Barter", true],
            ["armour", "Armour rating", true], ["health", "Health bonus", true], ["notes", "Notes"]];
        root.append(sheetGroup("Weapons (" + hero.weapons.length + "/6)",
            ...(equipped.length ? [group("gear-grid", ...equipped)] : []), add), armourPanel(hero),
            listEditor("Talismans", "talismans", [["name", "Name"], ["health", "Health bonus", true],
                ["barter", "Barter value", true], ["notes", "Notes"]], 2, "Find talisman"),
            listEditor("Inventory", "inventory", inventoryFields, 12, "Find inventory item"),
            listEditor("Stash", "stash", inventoryFields, undefined, "Find item to store"),
            listEditor("Codices", "codices", [["name", "Name"], ["uses", "Uses", true], ["elements", "Elements"], ["notes", "Effect"]], 6, "Find codex"),
            listEditor("Invocations", "invocations", [["name", "Name"], ["elements", "Wind, Fire, Water, Earth, Dark"]], undefined, "Find invocation"),
            section("Augments", action("Apply augment", () => chooseAugment())),
            ...[storyGearPanel()].filter(Boolean));
    }

    function chooseAugment(preservedIndex) {
        const hero = saved.hero;
        const carried = preservedIndex != null;
        modal(carried ? "Bind preserved augment" : "Apply augment", close => {
            const targets = [...hero.weapons.map((item, index) => ({ item, index, slot: "weapon" })),
                ...hero.talismans.map((item, index) => ({ item, index, slot: "talisman" })),
                ...(hero.armourItem ? [{ item: hero.armourItem, slot: "armour" }] : [])];
            const results = group("stack");
            const renderOptions = augment => {
                const eligible = targets.flatMap(({ item, index, slot }) => {
                    try { S.applyAugment(item, slot, augment); }
                    catch (error) { return []; }
                    return [action("Apply to " + item.name, () => {
                        heroChange(hero => S.bindAugment(hero, slot, index, augment, catalog.talismans, preservedIndex));
                        close();
                    })];
                });
                const vessel = carried || (saved.fight?.present && saved.fight.present.phase !== "finished") ? -1 :
                    hero.inventory.findIndex(item => item.uses > 0 && S.gearTraits(item).some(trait => trait.name === "PRESERVATION"));
                results.replaceChildren(node("p", augment.details.join(" ")),
                    ...(eligible.length ? eligible : [node("p", "No owned equipment meets these requirements.")]),
                    ...(vessel < 0 ? [] : [action("Preserve in Amber Vessel", () => {
                        heroChange(hero => S.preserveAugment(hero, vessel, augment));
                        close();
                    })]));
            };
            if (carried) {
                renderOptions(hero.inventory[preservedIndex]);
                return [results];
            }
            return [catalogPicker("augments", "Find augment", renderOptions, item => item.details.join(" ")), results];
        });
    }

    function weaponWithPrint(record) {
        if (!record) return null;
        const original = catalog.weapons.find(weapon => weapon.book === record.book && weapon.page === record.page &&
            weapon.name === record.name) ?? catalog.weapons.find(weapon => weapon.id === record.id && weapon.page === record.page);
        if (!original) return record;
        return { ...record, barter: record.barter ?? original.barter,
            actions: record.actions.map(action => ({
                ...action, elements: action.elements ?? original.actions.find(item => item.name === action.name)?.elements ?? []
            })) };
    }

    function modifyWeapon(record, index) {
        modal(record.name, close => {
            record = weaponWithPrint(record);
            const name = field("Name", record.name);
            const type = field("Weapon type", record.kind.replace(/\s*\(RANGED\)$/i, ""));
            const hands = select("Handedness", [[1, "One-handed"], [2, "Two-handed"]], String(record.hands));
            const ranged = check("Ranged weapon", record.kind.includes("(RANGED)"));
            const ammo = number("Ammo per fight", record.ammo ?? 0);
            const armour = number("Armour bonus", record.armour ?? 0);
            const barter = number("Barter value", record.barter ?? 0);
            const notes = textArea("Notes", record.notes);
            const traits = traitEditor(record, true);
            return [form([name.element, group("grid", type.element, hands.element), ranged.element,
                group("grid", ammo.element, armour.element, barter.element), notes.element, traits.element],
            "Save weapon", () => {
                if (!name.get() || !type.get()) throw Error("Enter a name and weapon type.");
                const kind = type.get().replace(/\s*\(RANGED\)$/i, "").toUpperCase();
                if (!kind) throw Error("Enter a weapon type.");
                const updated = { ...record, name: name.get(), kind: kind + (ranged.get() ? " (RANGED)" : ""),
                    hands: Number(hands.get()), ammo: ranged.get() || ammo.get() ? ammo.get() : null,
                    armour: armour.get(), barter: barter.get(), notes: notes.get(), actions: traits.get() };
                close();
                heroChange(hero => { hero.weapons[index] = updated; });
            })];
        });
    }

    function journalScreen() {
        const hero = saved.hero;
        const book = number("Book", hero.book, 1, 4);
        const entry = number("Entry", hero.entry, 1);
        const attachment = number("Attachment", hero.attachment);
        const attrition = number("Attrition", hero.attrition ?? 0);
        root.append(section("Reading position", form([
            group("grid", book.element, entry.element, attachment.element, attrition.element)
        ], "Save position", () => heroChange(h => Object.assign(h, {
            book: book.get(), entry: entry.get(), attachment: attachment.get(), attrition: attrition.get()
        })))),
        listEditor("Places of Interest", "journal", [["name", "Place"], ["book", "Book", true], ["entry", "Section number", true]],
            undefined, "Find place"));
        root.append(journalChecklist("keywords", "Keywords"), journalChecklist("special", "Special items"),
            journalChecklist("achievements", "Achievements"), passiveList(hero));
    }

    function journalChecklist(key, title) {
        const marked = new Set(saved.hero[key].map(S.normalize));
        const names = new Map();
        for (const name of [...(catalog.checklists[key] ?? []), ...saved.hero[key]]) {
            const id = S.normalize(name);
            if (!names.has(id)) names.set(id, name);
        }
        const entries = Array.from(names).sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => {
            const box = check(name, marked.has(id));
            box.input.addEventListener("change", () => {
                try {
                    heroChange(hero => {
                        if (box.get()) hero[key].push(name);
                        else hero[key] = hero[key].filter(value => S.normalize(value) !== id);
                    }, false);
                } catch (error) {
                    box.input.checked = !box.get();
                    report(error);
                }
            });
            return { id, element: box.element };
        });
        const search = field("Find " + title.toLowerCase());
        search.input.type = "search";
        search.input.addEventListener("input", () => {
            const query = S.normalize(search.get());
            for (const entry of entries) entry.element.hidden = !entry.id.includes(query);
        });
        const add = action("Add custom", () => modal("Add custom to " + title.toLowerCase(), close => {
            const fieldName = field("Name");
            return [form([fieldName.element], "Add", () => {
                const name = fieldName.get();
                const id = S.normalize(name);
                if (!id) throw Error("Enter a name.");
                if (names.has(id)) throw Error("Find this entry in the checklist.");
                heroChange(hero => hero[key].push(name));
                close();
            })];
        }));
        return sheetFold(key, title, marked.size > 0, search.element,
            group("sheet-checklist", ...entries.map(entry => entry.element)), add);
    }

    function passiveList(hero) {
        const mindDrench = value => S.normalize(value) === "mind drench";
        return sheetFold("passives", "Passive abilities (" + hero.passives.length + ")", hero.passives.length > 0,
            ...(hero.passives.length ? [group("sheet-checklist", ...hero.passives.map(value =>
                sheetEntry(value, () => modal(value, close => [
                    abilityLink(value),
                    ...(mindDrench(value) ? [node("small", "Apply Bitter Legacy to a weapon in Gear to use Mind Drench.")] : []),
                    action("Remove", () => { close(); heroChange(h => S.removePassive(h, value)); })
                ]))))] : []),
            action("Add passive abilities", () => modal("Passive abilities", close => {
                const container = group("stack");
                const add = value => {
                    if (!value || hero.passives.includes(value)) return;
                    const choices = S.passiveTalentChoices(saved.hero, value);
                    if (choices.length) {
                        close();
                        return modal("Choose a talent granted by " + value, dismiss => choices.map(talent =>
                            action(talent, () => {
                                heroChange(h => S.recordPassive(h, value, talent));
                                dismiss();
                            })));
                    }
                    heroChange(h => S.recordPassive(h, value));
                    close();
                };
                picker(() => (catalog.checklists.passives ?? []).filter(value =>
                    !S.hasPassive(saved.hero, value) && !mindDrench(value)).map(name => ({ name })),
                    "Search", item => add(item.name), container, () => "")();
                const custom = field("Custom name");
                return [container, form([custom.element], "Add custom", () => add(custom.get()))];
            })));
    }

    function abilityLink(name, source, dice) {
        return action(dice ? name + " · " + dice : name, () => showAbility(name, source));
    }

    function showAbility(name, source, use, disabled = false, needed = [], useLabel = "Use ability", costs) {
        const trait = (source?.actions ?? S.gearTraits(source)).find(item => item.name === name);
        const rule = S.findAbility(catalog.abilities ?? [], name, source ?? {});
        const inline = source?.details?.includes(name) && name.startsWith("(") && name.endsWith(")");
        const printedCost = rule?.cost.match(/^(\d+) (stamina|spirit)/);
        const amount = trait?.cost ?? printedCost?.[1];
        const resource = trait?.resource ?? printedCost?.[2] ?? "stamina";
        const payment = costs ? Object.entries(costs).filter(([, value]) => value > 0)
            .map(([key, value]) => value + " " + (key === "freeEvades" ? (value === 1 ? "free evade" : "free evades") : key)).join(" + ") :
            amount == null ? "" : amount + " " + resource;
        modal(name, close => [
            ...(payment ? [node("small", payment)] : []),
            ...(needed.length ? [node("small", "Requires " + needed.join(", "))] : []),
            ...(trait?.ruleText ? [node("p", trait.ruleText)] : rule ? [
                node("p", rule.text),
                node("small", "Book " + rule.book + " · PDF page " + rule.page)
            ] : inline ? [node("p", name.slice(1, -1)), node("small", "Book " + source.book + " · PDF page " + source.page)] :
                [node("p", "No rule text is indexed for this ability.")]),
            ...(use ? [action(useLabel, () => { close(); use(); }, { primary: true, disabled })] : [])
        ]);
    }

    function abilityPicker(onPick) {
        const target = group("stack");
        picker(() => catalog.abilities ?? [], "Find ability", onPick, target, rule =>
            ["-", "–", "—"].includes(rule.cost) ? "" : rule.cost);
        return target;
    }

    const pipPositions = [[], [4], [2, 6], [2, 4, 6], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

    function diceFace(value, modified = false) {
        const positions = pipPositions[value];
        const icon = node("span", positions?.length ? null : String(value), "dice-face" + (modified ? " dice-modified" : ""));
        icon.setAttribute("role", "img");
        icon.setAttribute("aria-label", "Die " + value + (modified ? ", modified" : ""));
        icon.title = icon.getAttribute("aria-label");
        if (positions?.length) {
            icon.classList.add("dice-pips");
            for (let i = 0; i < 9; i++) icon.append(node("span", null, positions.includes(i) ? "die-pip" : ""));
        }
        return icon;
    }

    function diceFaces(dice, modified = [], separator = " ") {
        const faces = node("span");
        dice.forEach((value, index) => {
            if (index) faces.append(separator);
            faces.append(diceFace(value, modified.includes(index)));
        });
        return faces;
    }

    function rollLine(...parts) {
        const line = node("p", null, "roll-line");
        line.append(...parts);
        return line;
    }

    function formatRoll(result, modified = result.modified) {
        if (!result.dice.length) return String(result.total);
        const faces = diceFaces(result.dice, modified, " + ");
        if (result.modifier) faces.append(" " + (result.modifier > 0 ? "+" : "−") + " " + Math.abs(result.modifier));
        faces.append(" = ", node("strong", result.total));
        return faces;
    }

    function dieCheck(label, index, result) {
        const field = check(label + " " + (index + 1));
        field.element.append(diceFace(result.dice[index], result.modified?.includes(index)));
        return field;
    }

    function dieAction(label, face, callback, options, modified = false, replacement) {
        const button = action(label, callback, options);
        button.append(" ", diceFace(face, modified));
        if (replacement != null) button.append(" → ", diceFace(replacement));
        return button;
    }

    function formatDamagePools(fight) {
        const pools = S.damagePools(fight);
        const best = Math.max(...pools.map(pool => pool.total));
        const winner = pools.findIndex(pool => pool.total === best);
        return pools.map((pool, index) => {
            const prefix = pools.length > 1 ? "Set " + (index + 1) + " · " : "Roll ";
            const adjusted = pool.raw.some((die, position) => die !== pool.dice[position]);
            return rollLine(prefix,
                ...(adjusted ? [diceFaces(pool.raw, [], " + "), " → "] : []),
                ...(fight.strike.chooseDice ? [diceFaces(pool.dice, pool.modified), ...(pool.ready ? [" · Chosen "] : [])] : []),
                ...(pool.ready ? [formatRoll({ ...pool, dice: pool.appliedDice }, pool.appliedModified)] : []),
                ...(pools.length > 1 && index === winner ? [" · Used"] : []));
        });
    }

    function diceScreen() {
        const output = rollLine(lastFreeRoll ? formatRoll(lastFreeRoll) : "Choose a roll.");
        output.setAttribute("aria-live", "polite");
        const rollDice = expression => {
            lastFreeRoll = S.roll(expression);
            output.replaceChildren(formatRoll(lastFreeRoll));
        };
        const expression = field("Dice expression", "2d6");
        const attr = select("Attribute", [["might", "Might"], ["agility", "Agility"], ["will", "Will"]], "might");
        const target = number("Target", 8, 1);
        const modifier = number("Extra modifier", 0, -99, 99);
        const history = saved.challenge;
        const challenge = history?.present;
        const changeChallenge = change => heroChange((hero, data) => {
            if (JSON.stringify(hero.inventory) !== JSON.stringify(challenge.inventory) ||
                Boolean(hero.echoKnowingUsed) !== challenge.echoKnowingUsed) throw Error("The hero’s supplies changed. Roll a new challenge.");
            const next = change(history, hero);
            hero.inventory = S.copy(next.present.inventory);
            hero.echoKnowingUsed = next.present.echoKnowingUsed;
            data.challenge = next;
        });
        const challengeResult = challenge && group("stack",
            rollLine(...(challenge.automatic ? [challenge.automatic + " · Automatic success"] :
                [formatRoll(challenge.result), challenge.result.total >= challenge.target ? " · Success" : " · Failure"]),
                " · Target " + challenge.target),
            group("row", ...S.challengeOptions(saved.hero, challenge).map(option => action(option.label, () => {
                const apply = indices => changeChallenge((current, hero) =>
                    S.transition(current, option.label, state => S.helpChallenge(state, hero, option.id, indices)));
                if (!option.reroll) return apply();
                modal(option.label, close => {
                    const fields = challenge.result.dice.map((_, index) => dieCheck("Reroll die", index, challenge.result));
                    return [form(fields.map(field => field.element), "Reroll selected dice", () => {
                        apply(fields.flatMap((field, index) => field.get() ? [index] : []));
                        close();
                    })];
                });
            })),
                ...(history.past.length ? [action("Undo challenge ability", () => changeChallenge(S.undo))] : []),
                ...(history.future.length ? [action("Redo challenge ability", () => changeChallenge(S.redo))] : [])));
        root.append(section("Dice roller", group("row", ...["1d3", "1d6", "2d6"].map(dice =>
            action(dice, () => rollDice(dice)))), form([expression.element], "Roll", () => rollDice(expression.get())), output),
        section("Challenge test", form([group("grid", attr.element, target.element, modifier.element)],
            "Roll challenge", () => update(data => {
                data.challenge = S.timeline(S.startChallenge(data.hero, attr.get(), target.get(), modifier.get()));
            })), ...(challengeResult ? [challengeResult] : [])), tlachtliPanel());
    }

    function tlachtliPanel() {
        const history = saved.tlachtli;
        const match = history?.present;
        const start = () => modal("Start Tlachtli", close => {
            const agility = number("Opponent agility", 3, 1, 6);
            const might = number("Opponent might", 2, 1, 6);
            const target = number("Target score", 10, 1);
            return [form([group("grid", agility.element, might.element, target.element)], "Start match", () => {
                const match = S.startTlachtli(saved.hero, { agility: agility.get(), might: might.get() }, target.get());
                update(data => { data.tlachtli = S.timeline(match); });
                close();
            })];
        });
        if (!match) return section("Tlachtli", action("Start match", start));
        const play = (label, change) => update(data => { data.tlachtli = S.transition(history, label, change); });
        const court = ["Hero’s end zone", "Hero’s ring", "Centre", "Opponent’s ring", "Opponent’s end zone"];
        const label = "Round " + match.round + " · " + court[match.zone + 2] + (Math.abs(match.zone) === 2 ? " · Roll might" : " · Roll agility");
        const result = match.winner == null ? label : (match.winner === 0 ? "Hero wins" : "Opponent wins");
        const dice = match.dice ?? match.lastDice;
        return section("Tlachtli", node("p", "Hero " + match.points[0] + " · Opponent " + match.points[1] + " · Target " + match.target),
            node("p", result), node("small", match.rerolls + " rerolls remaining"),
            ...(dice ? [rollLine("Hero rolled ", diceFaces(dice[0], match.modifiedDice), " · Opponent rolled ", diceFaces(dice[1]))] : []),
            ...(match.dice ? [group("row", ...match.dice[0].map((die, index) => dieAction("Reroll die " + (index + 1), die, () =>
                play("Reroll die", state => S.tlachtliReroll(state, index)), { disabled: !match.rerolls }, match.modifiedDice?.includes(index)))),
                action("Resolve roll", () => play("Resolve roll", S.tlachtliResolve), { primary: true })] : match.winner == null ? [
                action(match.tie ? "Roll off" : "Roll both pools", () => play("Roll dice", S.tlachtliRoll), { primary: true })] : []),
            group("row", action("Undo", () => update(data => { data.tlachtli = S.undo(history); }), { disabled: !history.past.length }),
                action("New match", start)));
    }

    const phases = {
        roundStart: "Start round", brokenRoll: "Roll for broken condition", brokenDamage: "Apply broken damage",
        enemySelect: "Determine enemy attack", enemyDamage: "Roll enemy damage", applyEnemyDamage: "Apply enemy damage",
        afterDefence: "Resolve defence", heroDamage: "Resolve action", applyHeroDamage: "Apply hero damage",
        roundEnd: "Resolve round end", recover: "Round recovery", nextRound: "Next round",
        defenceRoll: "Roll defence", attackRoll: "Roll to hit", reviewRoll: "Accept roll"
    };

    function enemyAttackTable(enemy, current = null) {
        const table = node("table", null, "enemy-attacks");
        const head = node("thead");
        const header = node("tr");
        for (const label of [enemy.random ? "d6" : "Order", "Attack", "Parry", "Evade", "Damage"]) {
            const cell = node("th", label);
            cell.scope = "col";
            header.append(cell);
        }
        head.append(header);
        const body = node("tbody");
        enemy.actions.forEach((attack, index) => {
            const row = node("tr");
            const phases = enemy.phases ?? [0];
            const phase = phases.findLastIndex(start => start <= index);
            const turn = enemy.random ? attack.faces.join(", ") :
                (phases.length > 1 ? "Phase " + (phase + 1) + " · " : "") + (index - phases[phase] + 1);
            const name = node("th");
            name.scope = "row";
            const rules = (enemy.rules ?? []).filter(rule => S.enemyRuleMatches(rule, attack));
            const rule = rules.length ? action(attack.name, () => modal(attack.name, () => rules.map(rule => encounterRule(rule, enemy)))) :
                abilityLink(attack.name, enemy);
            rule.classList.add("attack-name");
            name.append(rule);
            if (index === current) {
                row.setAttribute("aria-current", "true");
                name.append(node("small", "Current"));
            }
            row.append(node("td", turn || "—"), name, ...[attack.parry, attack.evadeChecks?.join(" / ") ?? attack.evade, attack.damage].map(value =>
                node("td", value ?? "—")));
            body.append(row);
        });
        table.append(head, body);
        return fold("Enemy attacks · " + (enemy.random ? "Random (d6)" : "Sequential"),
            group("attack-table-scroll", table), ...(enemy.rules?.length ? [fold("Encounter rules",
                ...enemy.rules.map(rule => encounterRule(rule, enemy)))] : []));
    }

    function encounterRule(rule, enemy) {
        return group("stack", node("strong", rule.name),
            ...(!S.enemyRuleHandled(enemy, rule) ? [node("small", "Resolve this rule manually")] : []), node("p", rule.text));
    }

    function startFight(enemy) {
        const hero = saved.hero;
        modal(enemy.name, close => {
            const descriptions = [[-1, "None"], ...hero.weapons.map((item, i) => [i, item.name])];
            const main = select("Main hand", descriptions, hero.weapons.length ? "0" : "-1");
            const off = select("Off hand", descriptions, "-1");
            const offAction = select("Off-hand ability", [["", "None"]]);
            off.input.addEventListener("change", () => {
                offAction.input.replaceChildren(new Option("None", ""),
                    ...(hero.weapons[+off.get()]?.actions ?? []).map(item => new Option(item.name, item.name)));
                if (offAction.input.options.length > 1) offAction.input.selectedIndex = 1;
            });
            const confirm = check("I’ve reviewed the encounter’s special rules");
            const loadout = () => [weaponWithPrint(hero.weapons[+main.get()]), weaponWithPrint(hero.weapons[+off.get()])];
            const bonusHealth = S.talismanHealthBonus(hero.talismans, catalog.talismans) + (hero.armourItem?.health ?? 0);
            const enemyHealth = enemy.needsHealth ? number("Enemy current health", "", 1) : null;
            const warSuit = enemy.book === 4 && enemy.entry === 419 ? check("Spanish war-suit activated (section 228)") : null;
            const stingroot = enemy.book === 3 && enemy.entry === 498 ? check("Used the Stingroot Poultice") : null;
            const spiritTalk = enemy.book === 3 && S.hasPassive(hero, "Spirit Talk") ?
                check("Spirit Talk · Fighting in Serpent’s Causeway or Fallen Palace") : null;
            const armourPreview = node("p");
            const showArmour = () => {
                const bonus = S.loadoutArmour(loadout());
                armourPreview.textContent = "Hero armour " + (hero.armour + bonus) +
                    (bonus ? " (" + hero.armour + " body + " + bonus + " weapon or shield)" : "");
            };
            showArmour();
            main.input.addEventListener("change", showArmour);
            off.input.addEventListener("change", showArmour);
            return [
                node("p", (enemyHealth ? "" : "Enemy HP " + (enemy.healthPools?.length > 1 ? enemy.healthPools.join(" / ") : enemy.health) + " · ") +
                    "Armour " + (enemy.dynamicArmour ? "1d6" : enemy.armour) + " · Defence " + enemy.defence),
                node("p", "Starting hero HP " + (hero.health + bonusHealth) +
                    (bonusHealth ? " (" + hero.health + " current + " + bonusHealth + " equipment)" : "")),
                armourPreview,
                ...(enemy.page ? [node("small", "Book " + enemy.book + " · Entry " + (enemy.entry ?? "?") + " · PDF page " + enemy.page)] : []),
                enemyAttackTable(enemy),
                ...(enemy.review ? [node("p", "This entry has special rules. Check the book and apply any custom effects during the fight."), confirm.element] : []),
                form([...[enemyHealth, warSuit, stingroot, spiritTalk].filter(Boolean).map(input => input.element),
                    main.element, off.element, offAction.element], "Start combat", () => {
                    if (enemy.review && !confirm.get()) throw Error("Review the encounter’s special rules first.");
                    const opponent = enemyHealth ? { ...enemy, health: enemyHealth.get() } : enemy;
                    const start = S.start({ ...hero, weapons: hero.weapons.map(weaponWithPrint) }, opponent, loadout(), [], offAction.get(), catalog.talismans,
                        { warSuit: warSuit?.get(), stingroot: stingroot?.get(), spiritTalk: spiritTalk?.get() });
                    close();
                    attackTableOpen = false;
                    update(data => { data.fight = S.transition(S.timeline(null), "Start combat", state => Object.assign(state, start)); });
                })
            ];
        });
    }

    function chooseInvocation(fight) {
        const learned = saved.hero.invocations;
        modal("Use invocation", close => {
            if (!learned.length) return [node("p", "Add a learned invocation under Gear → Invocations first."),
                action("Open Gear", () => { close(); tab = "Gear"; render(); root.scrollTop = 0; })];
            const choices = group("stack");
            const picked = group("stack");
            picker(() => learned, "Find a learned invocation", invocation => {
                const supplies = S.invocationSupplyOptions(fight);
                const item = supplies.length ? select("Invocation item", [["", "None"], ...supplies.map(supply =>
                    [String(supply.index), supply.name + " · " + supply.elements.join(", ")])], "") : null;
                picked.replaceChildren(node("p", invocation.name + " · " + (invocation.elements || "No elements set")),
                    ...(item ? [item.element] : []), action("Use " + invocation.name, () => {
                        const selection = item?.get();
                        step("Invoked " + invocation.name, state =>
                            S.invoke(state, invocation, Math.random, selection ? Number(selection) : undefined));
                        close();
                    }, { primary: true }));
            }, choices, invocation => invocation.elements);
            return [choices, picked];
        });
    }

    function customEnemy() {
        modal("Custom enemy", close => {
            const name = field("Name");
            const health = number("Health", 20, 1);
            const armour = number("Armour", 0);
            const defence = number("Defence", 8);
            const attacks = [];
            const list = group("stack");
            function addAttack() {
                const attack = {
                    name: field("Attack name", "Attack " + (attacks.length + 1)),
                    parry: field("Parry target (blank for unblockable)", "7", { type: "number", min: 0 }),
                    evade: number("Evade target", 5),
                    damage: field("Damage or dice", "4")
                };
                attack.parry.input.required = false;
                attacks.push(attack);
                list.append(section("Attack " + attacks.length, ...Object.values(attack).map(f => f.element)));
            }
            addAttack();
            return [form([name.element, group("grid", health.element, armour.element, defence.element), list,
                action("Add attack", addAttack)], "Choose loadout", () => {
                if (!name.get()) throw Error("Enter an enemy name.");
                const actions = attacks.map(attack => {
                    S.roll(attack.damage.get(), () => 0);
                    return {
                        name: attack.name.get() || "Attack", parry: attack.parry.input.value ? attack.parry.get() : null,
                        evade: attack.evade.get(), damage: attack.damage.get(), faces: []
                    };
                });
                close();
                startFight({ name: name.get(), health: health.get(), armour: armour.get(), defence: defence.get(), actions, random: false });
            })];
        });
    }

    function encounterPicker() {
        const hero = saved.hero;
        const similar = catalog.encounters.filter(item => item.book === hero.book && item.entry === hero.entry);
        const search = action("Find encounter", () => modal("Find encounter", () => {
            const entry = field("Entry (optional)", "", { type: "number", min: 1 });
            entry.input.required = false;
            const container = group("stack");
            const draw = picker(() => entry.input.value ? catalog.encounters.filter(item => item.entry === entry.get()) : catalog.encounters,
                "Enemy name", item => {
                    container.closest("dialog").close();
                    startFight(item);
                }, container, item => "Book " + item.book + " · Entry " + (item.entry ?? "?") + " · Page " + item.page,
                { location: true });
            entry.input.addEventListener("input", draw);
            return [container, entry.element];
        }), { primary: true });
        return section("Start a fight", ...similar.map(item => action(item.name, () => startFight(item))), search,
            action("Enter a custom enemy", customEnemy));
    }

    function editFight(fight) {
        modal("Edit fight state", close => {
            const changes = [];
            const maxHealth = S.combatHealthMax(saved.fight, saved.hero.maxHealth);
            function numeric(target, key, label, min = 0, max, fallback) {
                const f = number(label, target[key] ?? fallback, min, max);
                changes.push([target, key, f]);
                return f.element;
            }
            const general = group("grid", numeric(fight, "round", "Round", 1),
                numeric(fight, "freeEvades", "Free evades"), numeric(fight, "ammo", "Ammo"),
                numeric(fight, "nextModifier", "Next roll modifier", -99, 99),
                numeric(fight, "cursor", "Enemy order position"),
                ...((fight.enemy.phases?.length ?? 0) > 1 ? [numeric(fight, "enemyPhase", "Enemy phase (starts at 0)", 0,
                    fight.enemy.phases.length - 1, 0)] : []));
            const side = (key, label) => {
                const target = fight[key];
                const healthTarget = S.targetOf(fight, key);
                const keys = key === "hero" ? ["health", "stamina", "spirit", "armour", "might", "agility", "will"]
                    : ["health", "armour", "defence"];
                return fold(label,
                    group("grid", ...keys.map(stat => numeric(stat === "health" ? healthTarget : target, stat,
                        key === "hero" && stat === "armour" ? "Armour before shield" : stat)),
                        numeric(healthTarget, "maxHealth", "Maximum HP", 1, undefined, maxHealth[key])),
                    group("grid", ...S.statuses.map(key => numeric(healthTarget.counters, key, key + " counters"))),
                    group("grid", ...["curse", "drenched", "frost", "venom"].map(key => {
                        const checked = check(key + " active", healthTarget.conditions[key]);
                        changes.push([healthTarget.conditions, key, checked]);
                        return checked.element;
                    })));
            };
            const elements = field("Active elements", fight.elements.join(", "));
            const attack = select("Enemy action", [["", "Keep current"], ...fight.enemy.actions.map((action, i) => [i, action.name])]);
            const damage = field("Override the selected enemy action’s damage");
            const usage = fold("Ability uses", ...fight.abilities.map(ability => {
                const used = fight.usages[ability.id] ?? { count: 0, round: 0 };
                const count = number(ability.name + " uses", used.count);
                const round = number("Last used on round", used.round);
                changes.push([fight.usages, ability.id, { get: () => ({ count: count.get(), round: round.get() }) }]);
                return group("grid", count.element, round.element);
            }));
            const hero = side("hero", "Hero");
            const enemy = side("enemy", S.targetOf(fight, "enemy").name);
            return [form([general, elements.element, attack.element, damage.element, hero, enemy, usage], "Apply edits", () => {
                if (damage.get()) {
                    if (attack.get() === "" && fight.attackIndex == null) throw Error("Select an enemy action.");
                    S.roll(damage.get(), () => 0);
                }
                step("Manual state edit", state => {
                    const remap = new Map([
                        [fight, state], [fight.hero, state.hero], [fight.enemy, state.enemy],
                        [fight.hero.counters, state.hero.counters], [fight.enemy.counters, state.enemy.counters],
                        [fight.hero.conditions, state.hero.conditions], [fight.enemy.conditions, state.enemy.conditions],
                        [fight.usages, state.usages]
                    ]);
                    if (fight.enemy.targets) {
                        const original = S.targetOf(fight, "enemy");
                        const current = S.targetOf(state, "enemy");
                        remap.set(original, current);
                        remap.set(original.counters, current.counters);
                        remap.set(original.conditions, current.conditions);
                    }
                    for (const [target, key, f] of changes) remap.get(target)[key] = f.get();
                    S.syncEnemyHealth(state);
                    state.elements = elements.get().split(/[, /]+/).filter(Boolean);
                    if (attack.get() !== "") {
                        state.attackIndex = +attack.get();
                        state.phase = "defend";
                        state.hit = false;
                        state.response = null;
                    }
                    if (damage.get()) state.enemy.actions[state.attackIndex].damage = damage.get();
                });
                close();
            })];
        });
    }

    function addAbility() {
        modal("Add combat ability", close => {
            const name = field("Name");
            const triggers = [["manual", "Use manually"], ["roundStart", "Start of round"], ["roundEnd", "End of round"],
                ["parry", "Successful parry"], ["evade", "Successful evade"], ["afterDamage", "After taking damage"]];
            const trigger = select("Trigger", triggers, "manual");
            const limit = select("Use limit", [["always", "Unlimited"], ["round", "Once per round"],
                ["fight", "Once per fight"], ["charges", "Limited charges"]], "fight");
            const charges = number("Charges", 1, 1);
            const stat = select("Adjust", [["hero.health", "Hero health"], ["hero.stamina", "Hero stamina"],
                ["hero.spirit", "Hero spirit"], ["hero.armour", "Hero armour"], ["enemy.health", "Enemy health"],
                ["enemy.armour", "Enemy armour"], ["enemy.defence", "Enemy defence"]], "hero.health");
            const change = number("Change (negative to subtract)", 1, -999, 999);
            const known = abilityPicker(rule => { name.input.value = rule.name; });
            return [known, form([name, trigger, limit, charges, stat, change].map(f => f.element), "Add ability", () => {
                if (!name.get()) throw Error("Enter an ability name.");
                const [target, key] = stat.get().split(".");
                step("Add " + name.get(), state => state.abilities.push({
                    id: "manual-" + state.abilities.length, name: name.get(), trigger: trigger.get(),
                    limit: limit.get(), charges: charges.get(), target, stat: key, change: change.get()
                }));
                close();
            })];
        });
    }

    function addCounter() {
        modal("Apply status counters", close => {
            const target = select("Target", [["enemy", "Enemy"], ["hero", "Hero"]], "enemy");
            const status = select("Status", S.statuses.map(key => [key, key]), "bleed");
            const amount = number("Counters", 1, 1, 100);
            return [form([target.element, status.element, amount.element], "Apply counters", () => {
                step("Apply " + status.get() + " counters", state => S.addCounters(state, target.get(), status.get(), amount.get()));
                close();
            })];
        });
    }

    function applyDamage() {
        modal("Apply damage", close => {
            const target = select("Target", [["enemy", "Enemy"], ["hero", "Hero"]], "enemy");
            const amount = number("Damage", 1, 0, 999);
            const bypass = check("Ignores armour");
            return [form([target.element, amount.element, bypass.element], "Apply", () => {
                step("Apply " + amount.get() + " damage to " + target.get(),
                    state => S.damage(state, target.get(), amount.get(), bypass.get()));
                close();
            })];
        });
    }

    function specialEnemyDamage(fight) {
        const attack = S.currentAttack(fight);
        const rules = (fight.enemy.rules ?? []).filter(rule => S.enemyRuleMatches(rule, attack));
        const rule = S.findAbility(catalog.abilities ?? [], attack.name, fight.enemy);
        modal("Resolve " + attack.name, close => {
            const amount = field("Damage from the book (enter 0 for no damage)");
            const bypass = check("Ignores armour");
            return [
                ...(rules.length ? rules.map(rule => encounterRule(rule, fight.enemy)) : [node("p", rule?.text ?? "Check the encounter’s instructions for this attack.")]),
                node("small", "Separate distinct hits with commas. Armour applies to each hit."),
                form([amount.element, bypass.element], "Apply enemy damage", () => {
                    if (!/^\d+(?:\s*,\s*\d+)*$/.test(amount.get())) {
                        throw Error("Enter damage as whole numbers separated by commas, or enter 0.");
                    }
                    step("Resolve special enemy damage", state =>
                        S.resolveSpecialEnemyDamage(state, amount.get().split(",").map(Number), bypass.get()));
                    close();
                })
            ];
        });
    }

    function customStrike(preset, source) {
        modal("Resolve a book ability", close => {
            const name = field("Action name", preset?.name);
            const cost = number("Cost", 1);
            const type = select("Action type", [["might", "Move (Stamina)"], ["will", "Spell (Spirit)"]], "might");
            const extra = field("Extra costs (e.g. 1 spirit, 1 evade)");
            const ranged = Boolean(saved.fight.present.ranged);
            const dice = field("Damage dice", preset?.dice ?? "1d6");
            const bypass = check("Ignores armour", ranged);
            const auto = check("Automatic hit");
            const fill = rule => {
                const costMatch = rule?.cost.match(/^(\d+) (stamina|spirit)/);
                if (costMatch) {
                    cost.input.value = Number(costMatch[1]);
                    type.input.value = costMatch[2] === "spirit" ? "will" : "might";
                } else if (rule && /\d+ (?:evades?|health)/.test(rule.cost)) {
                    cost.input.value = 0;
                }
                extra.input.value = (rule?.cost.slice(costMatch?.[0].length ?? 0).match(/\d+ (?:stamina|spirit|health|evades?)/g) ?? []).join(", ");
                if (/ignor(?:e|es|ing) armour/i.test(rule?.text ?? "")) bypass.input.checked = true;
                auto.input.checked = /(?:automatic(?:ally)? (?:hit|success)|attack is an automatic success)/i.test(rule?.text ?? "");
            };
            if (preset) fill(S.findAbility(catalog.abilities ?? [], preset.name, source));
            if (preset?.cost != null) cost.input.value = preset.cost;
            if (preset?.resource) type.input.value = preset.resource === "spirit" ? "will" : "might";
            if (preset?.bypass != null) bypass.input.checked = preset.bypass;
            const known = abilityPicker(rule => { name.input.value = rule.name; fill(rule); });
            return [...(preset ? [] : [known]),
            form([name.element, type.element, cost.element, extra.element, dice.element, bypass.element, auto.element], "Use ability", () => {
                if (!name.get()) throw Error("Enter an action name.");
                S.roll(dice.get(), () => 0);
                const resource = type.get() === "might" ? "stamina" : "spirit";
                const costs = { [resource]: ranged ? 0 : cost.get() };
                if (extra.get()) for (const entry of extra.get().split(/,\s*/)) {
                    const match = /^(\d+) (stamina|spirit|health|evades?)$/i.exec(entry);
                    if (!match) throw Error("Enter costs such as 1 spirit, 1 evade.");
                    const key = match[2].startsWith("evade") ? "freeEvades" : match[2].toLowerCase();
                    costs[key] = (costs[key] ?? 0) + +match[1];
                }
                step(name.get(), state => S.strike(state, {
                    name: name.get(), dice: dice.get(), bypass: bypass.get(), costs, ranged, automatic: auto.get(),
                    attribute: type.get(), resource, weapon: Boolean(preset),
                    elements: preset?.elements
                }), S.advanceActionRolls);
                close();
            })];
        });
    }

    function conduct(fight) {
        if (fight.phase === "finished") return [node("p", fight.outcome + " · Your starting conditions have been restored.")];
        if (fight.heroRollReview) {
            const review = fight.heroRollReview;
            return [rollLine(review.label + " · ", review.result.automatic ? review.result.automatic + " · Automatic success" :
                formatRoll(review.result, review.result.modified ?? review.replacements.map(choice => choice.die)),
                review.challenge ? " · Target " + review.challenge.target : ""),
                action("Accept roll", () => step("Accept " + review.label, S.acceptHeroEffectRoll, S.advanceActionRolls), { primary: true }),
                ...(review.challenge?.options ?? []).map(option => action(option.label, () => {
                    const apply = indices => step(option.label, state => S.helpHeroEffectChallenge(state, option.id, indices));
                    if (!option.reroll) return apply();
                    modal(option.label, close => {
                        const fields = review.result.dice.map((_, index) => dieCheck("Reroll die", index, review.result));
                        return [form(fields.map(field => field.element), "Reroll selected dice", () => {
                            apply(fields.flatMap((field, index) => field.get() ? [index] : []));
                            close();
                        })];
                    });
                })),
                ...review.options.filter(option => option.remaining && option.indices.length).map(option =>
                    action(option.name, () => modal(option.name, close => option.indices.map(index =>
                        dieAction("Change die " + (index + 1), review.result.dice[index], () => {
                            step(option.name, state => S.changeHeroEffectDie(state, option.id, index));
                            close();
                        }, undefined, review.result.modified?.includes(index), 6)))))];
        }
        if (fight.pending.length) {
            const effect = fight.pending[0];
            if (S.canEchoStillness(fight)) return [group("row",
                action("Echo of Stillness · Ignore " + effect.status, () => step("Echo of Stillness", S.echoStillness)),
                action("Resolve " + effect.status, () => step("Resolve " + effect.status, S.advance), { primary: true }))];
            if (effect.kind === "lunation") return [group("row",
                action("Heal 2 health", () => step("Lunation · Heal 2 health", state => S.chooseLunation(state, "health"))),
                action("Restore 3 spirit", () => step("Lunation · Restore 3 spirit", state => S.chooseLunation(state, "spirit"))))];
            if (effect.kind === "resourceChoice") return [group("row",
                ...Object.entries(effect.rewards).map(([resource, amount]) =>
                    action("Restore " + amount + " " + resource, () => step(effect.name + " · " + resource,
                        state => S.chooseResource(state, resource)))),
                ...(effect.optional ? [action("Skip", () => step(effect.name + " · Skip", state => S.chooseResource(state, "skip")))] : []))];
            if (["damageReview", "shadowCounter"].includes(effect.kind)) return [node("p", effect.name),
                ...S.damageReviewOptions(fight).map(option => action(option.label, () =>
                    step(option.label, state => S.damageDecision(state, option.id))))];
            if (effect.kind === "additionalCounters") return [
                node("p", effect.name),
                group("row", ...S.additionalCounterOptions(fight).map(type => action("Remove " + type, () =>
                    step(effect.name + " · " + type, state => S.chooseAdditionalCounter(state, type))))),
                action("Done", () => step(effect.name + " · Done", state => S.chooseAdditionalCounter(state)))];
            if (effect.kind === "counterChoice") return [node("p", effect.name + " · " + effect.remaining + " remaining"),
                group("row", ...S.counterChoiceOptions(fight).map(type => {
                    const label = (effect.change > 0 ? "Apply " : "Remove ") + type;
                    return action(label, () => step(effect.name + " · " + label, state => S.chooseCounter(state, type)));
                }))];
            if (effect.kind === "strikeChoice") return [node("p", effect.name), group("row",
                ...effect.options.map(option => action(option.label, () =>
                    step(effect.name + " · " + option.label, state => S.chooseStrikeEffect(state, option.id)))),
                ...(effect.optional ? [action("Skip", () => step(effect.name + " · Skip", state => S.chooseStrikeEffect(state, "skip")))] : []))];
            if (effect.kind === "carapace") return [group("row",
                action("Lower armour", () => step("Cracking the Carapace", state => S.chooseCarapace(state, true))),
                action("Keep armour", () => step("Keep armour", state => S.chooseCarapace(state, false))))];
            if (effect.kind === "cleanseEnemy") return [node("p", "Breath of Silence · Choose " + effect.remaining + " to remove"),
                group("row", ...S.statuses.filter(status => S.targetOf(fight, "enemy").counters[status]).map(status =>
                    action("Remove " + status, () => step("Remove enemy " + status, state => S.removeEnemyCounter(state, status)))))];
            const label = effect.ability?.name ?? effect.name ?? (effect.kind === "crimsonSwipe" ? "Crimson Swipe" : effect.kind === "sideSwipe" ? "Side Swipe" :
                effect.kind === "spiritRoots" ? "Spirit Roots" :
                effect.kind === "escape" ? "Roll to break free" : effect.kind === "exitWarSuit" ? "Leave the war-suit" :
                effect.kind === "attachmentTest" ? "Unravelling Darkness · Roll Will" :
                    "Resolve " + (effect.rule ?? effect.status));
            const name = effect.ability?.name ?? effect.name ?? (effect.kind === "crimsonSwipe" ? "Crimson Swipe" : effect.kind === "sideSwipe" ? "Side Swipe" :
                effect.kind === "spiritRoots" ? "Spirit Roots" : effect.rule);
            return [action(label, () => name ? showAbility(name, null, () => step(label, S.advance)) :
                step(label, S.advance), { primary: true })];
        }
        if (S.combatEnded(fight)) {
            return [action("Resolve outcome", () => step("Resolve outcome", S.advance), { primary: true })];
        }
        const brokenOptions = S.brokenDiceOptions(fight);
        if (brokenOptions.length) return [
            rollLine(formatRoll(fight.lastRoll), " · " + fight.brokenDamage + " damage"),
            action("Apply broken damage", () => step("Apply broken damage", S.advance), { primary: true }),
            ...brokenOptions.map(option => action(option.name, () => modal(option.name, close =>
                option.indices.map(index => dieAction("Change die " + (index + 1), fight.lastRoll.dice[index], () => {
                    step(option.name, state => S.replaceBrokenDie(state, option.id, index));
                    close();
                }, undefined, fight.lastRoll.modified?.includes(index), 6)))))
        ];
        if (fight.phase === "defend") {
            const counter = S.savageCounter(fight);
            const evade = fight.evadeChecksMade ? "Evade again" : "Evade";
            const defence = ["parry", "evade", "take"].map(mode =>
                action({ parry: "Parry", evade, take: "Take hit" }[mode],
                    () => step({ parry: "Attempt parry", evade: "Attempt evade", take: "Take hit" }[mode],
                        state => S.defend(state, mode), S.advanceActionRolls), { disabled: !S.canDefend(fight, mode) }));
            if (S.canArtfulDodge(fight)) defence.push(action("Artful Dodger", () =>
                step("Artful Dodger", S.artfulDodge, S.advanceActionRolls)));
            if (S.matadorCounter(fight)) defence.push(action("Matador’s Counter", () =>
                step("Matador’s Counter", S.useMatadorCounter, S.advanceActionRolls)));
            if (counter) defence.push(action("Savage Counter", () => showAbility(counter.name, fight.loadout[0], () =>
                step("Savage Counter", S.useSavageCounter, S.advanceActionRolls))));
            return defence;
        }
        if (fight.phase === "reviewRoll") {
            return [rollLine(formatRoll(fight.lastRoll)), group("row",
                action("Accept roll", () => step("Accept roll", S.advance, S.advanceActionRolls)),
                ...(fight.rollReview.kind === "defence" && fight.response === "evade" ?
                    S.availableRollSupplies(fight, "evadeRoll").map(item => action(item.name, () =>
                        step(item.name, state => S.useSupply(state, "inventory", item.index)))) : []),
                ...S.reviewSuccessOptions(fight).map(option => action(option.name, () =>
                    step(option.name, state => S.acceptWithAbility(state, option.id), S.advanceActionRolls))),
                ...S.reviewRerollOptions(fight).map(offer => action(offer.name, () => {
                    if (offer.all) return step(offer.name, state => S.rerollDice(state, state.lastRoll.dice.map((die, index) => index), Math.random, offer.id), S.advanceActionRolls);
                    modal(offer.name, close => {
                        const fields = fight.lastRoll.dice.flatMap((die, index) => !offer.maxFace || die <= offer.maxFace ?
                            [{ index, input: dieCheck("Reroll die", index, fight.lastRoll) }] : []);
                        return [...(offer.remaining ? [node("p", offer.remaining + " dice rerolls remaining")] : []),
                            form(fields.map(({ input }) => input.element), "Reroll selected dice", () => {
                                const indices = fields.flatMap(({ index, input }) => input.get() ? [index] : []);
                                step(offer.name, state => S.rerollDice(state, indices, Math.random, offer.id), S.advanceActionRolls);
                                close();
                            })];
                    });
                })), ...S.reviewDiceOptions(fight).map(option => {
                    const label = option.name;
                    const choose = () => modal(label, close => option.indices.map(index => dieAction(
                        (option.reroll ? "Reroll die " : "Replace die ") + (index + 1), fight.lastRoll.dice[index], () => {
                            step(label, state => S.replaceReviewedDie(state, option.id, index, option.skull));
                            close();
                        }, undefined, fight.lastRoll.modified?.includes(index),
                        option.face ?? (option.reroll ? undefined : 6))));
                    return option.skull == null ? action(label, choose) : dieAction(label, option.face, choose, undefined, option.modified);
                }))];
        }
        if (fight.phase === "enemyDamage") {
            const spec = S.enemyDamageSpec(fight);
            if (spec.type === "manual") {
                return [action("Resolve special damage", () => specialEnemyDamage(fight), { primary: true })];
            }
            if (spec.type === "element") {
                return [node("p", "Devouring Void removes one active element."), group("row", ...fight.elements.map(element =>
                    action("Remove " + element, () => step("Remove " + element, state => S.removeEncounterElement(state, element)))))];
            }
            const label = spec.type === "fixed" ? "Apply enemy damage" :
                spec.type === "rule" ? "Resolve " + S.currentAttack(fight).name : "Roll enemy damage";
            return [action(label, () => step(label, S.advance), { primary: true })];
        }
        if (S.canCinderDash(fight)) return [
            action("Cinder Dash", () => {
                const index = fight.supplies.codices.findIndex(item => item.uses > 0 && S.codexSpell(item)?.cinderDash);
                step("Cinder Dash", state => S.useSupply(state, "codices", index));
            }),
            ...(S.canReposition(fight) ? [action("Reposition", () => step("Reposition", S.reposition))] : []),
            action("Continue", () => step("Resolve defence", S.advance))];
        if (S.canReposition(fight)) return [
            action("Reposition", () => showAbility("Reposition", null, () => step("Reposition", S.reposition))),
            action("Continue", () => step("Resolve defence", S.advance))];
        if (fight.phase === "applyHeroDamage") {
            const options = S.damageDiceOptions(fight);
            const pools = S.damagePools(fight);
            const apply = action("Apply hero damage", () => step("Apply hero damage", S.advance),
                { primary: true, disabled: !pools.some(pool => pool.ready) });
            return [apply, ...S.damageAddons(fight).map(option => action(option.label, () =>
                step(option.label, state => S.useDamageAddon(state, option.id)))),
                ...options.map(option => damageDiceAction(fight, option))];
        }
        if (fight.phase === "attack") {
            const gearActions = S.supportedActions(fight);
            if (fight.warSuit) return [action("War-suit strike", () =>
                step("War-suit strike", state => S.strike(state, gearActions[0]), S.advanceActionRolls), { primary: true }),
                action("Skip attack", () => step("Skip attack", S.endStrike))];
            const actions = fight.ranged ? gearActions : [
                { name: "Basic Attack", cost: 1, resource: "stamina", attribute: "might", dice: "1d3", bypass: true },
                ...["spirit", "stamina"].map(recover => ({
                    name: "Concentration · restore " + recover, cost: 1, resource: "spirit", attribute: "will", recover
                })), ...gearActions
            ];
            const manual = S.equippedActions(fight).filter(item => item.dice &&
                !["SAVAGE COUNTER", "MATADOR’S COUNTER"].includes(item.name.toUpperCase()) && !gearActions.some(known => known.name === item.name));
            const source = item => (fight.ranged ? [fight.ranged] : fight.loadout).find(weapon =>
                weapon?.actions.some(ability => ability.name === item.name));
            const choose = (item, use, useLabel) => action(item.name, () => {
                const needed = S.missingElements(fight, item);
                showAbility(item.name, source(item), use,
                    needed.length > 0 || (!S.canAffordStrike(fight, item)) ||
                    (fight.surprise === "weapon" && !item.weapon && !manual.includes(item)), needed, useLabel,
                    manual.includes(item) ? undefined : S.strikeCosts(fight, item));
            });
            const attackAction = item => {
                const strike = (move = item) => step(item.name, state => S.strike(state, move), S.advanceActionRolls);
                const choices = [item];
                if (item.rule === "CELESTIAL SCARS") choices.push(...fight.elements.map(element => ({ ...item, sacrificeElement: element })));
                if (S.canFerocity(fight, item)) choices.push({ ...item, ferocity: true });
                if (choices.length === 1) return choose(item, () => strike());
                return action(item.name, () => modal(item.name, close => choices.map(move => {
                    const costs = Object.entries(S.strikeCosts(fight, move)).filter(([, amount]) => amount > 0);
                    const payment = costs.map(([resource, amount]) => amount + " " + resource).join(" + ") || "Free";
                    const label = move.sacrificeElement ? "Remove " + move.sacrificeElement : move.ferocity ? "Ferocity" : "Pay normally";
                    return action(label + " · " + payment, () => { strike(move); close(); },
                        { disabled: !S.canAffordStrike(fight, move) });
                })));
            };
            return [group("row", ...actions.map(attackAction),
                ...manual.map(item => choose(item, () => customStrike(item, source(item)), "Set up ability"))),
            fold("Other actions", group("row", action("Resolve a book ability", () => customStrike()),
                action("Skip attack", () => step("Skip attack", S.endStrike))))];
        }
        if (S.canSunkenEcho(fight)) return [
            action("Sunken Echo · Repeat spell", () => step("Sunken Echo", S.useSunkenEcho, S.advanceActionRolls)),
            action(fight.phase === "roundEnd" ? "End round" : "Start round", () =>
                step("Skip Sunken Echo", S.advance), { primary: true })];
        const label = phases[fight.phase] ?? "Continue";
        return [action(label, () => step(label, S.advance), { primary: true })];
    }

    function damageDiceAction(fight, option) {
        const { name, id, pool, indices, max } = option;
        const label = name + (fight.damagePools.length > 1 ? " · Set " + (pool + 1) : "");
        const apply = positions => step(label, state => S.modifyDamageDice(state, id, pool, positions));
        return action(label, () => {
            if (!max) return apply([]);
            modal(label, close => {
                const result = S.damagePools(fight)[pool];
                const fields = indices.map(index => dieCheck("Die", index, result));
                return [form(fields.map(field => field.element), "Confirm dice", () => {
                    apply(indices.filter((_, index) => fields[index].get()));
                    close();
                })];
            });
        });
    }

    const statusNames = { bleed: "Bleed", curse: "Curse", drenched: "Drenched", frost: "Frost", lightning: "Lightning", venom: "Venom" };
    const conditionNames = { curse: "Cursed", drenched: "Sodden", frost: "Frozen", venom: "Poisoned" };

    function statusMarkers(label, fighter, visibleLabel = false) {
        const markers = S.statuses.flatMap(status => {
            const count = fighter.counters?.[status] ?? 0;
            const condition = fighter.conditions?.[status] ? conditionNames[status] : null;
            if (!count && !condition) return [];
            const name = statusNames[status];
            const mark = group("status-marker" + (condition ? " status-active" : ""));
            mark.setAttribute("role", "listitem");
            const description = [count ? name + " x" + count : null, condition].filter(Boolean).join(", ");
            mark.setAttribute("aria-label", description);
            mark.title = description;
            const source = catalog.statusIcons?.[status];
            if (source) {
                const icon = node("img", null, "status-icon");
                icon.src = source;
                icon.alt = "";
                mark.append(icon);
            } else if (!condition) mark.append(node("span", name));
            if (count) mark.append(node("span", "x" + count, "status-count"));
            if (condition) mark.append(node("span", condition));
            return [mark];
        });
        if (!markers.length) return null;
        const list = group("status-markers", ...markers);
        list.setAttribute("role", "list");
        list.setAttribute("aria-label", label + " status");
        return visibleLabel ? group("status-group", node("small", label), list) : list;
    }

    function statusPanel(name, fighter, side, editable) {
        const keys = side === "hero" ? ["health", "stamina", "spirit", "armour"] : ["health", "armour", "defence"];
        const markers = statusMarkers(name, fighter);
        return section(name, group("grid", ...keys.map(key => {
            const stat = group("stat", node("small", key), node("strong", fighter[key]));
            if (editable && (key === "health" || (side === "hero" && key !== "armour"))) {
                stat.append(group("row", ...[-1, 1].map(amount => action(amount < 0 ? "−1" : "+1",
                    () => step("Adjust " + side + " " + key, state => {
                        state[side][key] = Math.max(0, state[side][key] + amount);
                    }), { disabled: amount < 0 && fighter[key] === 0 }))));
            }
            return stat;
        })), ...(markers ? [markers] : []));
    }

    function damageSummary(result) {
        const amount = result.packets.join(" + ");
        const defence = result.bypass ? "ignores armour" : result.armour ?
            result.armour + (result.packets.length > 1 ? " armour per hit" : " armour") : "no armour";
        const side = result.side === "hero" ? "Hero" : "Enemy";
        return side + " HP " + result.before + " → " + result.after + " · " +
            amount + " damage · " + defence + " · " + (result.before - result.after) + " HP lost" +
            (result.note ? " · " + result.note : "");
    }

    function attackContext(attack, source) {
        return group("row", abilityLink(attack.name, source),
            node("small", "Parry " + (attack.parry ?? "—") + " · Evade " + (attack.evade ?? "—") +
                " · Damage " + attack.damage));
    }

    function healthBar(label, current, max, markers) {
        const bar = node("progress");
        bar.max = max;
        bar.value = current;
        bar.setAttribute("aria-label", label + " health");
        bar.setAttribute("aria-valuetext", current + " of " + max + " HP");
        const value = node("span", current + "/" + max, "health-value");
        value.setAttribute("aria-hidden", "true");
        return group("health-meter", node("small", label), group("health-track", bar, value), ...(markers ? [markers] : []));
    }

    function recordedStep({ label, before, after, result }) {
        const step = node("li", null, "flow-step");
        const phase = before?.phase;
        const moved = before && phase !== after.phase;
        const attack = S.currentAttack(after);
        const selectedAttack = phase === "enemySelect" && moved && attack;
        if (selectedAttack) step.append(attackContext(attack, after.enemy));
        const recordedRoll = (moved && (
            (phase === "enemySelect" && before.enemy.random) ||
            ["defenceRoll", "attackRoll", "brokenRoll"].includes(phase) ||
            (phase === "heroDamage" && after.phase === "applyHeroDamage") ||
            (phase === "enemyDamage" && after.phase === "applyEnemyDamage")
        )) || (after.lastRoll?.modified?.length && JSON.stringify(before?.lastRoll) !== JSON.stringify(after.lastRoll));
        if (after.phase === "applyHeroDamage" && (phase === "heroDamage" ||
            JSON.stringify(before?.damagePools) !== JSON.stringify(after.damagePools))) {
            step.append(...formatDamagePools(after));
            if (phase === "heroDamage" && after.bonusDamageDice) {
                step.append(rollLine("Bonus dice · ", diceFaces(after.bonusDamageDice, after.bonusDamageModified)));
            }
        } else if (recordedRoll && after.lastRoll) {
            let summary = "";
            if (phase === "defenceRoll" && attack) {
                summary += " vs " + (after.rollReview?.difficulty ?? attack[before.response]) +
                    (after.phase === "reviewRoll" ? "" : after.hit ? " · Enemy hits" : " · Attack avoided");
            }
            if (phase === "attackRoll") {
                summary += " vs " + (after.rollReview?.difficulty ?? before.enemy.defence) +
                    (after.phase === "reviewRoll" ? "" : after.phase === "heroDamage" ? " · Hero hits" : " · Miss");
            }
            step.append(rollLine("Roll ", formatRoll(after.lastRoll), summary));
        }
        const acceptedReview = before?.heroRollReview;
        if (acceptedReview && label === "Accept " + acceptedReview.label) {
            const { result } = acceptedReview;
            step.append(rollLine(acceptedReview.label + " · ", result.automatic ? result.automatic + " · Automatic success" :
                formatRoll(result, result.modified ?? acceptedReview.replacements.map(choice => choice.die))));
        }
        if (result?.kind === "damage") step.append(node("p", damageSummary(result), "damage-result"));
        else if (before && after.phase !== "finished") {
            for (const [side, name] of [["hero", "Hero"], ["enemy", "Enemy"]]) {
                if (before[side].health !== after[side].health) {
                    step.append(node("p", name + " HP " + before[side].health + " → " + after[side].health));
                }
            }
        }
        if (after.outcome && after.outcome !== before?.outcome) {
            step.classList.add("outcome-step");
            step.append(node("p", after.outcome + " · Starting hero conditions restored."));
        }
        if (phase === "recover" && moved) {
            for (const resource of ["stamina", "spirit"]) {
                if (before.hero[resource] !== after.hero[resource]) {
                    step.append(node("p", resource[0].toUpperCase() + resource.slice(1) + " " +
                        before.hero[resource] + " → " + after.hero[resource]));
                }
            }
        }
        const routine = new Set(["Start combat", "Start round", "Start next round", "Next round", "Retry encounter", "Restart combat",
            "Resolve defence", "Resolve round end", "Round recovery", "Apply recovery",
            "Attempt parry", "Attempt evade", "parry", "evade"]);
        if (!step.childElementCount && routine.has(label)) return null;
        if (!selectedAttack) step.prepend(node("h4", label));
        return step;
    }

    function currentStepTitle(fight) {
        if (fight.heroRollReview) return "Review effect roll";
        if (fight.pending.length) return "Pending effect";
        if (fight.hero.health <= 0 || fight.enemy.health <= 0) return "";
        if (fight.phase === "defend") return "Choose a defence";
        if (fight.phase === "attack") return "Choose an attack";
        return "";
    }

    function combatTimeline(history, fight, weaponChoices) {
        const flow = node("ol", null, "combat-flow");
        const steps = S.combatSteps(history, true);
        flow.append(...steps.map(recordedStep).filter(Boolean));
        if (fight.phase !== "finished") {
            const current = node("li", null, "flow-step current-step");
            const title = currentStepTitle(fight);
            current.setAttribute("aria-current", "step");
            if (title) current.append(node("h4", title));
            const attack = S.currentAttack(fight);
            const attackRecorded = steps.some(({ before, after }) => before?.phase === "enemySelect" &&
                after.phase !== "enemySelect" && after.attackIndex === fight.attackIndex);
            if (fight.phase === "defend" && attack && !attackRecorded) current.append(attackContext(attack, fight.enemy));
            const abilities = S.gearAbilities(fight);
            const flux = S.canElementalFlux(fight) ? action("Elemental Flux", () => modal("Elemental Flux", close => {
                const remove = select("Remove", fight.elements.map(element => [element, element]), fight.elements[0]);
                const choices = ["fire", "wind", "water", "earth", "dark"].filter(element => !fight.elements.includes(element));
                const add = select("Add", choices.map(element => [element, element]), choices[0]);
                return [form([remove.element, add.element], "Replace element", () => {
                    step("Elemental Flux", state => S.elementalFlux(state, remove.get(), add.get()));
                    close();
                })];
            })) : null;
            current.append(group("stack", group("row",
                ...(S.canInvoke(fight) ? [action("Use invocation", () => chooseInvocation(fight))] : []),
                ...conduct(fight)),
                group("row combat-supplies", ...["inventory", "codices"].map(key => {
                    const blocked = S.supplyBlockedReason(fight, key);
                    const button = action(key === "inventory" ? "Use item" : "Use codex", () =>
                        chooseSupply(fight, key), { disabled: Boolean(blocked) });
                    if (blocked) button.title = blocked;
                    return button;
                })),
                ...(abilities.length || flux ? [fold("Equipment abilities", group("row", ...(flux ? [flux] : []), ...abilities.map(ability => action(ability.name, () => {
                    const use = selection => step(ability.name, state => S.useGearAbility(state, ability.id, Math.random, selection));
                    if (!ability.selection) return showAbility(ability.name, null, () => use());
                    return modal(ability.name, close => S.gearSelections(fight, ability.id).map(option =>
                        action(option.label, () => { use(option.id); close(); })));
                }))))] : []),
                ...(weaponChoices.length ? [fold("Change weapon", group("row", ...weaponChoices))] : [])));
            flow.append(current);
        }
        return group("round-flow", node("h3", "Round " + fight.round), flow);
    }

    function confirmCombatAction(label, detail, change, options) {
        return action(label, () => modal(label + "?", close => [
            node("p", detail),
            action("Confirm", () => {
                update(data => setFight(data, change(data)));
                close();
            }, { primary: true })
        ], { dismissLabel: "Cancel", focusDismiss: true }), options);
    }

    function combatScreen() {
        const history = saved.fight;
        const fight = history?.present;
        if (!fight) {
            root.append(encounterPicker());
            if (history?.past.at(-1)?.label === "Clear combat") root.append(action("Undo clear combat", () => update(data => {
                data.fight = S.restoreClearedCombat(history, data.hero);
            })));
            if (history?.future.length) root.append(action("Redo start combat", () => update(data => setFight(data, S.redo(history)))));
            return;
        }
        const editable = fight.phase !== "finished";
        const weaponChoices = fight.heroRollReview || fight.warSuit || fight.phase !== "roundStart" || fight.pending.length ? [] : fight.ranged ?
            [action("Return to original loadout", () => step("Switch to original loadout", state => S.switchWeapon(state, null)))] :
            (fight.rangedChoice ? [fight.rangedChoice] : saved.hero.weapons.filter(item => item.kind.includes("(RANGED)")))
                .map(item => action("Equip " + item.name, () =>
                    step("Equip " + item.name, state => S.switchWeapon(state, weaponWithPrint(item)))));
        const { hero, enemy } = fight;
        const maxHealth = S.combatHealthMax(history, saved.hero.maxHealth);
        const heroLabel = fight.warSuit ? "War-suit" : "Hero";
        const target = S.targetOf(fight, "enemy");
        const toolbar = section(enemy.name,
            group("health-bars",
                healthBar(heroLabel, hero.health, maxHealth.hero, statusMarkers(heroLabel, hero)),
                healthBar("Enemy", enemy.health, maxHealth.enemy, statusMarkers(target.name, target, Boolean(enemy.targets)))),
            group("row", confirmCombatAction("Restart combat", "Return to round one. Spent charges stay spent.",
                data => S.restartCombat(data.fight, data.hero)),
            confirmCombatAction("Clear combat", "Return to the encounter picker. You can undo this.",
                data => S.clearCombat(data.fight), { disabled: Boolean(fight.heroRollReview) })),
            ...(enemy.targets && editable ? [group("row", ...enemy.targets.map((target, index) =>
                action(target.name + " · " + target.health + "/" + target.maxHealth + " HP", () =>
                    step("Target " + target.name, state => S.selectTarget(state, index), state => state),
                { disabled: Boolean(fight.heroRollReview) || !target.health, primary: index === fight.targetIndex })))] : []),
            node("small", hero.stamina + " stamina · " + hero.spirit + " spirit · " + S.effectiveArmour(fight, "hero") + " armour"),
            ...(fight.elements.length ? [node("small", (fight.invocationName ? fight.invocationName + " · " : "Elements · ") +
                fight.elements.join(", "))] : []));
        toolbar.classList.add("combat-toolbar");
        const navigation = group("row", action("Undo", () => update(data => {
            setFight(data, S.undo(history));
        }), { disabled: !history.past.length }), ...(history.future.length ? [action("Redo", () => update(data => {
            setFight(data, S.redo(history));
        }))] : []));
        toolbar.prepend(group("row combat-heading", toolbar.firstElementChild, navigation));
        const attacks = enemyAttackTable(enemy, fight.attackIndex);
        attacks.open = attackTableOpen;
        attacks.addEventListener("toggle", () => {
            if (attacks.isConnected) attackTableOpen = attacks.open;
        });
        root.append(toolbar, attacks, combatTimeline(history, fight, weaponChoices));
        if (editable && !fight.heroRollReview) {
            const manual = fight.abilities.filter(item => item.trigger === "manual");
            const controls = fold("Abilities and manual controls",
                statusPanel("Hero", { ...fight.hero, armour: S.effectiveArmour(fight, "hero") }, "hero", editable),
                statusPanel(fight.enemy.name, { ...S.targetOf(fight, "enemy"), armour: fight.enemy.armour }, "enemy", editable),
                group("row", action("Edit fight state", () => editFight(fight)), action("Apply counters", addCounter),
                    action("Apply damage", applyDamage),
                    action("Add ability", addAbility),
                    ...(enemy.book === 2 && enemy.entry === 180 && fight.echoes ? [action("Dispel echo (" + fight.echoes + ")",
                        () => step("Dispel echo", S.dispelEcho))] : [])),
                ...(S.canUseGraveAugment(fight, "graveMomentum") ? [action("Grave Momentum", () =>
                    step("Grave Momentum", state => S.useGraveAugment(state, "graveMomentum")))] : []),
                ...(S.canUseGraveAugment(fight, "graveResolve") ? [action("Grave Resolve", () => modal("Grave Resolve", close =>
                    ["stamina", "spirit"].map(resource => action("Redirect damage to " + resource, () => {
                        step("Grave Resolve · " + resource, state => S.useGraveAugment(state, "graveResolve", resource));
                        close();
                    }))))] : []),
                ...manual.map(item => action(item.name, () => showAbility(item.name, null,
                    () => step(item.name, state => S.useAbility(state, item)), !S.available(fight, item)))));
            controls.open = manualControlsOpen;
            controls.addEventListener("toggle", () => {
                if (controls.isConnected) manualControlsOpen = controls.open;
            });
            root.append(controls);
        } else if (!editable) {
            const outcome = fight.outcome === "Defeat" ? enemy.resolution?.defeat : enemy.resolution?.victory;
            if (outcome) root.append(section("Encounter outcome", node("p", outcome)));
            if (S.canClaimChippedWealth(fight)) root.append(action("Chipped Wealth · Take gemstone (3 barter)", () =>
                step("Claim Chipped Wealth", S.claimChippedWealth, state => state)));
            const retries = enemy.resolution?.retries;
            if (fight.outcome === "Defeat" && (retries == null || (fight.retries ?? 0) < retries)) {
                root.append(action("Retry encounter", () => update(data => setFight(data, S.restartCombat(history, data.hero, true)))));
            }
            root.append(encounterPicker());
        }
    }

    function chooseSupply(fight, key) {
        const items = fight.supplies?.[key] ?? saved.hero[key];
        modal(key === "inventory" ? "Use inventory item" : "Use codex", close => {
            const charged = items.map((item, index) => ({ item, index })).filter(({ item }) => item.uses > 0 || S.isPersistent(item));
            if (!charged.length) return [node("p", "No items with uses remaining.")];
            return charged.map(({ item, index }) => {
                const use = (selection, dismiss = close) => {
                    if (!fight.supplies) step("Load carried supplies", state => {
                        state.supplies = { inventory: S.copy(saved.hero.inventory), codices: S.copy(saved.hero.codices),
                            stash: S.copy(saved.hero.stash ?? []), talismans: S.copy(saved.hero.talismans) };
                        state.supplyUsed = {};
                    }, state => state);
                    step("Use " + item.name, state => S.useSupply(state, key, index, Math.random, selection), S.advanceActionRolls);
                    dismiss();
                };
                const cast = spellbind => {
                    if (key === "inventory") {
                        const targets = S.supplyTargets(fight, item);
                        if (targets.length) {
                            close();
                            return modal("Choose a weapon or action", done => targets.map(target =>
                                action(target.label, () => use({ target: target.id }, done))));
                        }
                    }
                    if (key !== "codices" || S.codexSpell(item)?.enchant !== "frostEdge") return use({ spellbind });
                    const weapons = S.frostEdgeWeapons(fight);
                    if (weapons.length <= 1) return use({ spellbind });
                    close();
                    return modal("Coat a weapon with Frost Edge", done => weapons.map(weapon =>
                        action(weapon.name, () => use({ spellbind, weapon: weapon.name }, done))));
                };
                return group("stack",
                    node("strong", item.name + " · " + (S.isPersistent(item) ? "Once per fight" : item.uses + (item.uses === 1 ? " use" : " uses"))),
                    ...(item.elements ? [node("small", item.elements)] : []),
                    ...S.gearTraits(item).map(trait => /^\(.+\)$/.test(trait.name) || trait.ruleText
                        ? node("p", trait.ruleText || trait.name) : abilityLink(trait.name, item)),
                    group("row",
                        action(S.supplyEffects(item).length || (key === "codices" && S.codexSpell(item)) ? "Use" : "Spend charge for manual effect",
                            () => cast(false)),
                        ...(key === "codices" && S.canSpellbind(fight, item) ? [action("Use with Spellbind", () => cast(true))] : [])));
            });
        });
    }

    function exportSave() {
        const json = SunfallSave.encode(saved);
        const file = new Blob([json], { type: "application/json" });
        if (file.size > SunfallSave.maxBytes) throw Error("This save is too large to export.");
        if (globalThis.AndroidSaveFiles) {
            AndroidSaveFiles.exportSave(json);
            return;
        }
        const link = node("a");
        const url = URL.createObjectURL(file);
        link.href = url;
        link.download = "sunfall-save-" + new Date().toISOString().slice(0, 10) + ".json";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function reviewSave(json) {
        const incoming = SunfallSave.decode(json);
        const { hero, fight } = incoming;
        modal("Import save", close => [
            node("p", (hero.name || "Unnamed hero") + " · Book " + hero.book + ", entry " + hero.entry),
            ...(fight?.present ? [node("p", fight.present.enemy.name + " · Round " + fight.present.round)] : []),
            node("p", "This will replace the current hero, journal, gear, and combat history."),
            action("Replace current save", () => {
                persist(incoming);
                close();
                backupMessage = "Save imported.";
                render();
            }, { primary: true })
        ]);
    }

    function importSave() {
        if (globalThis.AndroidSaveFiles) {
            AndroidSaveFiles.importSave();
            return;
        }
        const picker = node("input");
        picker.type = "file";
        picker.accept = ".json,application/json";
        picker.hidden = true;
        picker.addEventListener("cancel", () => picker.remove(), { once: true });
        picker.addEventListener("change", async () => {
            const [file] = picker.files;
            picker.remove();
            if (!file) return;
            try {
                if (file.size > SunfallSave.maxBytes) throw Error("Choose a save file up to 16 MB.");
                reviewSave(await file.text());
            } catch (error) {
                report(error);
            }
        }, { once: true });
        document.body.append(picker);
        picker.click();
    }

    let importChunks = [];
    globalThis.sunfallBackup = {
        readChunk(chunk, done) {
            importChunks.push(chunk);
            if (!done) return;
            const json = importChunks.join("");
            importChunks = [];
            try { reviewSave(json); } catch (error) { report(error); }
        },
        status(type, message) {
            if (type === "error") {
                importChunks = [];
                report(message);
            } else if (type === "exported") {
                backupMessage = "Save exported.";
                if (tab === "Settings") render();
            }
        }
    };

    function bookSetup() {
        if (!globalThis.AndroidBooks) return section("Gamebooks", node("p", "Generate the catalog from the four PDFs to use the browser preview."));
        const selected = JSON.parse(AndroidBooks.state());
        const status = node("p", bookMessage);
        status.setAttribute("role", "status");
        status.hidden = !bookMessage;
        const result = section("Gamebooks",
            node("p", game.ready ? "All four books are available offline." :
                "Choose your original English v1.0 PDF for each book. Sunfall prepares the reader and combat catalog on this device."),
            group("row", ...selected.map((ready, index) => action(
                "Book " + (index + 1) + (ready ? " · Selected" : " · Choose PDF"),
                () => AndroidBooks.choose(index + 1), { disabled: bookBusy }))),
            status);
        if (!game.ready) {
            result.append(action("Build offline library", () => AndroidBooks.build(),
                { primary: true, disabled: bookBusy || !selected.every(Boolean) }));
        }
        return result;
    }

    globalThis.sunfallBooks = {
        status(message, busy) {
            bookMessage = message;
            bookBusy = busy;
            if (tab === "Settings" || tab === "Game") render();
        }
    };

    function settingsScreen() {
        const status = node("p", backupMessage);
        status.setAttribute("role", "status");
        status.hidden = !backupMessage;
        root.append(section("Save backup",
            node("p", "Export your hero, gear, journal, fight and undo history as a JSON file."),
            group("row", action("Export save", exportSave, { primary: true }), action("Import save", importSave)),
            status));
        if (globalThis.AndroidBooks) root.append(bookSetup());
    }

    function openTab(name) {
        if (tab === "Game") game.leave();
        tab = name;
        render();
        if (tab !== "Game") root.scrollTop = 0;
    }

    function render() {
        const { hero } = saved;
        const locationLabel = document.querySelector("#location");
        locationLabel.hidden = tab === "Game";
        locationLabel.textContent = (hero.name ? hero.name + " · " : "") +
            "Book " + hero.book + " / " + hero.entry;
        root.replaceChildren();
        const settings = action("Settings", () => openTab("Settings"));
        if (tab === "Settings") settings.setAttribute("aria-current", "page");
        settingsEntry.replaceChildren(settings);
        navigation.replaceChildren(...Object.keys(screens).map(name => {
            const button = action(name, () => openTab(name));
            if (tab === name) button.setAttribute("aria-current", "page");
            return button;
        }));
        if (tab === "Settings") settingsScreen();
        else screens[tab]();
        if (tab === "Combat") {
            const current = root.querySelector(".current-step") ?? Array.from(root.querySelectorAll(".outcome-step")).at(-1);
            requestAnimationFrame(() => { if (current?.isConnected) current.scrollIntoView({ block: "nearest" }); });
        }
    }

    const screens = { Hero: heroScreen, Gear: gearScreen, Journal: journalScreen, Dice: diceScreen, Combat: combatScreen, Game: game.render };
    render();
})();
