import { defineRouteMiddleware } from "@astrojs/starlight/route-data";

import { prereleaseNotice } from "./versions";

interface SidebarEntry {
  label: string;
  entries?: SidebarEntry[];
}

/** The fields that change here. Astro generates the full type only when it builds the site. */
interface Page {
  id: string;
  entry: {
    body?: string | undefined;
    data: {
      banner?: { content: string } | undefined;
    };
  };
  head: { tag: string; content?: string | undefined }[];
  sidebar: SidebarEntry[];
}

const isError = ({ label }: SidebarEntry) => label.endsWith("Error");

/** The API reference has more error classes than other classes, so the errors are at the end of the list. */
const moveErrorsToTheEnd = (entries: SidebarEntry[]): void => {
  entries.sort((a, b) => Number(isError(a)) - Number(isError(b)));

  for (const { entries: children = [] } of entries) {
    moveErrorsToTheEnd(children);
  }
};

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const page: Page = locals.starlightRoute;

  const installs = page.entry.body?.includes("<Install ") === true;
  page.entry.data.banner ??= prereleaseNotice(import.meta.env.BASE_URL, installs);

  moveErrorsToTheEnd(page.sidebar);

  if (page.id.startsWith("api")) {
    for (const element of page.head.filter(({ tag }) => tag === "title")) {
      element.content = `${element.content} API`;
    }
  }
});
