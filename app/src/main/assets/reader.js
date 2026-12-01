(() => {
    const books = globalThis.AndroidBooks
        ? JSON.parse(AndroidBooks.data("game") ?? "[]")
        : (globalThis.sunfallGame ?? []);
    const storageKey = "sunfall-reader-v1";
    const sections = { opening: "Opening pages", rules: "Rules and sheets" };
    const positionKey = ({ book, entry }) => "#game/" + book + "/" + entry;

    function bookAt(book) {
        return Number.isInteger(book) ? books[book - 1] : undefined;
    }

    function valid(position) {
        if (!position || !bookAt(position.book)) return false;
        return Object.hasOwn(sections, position.entry) ||
            (Number.isInteger(position.entry) && Object.hasOwn(bookAt(position.book).entries, position.entry));
    }

    function fromLink(hash) {
        const match = /^#game\/([1-4])\/(opening|rules|[1-9]\d{0,2})$/.exec(hash);
        if (!match) return null;
        const position = { book: Number(match[1]), entry: Object.hasOwn(sections, match[2]) ? match[2] : Number(match[2]) };
        return valid(position) ? position : null;
    }

    function restoredPosition() {
        try {
            const position = JSON.parse(localStorage.getItem(storageKey));
            if (valid(position)) return position;
        } catch {
            // Reading remains available when storage is disabled.
        }
        return { book: 1, entry: "opening" };
    }

    function element(tag, value, className) {
        const node = document.createElement(tag);
        if (value != null) node.textContent = value;
        if (className) node.className = className;
        return node;
    }

    function button(label, action, disabled = false) {
        const control = element("button", label);
        control.type = "button";
        control.disabled = disabled;
        control.addEventListener("click", action);
        return control;
    }

    function create(root, setup) {
        const deepLink = fromLink(location.hash);
        const trail = [{ ...(deepLink ?? restoredPosition()), scroll: 0 }];
        let cursor = 0;
        const current = () => trail[cursor];
        const remember = () => {
            current().scroll = root.scrollTop;
        };
        function save() {
            const { book, entry } = current();
            try {
                localStorage.setItem(storageKey, JSON.stringify({ book, entry }));
            } catch {
                // A failed bookmark write does not interrupt the game.
            }
        }

        function leave() {
            remember();
            if (fromLink(location.hash)) history.replaceState(null, "", location.href.split("#")[0]);
        }

        function open(position) {
            if (positionKey(position) === positionKey(current())) return;
            remember();
            trail.splice(cursor + 1, trail.length, { ...position, scroll: 0 });
            cursor++;
            render(true);
        }

        function revisit(offset) {
            remember();
            cursor += offset;
            render(true);
        }

        function link(label, position, className = "game-link") {
            const anchor = element("a", label, className);
            anchor.href = positionKey(position);
            anchor.addEventListener("click", event => {
                if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                open(position);
            });
            return anchor;
        }

        function render(focus = false) {
            if (!books.length) {
                root.replaceChildren(setup());
                return;
            }
            const { book, entry, scroll } = current();
            history.replaceState(null, "", positionKey(current()));
            save();
            const volume = bookAt(book);
            const toolbar = element("section", null, "game-toolbar");
            toolbar.setAttribute("aria-label", "Gamebook navigation");
            const form = element("form", null, "game-jump");
            const bookField = element("label", "Book");
            const selector = element("select");
            for (let number = 1; number <= books.length; number++) {
                const option = element("option", "Book " + number);
                option.value = number;
                selector.append(option);
            }
            selector.value = book;
            bookField.append(selector);
            const sectionField = element("label", "Section");
            const input = element("input");
            input.type = "number";
            input.inputMode = "numeric";
            input.required = true;
            input.min = 1;
            input.max = 999;
            input.value = typeof entry === "number" ? entry : 1;
            input.addEventListener("input", () => input.setCustomValidity(""));
            selector.addEventListener("change", () => input.setCustomValidity(""));
            sectionField.append(input);
            const submit = element("button", "Go", "primary");
            submit.type = "submit";
            form.append(bookField, sectionField, submit);
            form.addEventListener("submit", event => {
                event.preventDefault();
                const position = { book: Number(selector.value), entry: input.valueAsNumber };
                if (valid(position)) open(position);
                else {
                    input.setCustomValidity("This book has no section with that number.");
                    input.reportValidity();
                }
            });
            const controls = element("div", null, "row game-controls");
            controls.append(button("Back", () => revisit(-1), cursor === 0),
                button("Forward", () => revisit(1), cursor === trail.length - 1),
                ...Object.entries(sections).map(([view, label]) => {
                    const control = link(label, { book, entry: view }, "game-guide-link");
                    if (entry === view) control.setAttribute("aria-current", "location");
                    return control;
                }));
            toolbar.append(form, controls);

            const article = element("article", null, "game-entry");
            const heading = element("h2", typeof entry === "number" ? "Section " + entry : sections[entry]);
            heading.tabIndex = -1;
            article.setAttribute("aria-label", heading.textContent);
            article.append(element("p", "Book " + book + " · " + volume.title, "game-book"), heading);
            if (entry === "opening") article.append(link("Begin Book " + book, { book, entry: 1 }, "game-guide-link"));
            const blocks = volume.entries[entry] ?? volume[entry];
            for (const [kind, parts] of blocks) {
                if (kind === "image") {
                    const image = element("img", null, "game-illustration");
                    image.src = globalThis.AndroidBooks
                        ? AndroidBooks.image(book, parts)
                        : "game-pages/" + book + "-" + parts + ".jpg";
                    image.alt = "Illustrated opening, page " + parts;
                    image.loading = "lazy";
                    article.append(image);
                    continue;
                }
                const body = element(kind === "layout" ? "pre" : "p", null, kind === "choice" ? "game-choice" : "");
                body.append(...parts.map(part => typeof part === "string" ? part :
                    link(part[0], { book: part[1], entry: part[2] })));
                if (kind === "layout") {
                    body.tabIndex = 0;
                    body.setAttribute("aria-label", "Book table or card");
                }
                article.append(body);
            }
            if (entry === "opening") article.append(link("Begin Book " + book, { book, entry: 1 }, "game-guide-link"));
            root.replaceChildren(toolbar, article);
            root.scrollTop = scroll;
            if (focus) heading.focus({ preventScroll: true });
        }
        return { render, leave, deepLink, ready: books.length === 4 };
    }

    globalThis.SunfallReader = { create };
})();
