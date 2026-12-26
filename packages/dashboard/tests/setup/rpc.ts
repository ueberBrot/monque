import { COMMON_ERROR_STATUSES } from "@orpc/client";
import { z } from "zod";

/** Native RPC wire fixtures; no Management implementation is imported into UI tests. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Tests send valid and invalid response bodies.
export const rpcResponse = (body: unknown, init?: ResponseInit): Response => {
  const status = init?.status ?? 200;
  const error = z.object({ error: z.string() }).safeParse(body);

  const json =
    status >= 400 && error.success
      ? {
          defined: false,
          code:
            Object.entries(COMMON_ERROR_STATUSES).find(([, value]) => value === status)?.[0] ??
            "INTERNAL_SERVER_ERROR",
          message: error.data.error,
          data: body,
        }
      : body;

  return Response.json({ json }, init);
};

export const rpcInput = async (request: Request) => {
  const text = await request.clone().text();

  if (text === "") {
    return null;
  }

  return z
    .object({
      json: z
        .object({
          params: z.object({ id: z.string() }).optional(),
          name: z.string().optional(),
          view: z.string().optional(),
        })
        .loose()
        .optional(),
    })
    .parse(JSON.parse(text)).json;
};

/** Answers each path from `answers`, or with its status in `failures`, which a test can change later. */
export const createRpcFetch =
  (answers: ReadonlyMap<string, object>, failures: Record<string, number> = {}): typeof fetch =>
  async (input, init) => {
    const { pathname } = new URL(new Request(input, init).url);
    const status = failures[pathname];

    return await Promise.resolve(
      status === undefined
        ? rpcResponse(answers.get(pathname))
        : rpcResponse({ error: `Failed with ${status}` }, { status }),
    );
  };
