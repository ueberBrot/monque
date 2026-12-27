const search = document.querySelector("site-search");

/** The query for which the first result opens as soon as it is there. */
let wanted: string | null = null;

const queryOf = () => search?.querySelector("input")?.value.trim() ?? "";

/** The search waits a moment before it runs, so the list can still show the results of an earlier query. */
const openFirstResult = () => {
  const message = search?.querySelector(".pagefind-ui__message")?.textContent ?? "";
  const shown = message.slice(message.indexOf(" for ") + 5).trim();

  if (wanted === null || wanted !== queryOf() || wanted !== shown) {
    return;
  }

  const link = search?.querySelector<HTMLElement>(
    ".pagefind-ui__result:first-child .pagefind-ui__result-link",
  );

  if (link) {
    wanted = null;
    link.click();
  }
};

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.matches("input, textarea, select, [contenteditable]");

addEventListener("keydown", (event) => {
  const isSlash = event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey;

  if (isSlash && !isTyping(event.target)) {
    event.preventDefault();
    search?.querySelector<HTMLButtonElement>("button[data-open-modal]")?.click();
  }
});

if (search) {
  const forget = () => {
    wanted = null;
  };

  new MutationObserver(openFirstResult).observe(search, {
    characterData: true,
    childList: true,
    subtree: true,
  });
  search.addEventListener("input", forget);
  const dialog = search.querySelector("dialog");
  dialog?.addEventListener("close", forget);

  // Enter opens the first result, and the arrow keys move through the results.
  dialog?.addEventListener("keydown", (event) => {
    if (event.isComposing) {
      return;
    }

    const input = search.querySelector("input");
    const links = [...search.querySelectorAll<HTMLElement>(".pagefind-ui__result-link")];
    const { activeElement } = document;
    const index = activeElement instanceof HTMLElement ? links.indexOf(activeElement) : -1;
    const isInput = activeElement === input;

    const targets = new Map([
      ["ArrowDown", links.at(Math.min(index + 1, links.length - 1))],
      ["ArrowUp", index > 0 ? links[index - 1] : input],
    ]);

    if (event.key === "Enter" && isInput) {
      event.preventDefault();
      wanted = queryOf();
      openFirstResult();
    } else if (targets.has(event.key) && (isInput || index !== -1)) {
      event.preventDefault();
      targets.get(event.key)?.focus();
    }
  });
}
