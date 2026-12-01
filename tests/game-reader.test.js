import { expect, test } from "bun:test";
import "../app/src/main/assets/game.js";

const books = globalThis.sunfallGame;
const links = blocks => blocks.flatMap(([kind, parts]) => kind === "image" ? [] : parts.filter(Array.isArray));
const entry = (book, number) => books[book - 1].entries[number];
const destinations = (book, number) => links(entry(book, number)).map(([, targetBook, target]) => [targetBook, target]);

test("The offline game contains every printed entry of all four v1.0 books", () => {
    expect(books.map(book => Object.keys(book.entries).length)).toEqual([515, 502, 530, 460]);
    for (const [index, last] of [516, 502, 530, 460].entries()) {
        const { entries, opening, rules } = books[index];
        const expected = Array.from({ length: last }, (_, n) => n + 1).filter(n => index !== 0 || n !== 515);
        expect(Object.keys(entries).map(Number)).toEqual(expected);
        expect(expected.every(number => entries[number].length > 0)).toBe(true);
        expect(opening.length).toBeGreaterThan(0);
        expect(rules.length).toBeGreaterThan(10);
    }
});

test("The illustrated opening is packaged as eight locally readable pages", async () => {
    const pages = books[0].opening.filter(([kind]) => kind === "image").map(([, page]) => page);
    expect(pages).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    for (const page of pages) {
        const image = Bun.file(new URL("../app/src/main/assets/game-pages/1-" + page + ".jpg", import.meta.url));
        expect(await image.exists()).toBe(true);
        const header = new Uint8Array(await image.slice(0, 3).arrayBuffer());
        expect([...header]).toEqual([255, 216, 255]);
    }
});

test("Every game hyperlink points to a bundled section", () => {
    const allLinks = books.flatMap(book => [
        ...links(book.opening), ...links(book.rules), ...Object.values(book.entries).flatMap(links)
    ]);
    expect(allLinks.length).toBeGreaterThan(3000);
    expect(allLinks.every(([, book, section]) => Array.isArray(books[book - 1]?.entries[section]))).toBe(true);
});

test("Printed choices and cross-book routes open the correct sections", () => {
    expect(destinations(1, 1)).toContainEqual([1, 81]);
    expect(destinations(1, 57)).toContainEqual([1, 194]);
    expect(destinations(1, 275)).toEqual([[1, 498], [1, 386]]);
    expect(destinations(1, 498)).toContainEqual([2, 100]);
    expect(destinations(2, 54)).toContainEqual([4, 186]);
    expect(destinations(2, 47)).toContainEqual([2, 204]);
    expect(destinations(2, 323)).toContainEqual([2, 47]);
    expect(destinations(3, 525)).toContainEqual([4, 220]);
    expect(destinations(4, 425)).toContainEqual([2, 40]);
    expect(destinations(4, 460)).not.toContainEqual([4, 15]);
    const choices = entry(1, 57).filter(([kind]) => kind === "choice");
    expect(choices.some(([, parts]) => parts.some(part => Array.isArray(part) && part[2] === 194))).toBe(true);
});
