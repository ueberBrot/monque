import type { ManagementOptions } from "../operations/index.js";

const isCanonicalOrigin = function isCanonicalOrigin(origin: string): boolean {
  const url = URL.parse(origin);

  return (
    url !== null &&
    ["https:", "http:"].includes(url.protocol) &&
    url.origin === origin &&
    !url.hostname.includes("*")
  );
};

const isCanonicalHost = (host: string): boolean =>
  URL.parse(`http://${host}`)?.hostname === host && !host.includes("*");

const parseValues = (
  values: readonly string[],
  isCanonical: (value: string) => boolean,
  label: string,
): ReadonlySet<string> => {
  for (const value of values) {
    if (!isCanonical(value)) {
      throw new TypeError(`Invalid ${label}: ${value}`);
    }
  }

  return new Set(values);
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

/** Returns a function that tells why the API must reject a request from a browser. */
export const createRequestCheck = function createRequestCheck({
  allowedHosts,
  trustedOrigins = [],
}: Pick<ManagementOptions, "allowedHosts" | "trustedOrigins">): (
  request: Request,
) => string | undefined {
  const origins = parseValues(trustedOrigins, isCanonicalOrigin, "trusted origin");
  const hosts = allowedHosts && parseValues(allowedHosts, isCanonicalHost, "allowed host");

  return (request) => {
    if (hosts?.has(new URL(request.url).hostname) === false) {
      return "Unknown request host";
    }

    return isTrustedMutationRequest(request, origins) ? undefined : "Untrusted request origin";
  };
};
