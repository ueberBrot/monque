import {
  DASHBOARD_RUNTIME_CONFIG_GLOBAL,
  DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID,
} from "./asset-metadata.js";
import type { DashboardRuntimeConfig } from "./runtime-config.js";

export const shouldServeDashboardHtml = function shouldServeDashboardHtml(
  pathname: string,
): boolean {
  if (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/assets" ||
    pathname.startsWith("/assets/")
  ) {
    return false;
  }

  if (
    pathname === "/index.html" ||
    pathname.startsWith("/queue-views/") ||
    pathname.startsWith("/jobs/")
  ) {
    return true;
  }

  return !pathname.includes(".");
};

const isExactOrigin = function isExactOrigin(origin: string): boolean {
  // The URL parser accepts these characters in a host name, but they have a meaning in a policy.
  if (/[*,;]/u.test(origin)) {
    return false;
  }

  try {
    const url = new URL(origin);

    return (url.protocol === "https:" || url.protocol === "http:") && url.origin === origin;
  } catch {
    return false;
  }
};

/**
 * Returns the `Content-Security-Policy` header for the HTML. It stops other websites from showing
 * the Dashboard in a frame and guiding the clicks of an operator, which the origin check of the
 * Management API cannot detect.
 *
 * Send it in addition to a policy that the host already set. Browsers apply all of them.
 */
export const getDashboardContentSecurityPolicy = function getDashboardContentSecurityPolicy(
  frameAncestors: readonly string[] = [],
): string {
  for (const origin of frameAncestors) {
    if (!isExactOrigin(origin)) {
      throw new TypeError(`Invalid frame ancestor: ${origin}`);
    }
  }

  return ["frame-ancestors 'self'", ...frameAncestors].join(" ");
};

export const renderDashboardHtml = function renderDashboardHtml(
  htmlTemplate: string,
  runtimeConfig: DashboardRuntimeConfig,
): string {
  const assetBasePath = `${runtimeConfig.basePath.replace(/\/$/u, "")}/assets/`
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

  // Relative Vite assets otherwise resolve below a deep-link route (for example /jobs/:id).
  const mountAwareHtml = htmlTemplate.replaceAll(
    /\b(?<attribute>src|href)=(?<quote>['"])\.\/assets\//gu,
    (_match, attribute: string, quote: string) => `${attribute}=${quote}${assetBasePath}`,
  );

  const runtimeConfigJson = JSON.stringify(runtimeConfig).replaceAll("<", "\\u003c");

  const runtimeConfigScript = [
    `<script id="${DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID}">`,
    `window.${DASHBOARD_RUNTIME_CONFIG_GLOBAL} = ${runtimeConfigJson};`,
    "</script>",
  ].join("");

  return mountAwareHtml.replace(
    new RegExp(
      `<script\\s+id=["']${DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID}["'][^>]*>[\\s\\S]*?<\\/script>`,
      "u",
    ),
    () => runtimeConfigScript,
  );
};
