// Baixa, em segundo plano e com internet, o código de TODAS as telas do app.
// Cada tela é um arquivo separado que só era guardado no aparelho depois da
// primeira vez que a tela era aberta; assim, num aparelho novo, só o
// dashboard abria sem internet. O service worker guarda o que for baixado.

const PLACEHOLDER_ID = "00000000-0000-0000-0000-000000000000";

export const PRELOAD_ROUTES: Array<{ to: string; params?: Record<string, string> }> = [
  { to: "/" },
  { to: "/auth" },
  { to: "/clientes" },
  { to: "/pedidos" },
  { to: "/pedidos/novo" },
  { to: "/pedidos/$id", params: { id: PLACEHOLDER_ID } },
  { to: "/pedidos/$id/editar", params: { id: PLACEHOLDER_ID } },
  { to: "/vendedores" },
  { to: "/configuracoes" },
  { to: "/configuracoes/tabela-precos" },
  { to: "/configuracoes/impostos" },
  { to: "/configuracoes/prazos-pagamento" },
  { to: "/configuracoes/planilha-fabrica" },
];

let warmed = false;

export async function preloadAllRoutes(router: { preloadRoute: (opts: any) => Promise<unknown> }) {
  if (warmed) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  warmed = true;
  for (const route of PRELOAD_ROUTES) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      warmed = false; // caiu a conexão no meio: tenta de novo depois
      return;
    }
    try {
      await router.preloadRoute(route);
    } catch {
      /* uma tela que falhar não impede as demais */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
