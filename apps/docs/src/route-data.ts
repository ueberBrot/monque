import { defineRouteMiddleware } from "@astrojs/starlight/route-data";

import { prereleaseNotice } from "./versions";

interface SidebarEntry {
  label: string;
  isCurrent?: boolean;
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
  pagination: { prev?: SidebarEntry | undefined; next?: SidebarEntry | undefined };
}

const isError = ({ label }: SidebarEntry) => label.endsWith("Error");

/** The API reference has more error classes than other classes, so the errors are at the end of the list. */
const moveErrorsToTheEnd = (entries: SidebarEntry[]): void => {
  entries.sort((a, b) => Number(isError(a)) - Number(isError(b)));

  for (const { entries: children = [] } of entries) {
    moveErrorsToTheEnd(children);
  }
};

const linksOf = (entries: SidebarEntry[]): SidebarEntry[] =>
  entries.flatMap((entry) => (entry.entries ? linksOf(entry.entries) : [entry]));

/** Starlight sets these links before the errors move. */
const updatePagination = ({ pagination, sidebar }: Page): void => {
  const links = linksOf(sidebar);
  const index = links.findIndex(({ isCurrent }) => isCurrent === true);

  if (index !== -1) {
    pagination.prev &&= links[index - 1];
    pagination.next = links[index + 1];
  }
};

export const onRequest = defineRouteMiddleware(({ locals }) => {
  const page: Page = locals.starlightRoute;

  const installs = page.entry.body?.includes("<Install ") === true;
  page.entry.data.banner ??= prereleaseNotice(import.meta.env.BASE_URL, installs);

  moveErrorsToTheEnd(page.sidebar);
  updatePagination(page);

  if (page.id.startsWith("api")) {
    for (const element of page.head.filter(({ tag }) => tag === "title")) {
      element.content = `${element.content} API`;
    }
  }
});
