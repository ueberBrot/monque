import type { Request, Response } from "express";

const createHeaders = function createHeaders(req: Request, omitContentLength: boolean): Headers {
  const headers = new Headers();

  for (const [name, value = []] of Object.entries(req.headers)) {
    if (omitContentLength && name === "content-length") {
      continue;
    }

    for (const entry of [value].flat()) {
      headers.append(name, entry);
    }
  }

  return headers;
};

type FetchRequestBody = string | Buffer | URLSearchParams;

const isFetchRequestBody = function isFetchRequestBody(value: unknown): value is FetchRequestBody {
  return typeof value === "string" || Buffer.isBuffer(value) || value instanceof URLSearchParams;
};

/** Returns `undefined` if the `Host` header is not a host with an optional port. */
export const readOrigin = function readOrigin(req: Request): string | undefined {
  const url = URL.parse(`${req.protocol}://${req.get("host") ?? "localhost"}`);

  return url?.href === `${url?.origin}/` ? url.origin : undefined;
};

/**
 * Returns `undefined` for a path that the URL changes, for example `/health/../jobs`. The host already
 * decided with the original path whether the client can send this request.
 */
export const createUrl = function createUrl(origin: string, req: Request): URL | undefined {
  // As a relative URL, a path that starts with `//` would replace the host.
  const url = new URL(origin);
  const query = req.url.indexOf("?");
  const path = `${req.baseUrl}${req.path}`;
  url.pathname = path;

  if (url.pathname !== path) {
    return undefined;
  }

  url.search = query === -1 ? "" : req.url.slice(query);

  return url;
};

/** The signal of the request aborts when the client disconnects before it has the response. */
export const createRequest = function createRequest(
  url: URL,
  req: Request,
  res: Response,
): globalThis.Request {
  const parsedBody: unknown = req.body;
  const disconnected = new AbortController();

  if (res.closed) {
    disconnected.abort();
  } else {
    res.once("close", () => {
      if (!res.writableFinished) {
        disconnected.abort();
      }
    });
  }

  const init: RequestInit & { duplex?: "half" } = {
    method: req.method,
    headers: createHeaders(req, parsedBody !== undefined),
    signal: disconnected.signal,
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    if (parsedBody === undefined) {
      init.body = req;
      // Node fetch requires this flag when a request body is a stream.
      init.duplex = "half";
    } else {
      init.body = isFetchRequestBody(parsedBody) ? parsedBody : JSON.stringify(parsedBody);
    }
  }

  return new globalThis.Request(url, init);
};

export const sendResponse = async function sendResponse(
  res: Response,
  response: globalThis.Response,
): Promise<void> {
  res.status(response.status);

  for (const [key, value] of response.headers) {
    res.setHeader(key, value);
  }

  res.send(Buffer.from(await response.arrayBuffer()));
};
