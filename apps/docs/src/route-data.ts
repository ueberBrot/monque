import { defineRouteMiddleware } from "@astrojs/starlight/route-data";

import { withBase } from "./base-links";

const base = import.meta.env.BASE_URL.replace(/\/$/u, "");

const banner =
  base === "/monque/v1"
    ? {
        content:
          'These docs describe version 1. <a href="/monque/" style="text-decoration: underline">Read the docs of the latest version</a>',
      }
    : undefined;

/** The fields that change here. Astro generates the full type only when it builds the site. */
interface Page {
  entry: {
    data: {
      banner?: { content: string } | undefined;
      hero?: { actions: { link: string }[] } | undefined;
    };
  };
}

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const page: Page = locals.starlightRoute;
  const { data } = page.entry;
  data.banner ??= banner;

  // The rehype plugin does not see the frontmatter, which holds the buttons of the start page.
  for (const action of data.hero?.actions ?? []) {
    action.link = withBase(action.link, base);
  }
});
