import { expect, test } from "bun:test";
import "../app/src/main/assets/engine.js";
import "../app/src/main/assets/backup.js";
import "../app/src/main/assets/catalog.js";

const S = globalThis.Sunfall;
const backup = globalThis.SunfallSave;

test("JSON backup preserves gear, journal, invocation, and undo and redo during combat", () => {
    const { weapons, encounters, invocations } = globalThis.sunfallCatalog;
    const hero = S.createHero();
    hero.name = "Hunahpu ☀️";
    hero.journal.push({ name: "Walk of Shadows", book: 1, entry: 266 });
    hero.weapons.push({ ...weapons[0], notes: "Augmented", actions: [] });
    hero.invocations.push(invocations[0]);
    const enemy = encounters[0];
    const combat = S.start(hero, enemy, [hero.weapons[0], null], []);
    let fight = S.transition(S.timeline(null), "Start combat", state => Object.assign(state, combat));
    fight = S.transition(fight, "Invoked Fire Storm", state => S.invoke(state, invocations[0]));
    fight = S.undo(S.transition(fight, "Start round", S.advance));
    const state = { hero, fight, preferences: { example: false } };
    const decoded = backup.decode(backup.encode(state));
    expect(decoded).toEqual(state);
    expect(decoded.fight.present.elements).toEqual(fight.present.elements);
    expect(S.redo(decoded.fight).present.phase).toBe("enemySelect");
    expect(S.undo(decoded.fight).present.elements).toEqual([]);
});

test("JSON backup accepts an existing raw save and rejects invalid or unfamiliar files", () => {
    const state = { hero: S.createHero(), fight: null };
    expect(backup.decode("\uFEFF" + JSON.stringify(state))).toEqual(state);
    expect(() => backup.decode("unreadable")).toThrow("valid JSON");
    expect(() => backup.decode('{"hero":{},"fight":null}')).toThrow("complete Sunfall save");
    expect(() => backup.decode(JSON.stringify({ ...state, fight: { past: [], present: {}, future: [] } })))
        .toThrow("complete Sunfall save");
    const newer = JSON.parse(backup.encode(state));
    newer.version++;
    expect(() => backup.decode(JSON.stringify(newer))).toThrow("unsupported");
});
