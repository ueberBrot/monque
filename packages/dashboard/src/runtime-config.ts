import { z } from "zod";

const isApiBaseUrl = (value: string): boolean => {
  if (!value.trim() || value !== value.trim() || /[\\\r\n\t]/u.test(value)) {
    return false;
  }

  try {
    const url = new URL(value, "https://dashboard.invalid");

    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

const isMountPath = (value: string): boolean => {
  if (value.trim().length === 0 || value !== value.trim() || value.startsWith("//")) {
    return false;
  }

  return (
    !/[?#\\\r\n\t]/u.test(value) &&
    !value.includes("://") &&
    !value.split("/").some((segment) => /^(?:\.|%2e){1,2}$/iu.test(segment))
  );
};

const normalizeBasePath = (basePath: string): string => {
  const withLeadingSlash = basePath.startsWith("/") ? basePath : `/${basePath}`;

  return withLeadingSlash.replace(/(?<!^)\/$/u, "");
};

const DashboardRuntimeConfigSchema = z.strictObject({
  apiBaseUrl: z.string().refine(isApiBaseUrl, {
    error: "apiBaseUrl must be an HTTP(S) URL or a relative API path.",
  }),
  basePath: z.string().refine(isMountPath, {
    error: "basePath must be a mount path without a query, fragment, or dot segments.",
  }),
  pollingIntervalMs: z.number().int().positive().optional(),
});

type DashboardRuntimeConfig = z.infer<typeof DashboardRuntimeConfigSchema>;

declare global {
  interface Window {
    __MONQUE_DASHBOARD_CONFIG__?: unknown;
  }
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Host configuration is untyped; this function is the parser.
const parseDashboardRuntimeConfig = (config: unknown): DashboardRuntimeConfig => {
  const { basePath, ...parsed } = DashboardRuntimeConfigSchema.parse(config);

  return { ...parsed, basePath: normalizeBasePath(basePath) };
};

export { type DashboardRuntimeConfig, parseDashboardRuntimeConfig };
