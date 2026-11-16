import {
  createFileRoute,
  Navigate,
  Outlet,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { OfflineNotice } from "@/components/layout/offline-notice";
import { useAuth } from "@/hooks/use-auth";
import { syncCatalogInBackground } from "@/lib/offline-catalog";
import {
  syncCustomersInBackground,
  syncDefaultSellerName,
  syncPaymentTerms,
} from "@/lib/offline-customers";
import { syncPendingData } from "@/lib/offline-queue";
import { syncOrdersInBackground } from "@/lib/offline-orders";
import { preloadAllRoutes } from "@/lib/preload-routes";

function syncEverythingInBackground() {
  syncCatalogInBackground();
  syncCustomersInBackground();
  syncDefaultSellerName();
  syncPaymentTerms();
  syncPendingData()
    .then((result) =>
      // Pedido/cliente enviado agora: atualiza a cópia local sem esperar.
      syncOrdersInBackground(result.syncedOrders > 0 || result.syncedCustomers > 0)
    )
    .catch(() => syncOrdersInBackground());
}

export const Route = createFileRoute("/_authenticated")({
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const needsInternet =
    pathname.startsWith("/configuracoes") || pathname.startsWith("/vendedores");

  useEffect(() => {
    if (!user) return;
    // Baixa catálogo, clientes e vendedor padrão para uso offline assim que
    // o app abre, e envia qualquer pedido/cliente pendente. Repete sempre
    // que a conexão voltar, e a cada 2 minutos enquanto o app está aberto.
    syncEverythingInBackground();
    // Baixa o código de todas as telas (uma vez por abertura do app), para
    // poderem abrir offline mesmo que ainda não tenham sido visitadas.
    const warmTimer = setTimeout(() => {
      preloadAllRoutes(router).catch(() => {});
    }, 3000);
    const onOnline = () => {
      syncEverythingInBackground();
      preloadAllRoutes(router).catch(() => {});
    };
    window.addEventListener("online", onOnline);
    const interval = setInterval(syncEverythingInBackground, 120_000);
    return () => {
      window.removeEventListener("online", onOnline);
      clearInterval(interval);
      clearTimeout(warmTimer);
    };
  }, [user, router]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth" />;
  }

  return (
    <AppShell>
      {needsInternet && <OfflineNotice />}
      <Outlet />
    </AppShell>
  );
}
