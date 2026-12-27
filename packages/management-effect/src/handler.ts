import * as Effect from "effect/Effect";
import { Headers, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Option from "effect/Option";

import { ManagementTransportError } from "./errors.js";
import type { ManagementEffectOptions } from "./options.js";
import { createEffectSurface } from "./surface.js";

/**
 * A URL resolves a path such as `/health/../jobs`. The router and the middleware of the host already
 * decided with the original path whether the client can send this request.
 */
const isOriginalPath = (requestUrl: string, pathname: string): boolean =>
  !requestUrl.startsWith("/") || requestUrl.split(/[?#]/u, 1)[0] === pathname;

/** `toURL` also accepts credentials, a path or a query in the header. */
const isHost = (header: string): boolean => {
  const url = URL.parse(`http://${header}`);

  return url?.href === `${url?.origin}/`;
};

/** Without a `Host` header, `toURL` uses `localhost`, but a web `Request` has the host in its URL. */
const readUrl = (request: HttpServerRequest.HttpServerRequest): Option.Option<URL> => {
  const { host } = request.headers;

  if (host !== undefined) {
    return isHost(host) ? HttpServerRequest.toURL(request) : Option.none();
  }

  return HttpServerRequest.toURL(
    request.source instanceof Request
      ? request.modify({
          headers: Headers.set(request.headers, "host", new URL(request.source.url).host),
        })
      : request,
  );
};

/**
 * Creates an Effect that answers one request of the Management API.
 *
 * Provide `HttpServerRequest`, a `Scope` and the services of your hooks for each request. The Effect
 * does not authenticate requests.
 *
 * @template R - Services that the hooks use.
 */
export const createManagementEffectHandler = function createManagementEffectHandler<R = never>(
  options: ManagementEffectOptions<R>,
) {
  const handle = createEffectSurface(options);

  return Effect.gen(function* managementRequest() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = readUrl(request);

    if (Option.isNone(url)) {
      return HttpServerResponse.jsonUnsafe({ error: "Invalid request URL" }, { status: 400 });
    }

    const { href, pathname } = url.value;

    if (!isOriginalPath(request.url, pathname)) {
      return HttpServerResponse.empty({ status: 404 });
    }

    const original = yield* HttpServerRequest.toWeb(request);

    // `toWeb` can return the original request, without the changes of the host middleware.
    const web = yield* Effect.try({
      try: () => new Request(new Request(href, original), { headers: request.headers }),
      catch: (cause) => new ManagementTransportError({ cause }),
    });

    const response = yield* handle(web);

    return response
      ? HttpServerResponse.fromWeb(response)
      : HttpServerResponse.empty({ status: 404 });
  }).pipe(Effect.interruptible);
};
