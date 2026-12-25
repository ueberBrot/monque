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

export const parseTrustedOrigins = function parseTrustedOrigins(
  origins: readonly string[],
): ReadonlySet<string> {
  for (const origin of origins) {
    if (!isCanonicalOrigin(origin)) {
      throw new TypeError(`Invalid trusted origin: ${origin}`);
    }
  }

  return new Set(origins);
};

export const isTrustedMutationRequest = function isTrustedMutationRequest(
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
