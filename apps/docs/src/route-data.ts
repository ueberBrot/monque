import { defineRouteMiddleware } from "@astrojs/starlight/route-data";

import { withBase } from "./base-links";

const base = import.meta.env.BASE_URL.replace(/\/$/u, "");

const banner =
  base === "/monque/next"
    ? {
        content:
          "These docs describe a prerelease. When it is on npm, install each Monque package with the tag next, for example @monque/core@next.",
      }
    : undefined;

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const { data } = locals.starlightRoute.entry;
  data.banner ??= banner;

  // The rehype plugin does not see the frontmatter, which holds the buttons of the start page.
  for (const action of data.hero?.actions ?? []) {
    action.link = withBase(action.link, base);
  }
});
