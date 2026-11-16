import { WifiOff } from "lucide-react";
import { useOnline } from "@/hooks/use-online";

/** Aviso para telas que só funcionam com internet (Configurações etc.). */
export function OfflineNotice() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="mb-4 flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
      <p>
        <strong>Sem internet.</strong> Esta tela precisa de conexão para carregar
        e salvar. Clientes, catálogo e pedidos continuam funcionando offline.
      </p>
    </div>
  );
}
