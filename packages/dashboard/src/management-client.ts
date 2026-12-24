import type { ManagementContract } from "@monque/management/contract";
import { createORPCClient, ResponseError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterContractClient } from "@orpc/contract";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { z } from "zod";

import type { DashboardRuntimeConfig } from "./runtime-config.js";

type DashboardManagementClient = RouterContractClient<ManagementContract>;

type DashboardManagementORPC = ReturnType<
  typeof createTanstackQueryUtils<DashboardManagementClient>
>;

interface DashboardManagementApi {
  readonly client: DashboardManagementClient;
  readonly orpc: DashboardManagementORPC;
}

type CreateDashboardManagementClientOptions = Pick<DashboardRuntimeConfig, "apiBaseUrl"> & {
  readonly fetch?: typeof fetch;
  readonly origin?: string;
};

const HostErrorSchema = z.object({ error: z.string() });

const createDashboardManagementApi = (
  options: CreateDashboardManagementClientOptions,
): DashboardManagementApi => {
  const url = new URL(options.apiBaseUrl, options.origin ?? window.location.origin);
  url.pathname = `${url.pathname.replace(/\/$/u, "")}/rpc`;
  const fetchImplementation = options.fetch ?? globalThis.fetch.bind(globalThis);

  const link = new RPCLink({
    origin: url.origin,
    url: `/${url.pathname.slice(1)}${url.search}`,
    fetch: async (requestUrl, init) => {
      const response = await fetchImplementation(requestUrl, {
        ...init,
        credentials: "include",
      });

      // Host authentication middleware may reject before the RPC handler is reached.
      if (
        !response.ok &&
        response.headers.get("content-type")?.includes("application/json") === true
      ) {
        const body: unknown = await response
          .clone()
          .json()
          .catch(() => null);

        const { data } = HostErrorSchema.safeParse(body);

        if (data || body === null) {
          throw new ResponseError({
            message: data?.error,
            response: {
              status: response.status,
              headers: Object.fromEntries(response.headers),
              body,
            },
          });
        }
      }

      return response;
    },
  });

  const client = createORPCClient<DashboardManagementClient>(link);
  const orpc = createTanstackQueryUtils(client);

  return { client, orpc };
};

export { createDashboardManagementApi, type DashboardManagementApi };
