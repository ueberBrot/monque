import type { RehypePlugin } from "@astrojs/markdown-remark";
import { visit } from "unist-util-visit";

const ROOT = "/monque";

/** The guides link to `/monque/...`. Move such a link to the base path of this build. */
export const withBase = (link: string, base: string): string =>
  link.startsWith(`${ROOT}/`) && !link.startsWith(`${base}/`)
    ? `${base}${link.slice(ROOT.length)}`
    : link;

/** A rehype plugin that applies `withBase` to the links of a page. */
export const rehypeBaseLinks: RehypePlugin<[string]> = (base) => (tree) => {
  visit(tree, { tagName: "a" }, (node) => {
    if (
      "properties" in node &&
      node.properties.href !== undefined &&
      node.properties.href !== null
    ) {
      node.properties.href = withBase(node.properties.href, base);
    }
  });
};
