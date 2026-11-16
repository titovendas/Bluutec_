import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  // networkMode "always": as telas leem dados guardados no aparelho, então a
  // consulta não pode ficar "pausada" só porque o aparelho está sem internet.
  // Sem internet, falhas de chamadas ao servidor aparecem na hora (sem
  // ficar tentando de novo).
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        retry: (failureCount) =>
          typeof navigator !== "undefined" && !navigator.onLine ? false : failureCount < 2,
      },
      mutations: { networkMode: "always" },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  return router;
};
