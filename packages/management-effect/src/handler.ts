/* This adapter exposes effect/http types so hosts can mount its routes. */
// @effect-diagnostics apiStabilityLeak:off unstableApiUsage:off
import { generateManagementOpenApiDocument } from "@monque/management";
import type { ManagementOpenApiContext } from "@monque/management";
import * as Effect from "effect/Effect";
import { Headers, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Option from "effect/Option";

import { ManagementTransportError } from "./errors.js";
import { normalizeBasePath } from "./options.js";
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

const isBelow = (basePath: string | undefined, pathname: string): boolean =>
  basePath === undefined || pathname === basePath || pathname.startsWith(`${basePath}/`);

/**
 * Creates an Effect that answers one request of the Management API.
 *
 * Provide `HttpServerRequest`, a `Scope` and the services of your hooks for each request. The Effect
 * does not authenticate requests.
 */
export const createManagementEffectHandler = function createManagementEffectHandler<
  TContext = unknown,
  R = never,
  E = never,
>(options: ManagementEffectOptions<TContext, R, E>) {
  const basePath = normalizeBasePath(options.basePath);
  const surface = createEffectSurface(options);

  const discovery =
    options.openApi === false ? undefined : (options.openApi?.path ?? "/openapi.json");

  return Effect.gen(function* managementRequest() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = readUrl(request);

    if (Option.isNone(url)) {
      return HttpServerResponse.jsonUnsafe({ error: "Invalid request URL" }, { status: 400 });
    }

    const effectiveUrl = url.value;
    const { pathname } = effectiveUrl;

    if (!isOriginalPath(request.url, pathname) || !isBelow(basePath, pathname)) {
      return HttpServerResponse.empty({ status: 404 });
    }

    if (discovery !== undefined && pathname === `${basePath ?? ""}${discovery}`) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return HttpServerResponse.empty({ status: 405, headers: { allow: "GET, HEAD" } });
      }

      const document = yield* Effect.tryPromise({
        try: generateManagementOpenApiDocument,
        catch: (cause) => new ManagementTransportError({ cause }),
      });

      const serverUrl = options.openApi === false ? undefined : options.openApi?.serverUrl;

      return HttpServerResponse.jsonUnsafe({
        ...document,
        servers: [{ url: serverUrl ?? basePath ?? "/" }],
      });
    }

    const original = yield* HttpServerRequest.toWeb(request);

    const managementContext =
      options.context === undefined ? undefined : yield* options.context(request);

    const rpcPrefix = `${basePath ?? ""}/rpc` as const;
    const rpc = pathname === rpcPrefix || pathname.startsWith(`${rpcPrefix}/`);

    // `toWeb` can return the original request, without the changes of the host middleware.
    const web = yield* Effect.try({
      try: () =>
        new Request(new Request(effectiveUrl.href, original), { headers: request.headers }),
      catch: (cause) => new ManagementTransportError({ cause }),
    });

    const transportContext: ManagementOpenApiContext<TContext> = {};

    if (managementContext !== undefined) {
      transportContext.managementContext = managementContext;
    }

    const response = yield* rpc
      ? surface.handle("rpcHandler", web, { prefix: rpcPrefix, context: transportContext })
      : surface.handle("openApiHandler", web, { prefix: basePath, context: transportContext });

    return response
      ? HttpServerResponse.fromWeb(response)
      : HttpServerResponse.empty({ status: 404 });
  }).pipe(Effect.interruptible);
};
