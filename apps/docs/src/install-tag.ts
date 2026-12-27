import type { RemarkPlugin } from "@astrojs/markdown-remark";
import { visit } from "unist-util-visit";

import { isPrerelease } from "./versions";

/** In the docs of the prerelease, an install command needs the tag `next` for each Monque package. */
export const withTag = (command: string, base: string): string =>
  isPrerelease(base) && /^\w+ (?:add|install) /u.test(command)
    ? command.replaceAll(/@monque\/[a-z-]+(?!\S)/gu, "$&@next")
    : command;

/** A remark plugin that applies `withTag` to the code blocks of a page. */
export const remarkInstallTag: RemarkPlugin<[string]> = (base) => (tree) => {
  visit(tree, "code", (node) => {
    node.value = withTag(node.value, base);
  });
};
