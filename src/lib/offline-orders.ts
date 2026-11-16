import { get, set } from "idb-keyval";
import { listOrders, listRecentOrdersFull } from "@/lib/sales.functions";

// Cópia local dos pedidos já salvos no servidor, para a lista e os detalhes
// (PDF, TXT, planilha da fábrica) funcionarem sem internet.
const LIST_KEY = "fv:orders:list:v1";
const FULL_KEY = "fv:orders:full:v1";
const SYNCED_AT_KEY = "fv:orders:syncedAt";
const MIN_INTERVAL_MS = 5 * 60 * 1000;
const RECENT_LIMIT = 80;

let inFlight: Promise<void> | null = null;

/** Baixa a lista e os itens dos pedidos mais recentes. No máximo a cada
 * 5 minutos, salvo se `force` for true. */
export async function syncOrders(force = false): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    if (!force) {
      const at = await get<string>(SYNCED_AT_KEY);
      if (at && Date.now() - new Date(at).getTime() < MIN_INTERVAL_MS) return;
    }
    const [list, full] = await Promise.all([
      listOrders(),
      listRecentOrdersFull({ data: { limit: RECENT_LIMIT } }),
    ]);
    const map: Record<string, { order: any; items: any[] }> = {};
    for (const entry of full as any[]) map[entry.order.id] = entry;
    await set(LIST_KEY, list);
    await set(FULL_KEY, map);
    await set(SYNCED_AT_KEY, new Date().toISOString());
  })();
  try {
    await inFlight;
  } finally {
    inFlight = null;
  }
}

export function syncOrdersInBackground(force = false) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  syncOrders(force).catch(() => {});
}

export async function getCachedOrdersList(): Promise<any[]> {
  return (await get<any[]>(LIST_KEY)) ?? [];
}

export async function saveCachedOrdersList(list: any[]) {
  try {
    await set(LIST_KEY, list);
  } catch {
    /* sem espaço ou modo privado: só perde a cópia offline */
  }
}

export async function getCachedOrder(id: string): Promise<{ order: any; items: any[] } | null> {
  const map = await get<Record<string, { order: any; items: any[] }>>(FULL_KEY);
  return map?.[id] ?? null;
}

export async function saveCachedOrder(id: string, entry: { order: any; items: any[] }) {
  try {
    const map = (await get<Record<string, { order: any; items: any[] }>>(FULL_KEY)) ?? {};
    map[id] = entry;
    await set(FULL_KEY, map);
  } catch {
    /* sem espaço ou modo privado: só perde a cópia offline */
  }
}
