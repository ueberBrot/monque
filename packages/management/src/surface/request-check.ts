import type { ManagementOptions } from "../operations/index.js";

const isCanonicalOrigin = function isCanonicalOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);

    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.origin === origin &&
      !url.hostname.includes("*")
    );
  } catch {
    return false;
  }
};

const parseTrustedOrigins = function parseTrustedOrigins(
  origins: readonly string[],
): ReadonlySet<string> {
  for (const origin of origins) {
    if (!isCanonicalOrigin(origin)) {
      throw new TypeError(`Invalid trusted origin: ${origin}`);
    }
  }

  return new Set(origins);
};

const isTrustedMutationRequest = function isTrustedMutationRequest(
  request: Request,
  trustedOrigins: ReadonlySet<string>,
): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    return true;
  }

  const origin = request.headers.get("origin");

  if (origin !== null) {
    return (
      isCanonicalOrigin(origin) &&
      (origin === new URL(request.url).origin || trustedOrigins.has(origin))
    );
  }

  const fetchSite = request.headers.get("sec-fetch-site");

  return fetchSite === null || fetchSite === "same-origin" || fetchSite === "none";
};

const isCanonicalHost = function isCanonicalHost(host: string): boolean {
  try {
    return new URL(`http://${host}`).hostname === host && !host.includes("*");
  } catch {
    return false;
  }
};

const parseAllowedHosts = function parseAllowedHosts(
  hosts: readonly string[],
): ReadonlySet<string> {
  for (const host of hosts) {
    if (!isCanonicalHost(host)) {
      throw new TypeError(`Invalid allowed host: ${host}`);
    }
  }

  return new Set(hosts);
};

/** Returns a function that tells why the API must reject a request from a browser. */
export const createRequestCheck = function createRequestCheck({
  allowedHosts,
  trustedOrigins = [],
}: Pick<ManagementOptions, "allowedHosts" | "trustedOrigins">): (
  request: Request,
) => string | undefined {
  const origins = parseTrustedOrigins(trustedOrigins);
  const hosts = allowedHosts && parseAllowedHosts(allowedHosts);

  return (request) => {
    if (hosts?.has(new URL(request.url).hostname) === false) {
      return "Unknown request host";
    }

    return isTrustedMutationRequest(request, origins) ? undefined : "Untrusted request origin";
  };
};
