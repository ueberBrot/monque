import type { IncomingMessage, ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";
import type { Connect } from "vite";

const MANAGEMENT_MOUNT_PATH = "/api";

type ManagementRequestHandler = (request: Request) => Promise<Response | undefined>;

type ManagementMiddleware = (
  request: IncomingMessage,
  response: ServerResponse,
  next: Connect.NextFunction,
) => Promise<void>;

const createFetchRequest = async (request: IncomingMessage): Promise<Request> => {
  const headers = new Headers();

  for (const [name, value = []] of Object.entries(request.headers)) {
    for (const entry of [value].flat()) {
      headers.append(name, entry);
    }
  }

  const requestInit: RequestInit = { method: request.method ?? "GET", headers };

  if (requestInit.method !== "GET" && requestInit.method !== "HEAD") {
    const body = await buffer(request);

    if (body.length > 0) {
      requestInit.body = body;
    }
  }

  return new Request(
    `http://${request.headers.host ?? "localhost"}${MANAGEMENT_MOUNT_PATH}${request.url ?? "/"}`,
    requestInit,
  );
};

const sendResponse = async (
  request: IncomingMessage,
  response: ServerResponse,
  result: Response,
): Promise<void> => {
  const body = request.method === "HEAD" ? undefined : Buffer.from(await result.arrayBuffer());
  response.statusCode = result.status;

  for (const [name, value] of result.headers) {
    response.appendHeader(name, value);
  }

  response.end(body);
};

/** Adapts a mounted Management handler to Vite's Connect middleware. */
const createManagementMiddleware =
  (handle: ManagementRequestHandler): ManagementMiddleware =>
  async (request, response, next) => {
    try {
      const result = await handle(await createFetchRequest(request));

      if (result) {
        await sendResponse(request, response, result);

        return;
      }
    } catch (error) {
      next(error);

      return;
    }

    next();
  };

export { createManagementMiddleware, MANAGEMENT_MOUNT_PATH };
