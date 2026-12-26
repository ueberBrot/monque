import { QueryCache, QueryClient } from "@tanstack/react-query";

import { isAccessError } from "./management-errors.js";

const createDashboardQueryClient = (): QueryClient =>
  new QueryClient({
    queryCache: new QueryCache({
      // Otherwise the page shows the loaded data again if the next refresh fails for another reason.
      onError: (error, query) => {
        if (isAccessError(error)) {
          // oxlint-disable-next-line sonarjs/no-undefined-assignment -- TanStack Query has no data only if it is undefined.
          query.setState({ data: undefined });
        }
      },
    }),
    defaultOptions: {
      mutations: {
        networkMode: "always",
        retry: false,
      },
      queries: {
        refetchOnWindowFocus: false,
        retry: false,
        staleTime: 1000,
      },
    },
  });

export { createDashboardQueryClient };
