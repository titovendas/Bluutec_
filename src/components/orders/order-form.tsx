import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Search, Trash2, ArrowLeft, Minus, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Combobox } from "@/components/ui/combobox";
import { ProductImage } from "@/components/products/product-image";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { searchCatalog } from "@/lib/offline-catalog";
import { formatCurrency, formatCurrency3 } from "@/lib/sales-formatters";
import {
  PRICE_TABLES,
  catalogTablePrice,
  computeNetUnitPrice,
  type PriceTable,
} from "@/lib/price-tables";
import { getPaymentTermsOfflineAware } from "@/lib/offline-customers";
import { listTaxRatesByUf } from "@/lib/sales.functions";

/** Mostra sempre com 2 casas decimais e vírgula (padrão BR), ex: 4,80. */
function formatDecimalInput(value: number) {
  if (Number.isNaN(value)) return "0,00";
  return value.toFixed(2).replace(".", ",");
}

/** Converte o texto digitado (aceita vírgula ou ponto) de volta em número. */
function parseDecimalInput(text: string) {
  const normalized = text.replace(/[^\d,.-]/g, "").replace(",", ".");
  const value = parseFloat(normalized);
  return Number.isNaN(value) ? 0 : value;
}

/** 21.3499999 -> "21,35" (sem casas sobrando). */
function fmtPct(n: number) {
  return Number(n ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

/** A Bluutec só vende em embalagem fechada — arredonda pra cima pro
 * múltiplo mais próximo da embalagem do produto (nunca abaixo de uma
 * embalagem). Produto sem embalagem cadastrada não tem restrição. */
function roundToPackage(qty: number, packageQty?: number | null) {
  const q = Math.max(1, Math.round(qty) || 0);
  if (!packageQty || packageQty <= 1) return q;
  const packages = Math.max(1, Math.round(q / packageQty));
  return packages * packageQty;
}

export type FormItem = {
  catalog_product_id: string;
  code: string;
  description: string;
  image_url: string | null;
  quantity: number;
  package_qty: number | null;
  table_price: number;
  discount_percent: number;
  ipi_percent: number;
  st_percent: number;
};

type Props = {
  customers: any[];
  customerId: string;
  setCustomerId: (v: string) => void;
  priceTable: PriceTable;
  setPriceTable: (v: PriceTable) => void;
  /** Na edição de um orçamento a política vem gravada e travada. */
  priceTableLocked?: boolean;
  onUnlockPriceTable?: () => void;
  paymentTerm: string;
  setPaymentTerm: (v: string) => void;
  cashDiscountPercent: number;
  setCashDiscountPercent: (v: number) => void;
  pickupDiscountPercent: number;
  setPickupDiscountPercent: (v: number) => void;
  notes: string;
  setNotes: (v: string) => void;
  items: FormItem[];
  setItems: React.Dispatch<React.SetStateAction<FormItem[]>>;
};

export function OrderForm({
  customers,
  customerId,
  setCustomerId,
  priceTable,
  setPriceTable,
  priceTableLocked = false,
  onUnlockPriceTable,
  paymentTerm,
  setPaymentTerm,
  cashDiscountPercent,
  setCashDiscountPercent,
  pickupDiscountPercent,
  setPickupDiscountPercent,
  notes,
  setNotes,
  items,
  setItems,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<any | null>(null);
  const [removeIndex, setRemoveIndex] = useState<number | null>(null);
  const [selectedQty, setSelectedQty] = useState(1);

  const { data: catalogResult, isLoading: catalogLoading } = useQuery({
    queryKey: ["catalog", search],
    queryFn: () => searchCatalog(search),
    enabled: pickerOpen,
  });
  const catalog = catalogResult?.items ?? [];
  const catalogFromCache = catalogResult?.fromCache ?? false;

  const { data: paymentTerms = [] } = useQuery({
    queryKey: ["payment-terms"],
    queryFn: () => getPaymentTermsOfflineAware(),
  });

  const customerOptions = useMemo(
    () =>
      customers.map((c) => ({
        value: c.id,
        label: c.name,
        sublabel: c.document || c.city || undefined,
      })),
    [customers]
  );

  const paymentTermOptions = useMemo(
    () => paymentTerms.map((t) => ({ value: t.label, label: t.label })),
    [paymentTerms]
  );

  // Impostos (IPI/ST) variam por estado — assim que o cliente é
  // selecionado, busca os impostos configurados pra esse estado e já
  // aplica em todos os itens do pedido.
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId),
    [customers, customerId]
  );
  const customerUf: string = selectedCustomer?.state || "";
  // Construtora: ST não é destacado no pedido, segundo a legislação atual.
  const isConstrutora = selectedCustomer?.customer_type === "construtora";

  const { data: taxRates = [] } = useQuery({
    queryKey: ["tax-rates-for-order", customerUf],
    queryFn: () => listTaxRatesByUf({ data: { uf: customerUf } }),
    enabled: !!customerUf,
  });
  const taxRateByCode = useMemo(() => {
    const map = new Map<string, { ipi_percent: number; st_percent: number }>();
    for (const r of taxRates as any[]) {
      map.set(r.code, { ipi_percent: Number(r.ipi_percent), st_percent: Number(r.st_percent) });
    }
    return map;
  }, [taxRates]);

  /** Resolve o IPI/ST de um código: busca o imposto do estado do cliente
   * e, se o cliente for construtora, zera o ST (o IPI continua normal). */
  const resolveTax = (code: string, fallback: { ipi_percent: number; st_percent: number }) => {
    const rate = taxRateByCode.get(code);
    const ipi_percent = rate ? rate.ipi_percent : fallback.ipi_percent;
    const st_percent = isConstrutora ? 0 : rate ? rate.st_percent : fallback.st_percent;
    return { ipi_percent, st_percent };
  };

  // Se o cliente mudar (estado e/ou classificação varejo/construtora)
  // com itens já no pedido, recalcula o IPI/ST de cada item.
  useEffect(() => {
    if (!customerId) return;
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        ...resolveTax(item.code, { ipi_percent: item.ipi_percent, st_percent: item.st_percent }),
      }))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId, customerUf, isConstrutora, taxRateByCode]);

  /** Preço líquido final de um item, com política + desconto do item +
   * os dois descontos do pedido já aplicados em cadeia. */
  const netUnitPrice = (item: FormItem) =>
    computeNetUnitPrice(
      item.table_price,
      priceTable,
      item.discount_percent,
      cashDiscountPercent,
      pickupDiscountPercent
    );

  // Nenhum produto da tabela atual tem IPI — a coluna só aparece se algum
  // item do pedido tiver IPI, pra o total nunca esconder imposto.
  const showIpi = items.some((i) => i.ipi_percent > 0);

  const totals = useMemo(() => {
    const subtotal = items.reduce(
      (s, i) => s + i.quantity * netUnitPrice(i),
      0
    );
    const ipi = items.reduce((s, i) => {
      const unit = netUnitPrice(i);
      return s + (i.quantity * unit * i.ipi_percent) / 100;
    }, 0);
    const st = items.reduce((s, i) => {
      const unit = netUnitPrice(i);
      return s + (i.quantity * unit * i.st_percent) / 100;
    }, 0);
    return { subtotal, ipi, st, total: subtotal + ipi + st };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, priceTable, cashDiscountPercent, pickupDiscountPercent]);

  const addProduct = (product: any, quantity: number) => {
    const tax = resolveTax(product.code, {
      ipi_percent: Number(product.ipi_percent ?? 0),
      st_percent: Number(product.st_percent ?? 0),
    });
    setItems((prev) => {
      const existing = prev.find((i) => i.catalog_product_id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.catalog_product_id === product.id
            ? { ...i, quantity: i.quantity + quantity }
            : i
        );
      }
      return [
        ...prev,
        {
          catalog_product_id: product.id,
          code: product.code,
          description: product.description,
          image_url: product.image_url ?? null,
          quantity,
          package_qty: product.package_qty ?? null,
          table_price: catalogTablePrice(product),
          discount_percent: 0,
          // Usa o imposto cadastrado para o estado do cliente (ou o valor
          // do produto, se esse estado não tiver nada configurado); ST
          // sempre zerado para clientes construtora.
          ipi_percent: tax.ipi_percent,
          st_percent: tax.st_percent,
        },
      ];
    });
  };

  const handlePickProduct = (product: any) => {
    setSelectedProduct(product);
    setSelectedQty(product.package_qty && product.package_qty > 0 ? product.package_qty : 1);
  };

  const handleConfirmAdd = () => {
    if (!selectedProduct) return;
    const quantityToAdd = roundToPackage(selectedQty, selectedProduct.package_qty);
    // Item repetido: não cria outra linha, soma na que já existe — e avisa.
    const existingIndex = items.findIndex(
      (i) => i.catalog_product_id === selectedProduct.id
    );
    if (existingIndex >= 0) {
      const total = items[existingIndex]!.quantity + quantityToAdd;
      toast.warning(
        `Item repetido: o ${selectedProduct.code} já estava no orçamento (Item ${existingIndex + 1}). A quantidade foi somada e agora é ${total}.`
      );
    }
    addProduct(selectedProduct, quantityToAdd);
    setSelectedProduct(null);
    setSelectedQty(1);
    setSearch("");
    setPickerOpen(false);
  };

  // Se o produto escolhido já está no orçamento, mostra aviso antes de somar.
  const selectedExistingIndex = selectedProduct
    ? items.findIndex((i) => i.catalog_product_id === selectedProduct.id)
    : -1;

  const closePicker = () => {
    setPickerOpen(false);
    setSelectedProduct(null);
    setSelectedQty(1);
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 rounded-md border p-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="grid min-w-0 gap-2">
          <Label>Cliente *</Label>
          <Combobox
            options={customerOptions}
            value={customerId}
            onValueChange={setCustomerId}
            placeholder="Selecione o cliente"
            searchPlaceholder="Buscar por nome ou CNPJ..."
            emptyText="Nenhum cliente encontrado."
          />
          {isConstrutora && (
            <p className="text-xs text-blue-700">
              Cliente construtora — ST não será destacado no pedido.
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <Label>Política comercial *</Label>
          <Select
            value={priceTable}
            onValueChange={(v) => setPriceTable(v as PriceTable)}
            disabled={priceTableLocked}
          >
            <SelectTrigger>
              <SelectValue placeholder="Escolha a política" />
            </SelectTrigger>
            <SelectContent>
              {PRICE_TABLES.map((t) => (
                <SelectItem key={t.value} value={t.value}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {priceTableLocked && (
            <p className="text-xs text-muted-foreground">
              Definida na criação do orçamento.{" "}
              {onUnlockPriceTable && (
                <button
                  type="button"
                  onClick={onUnlockPriceTable}
                  className="font-medium text-primary underline underline-offset-2"
                >
                  Alterar política
                </button>
              )}
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <Label>Condição de pagamento</Label>
          <Combobox
            options={paymentTermOptions}
            value={paymentTerm}
            onValueChange={setPaymentTerm}
            placeholder="Selecione"
            searchPlaceholder="Buscar prazo..."
            matchFrom="start"
            emptyText="Nenhum prazo cadastrado. Cadastre em Configurações."
          />
        </div>
        <div className="grid gap-2">
          <Label>Desconto à vista (%)</Label>
          <Input
            type="text"
            inputMode="decimal"
            value={formatDecimalInput(cashDiscountPercent)}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              setCashDiscountPercent(parseDecimalInput(e.target.value))
            }
          />
          <p className="text-xs text-muted-foreground">
            Aplica sobre todos os itens do pedido.
          </p>
        </div>
        <div className="grid gap-2">
          <Label>Desconto retirada (%)</Label>
          <Input
            type="text"
            inputMode="decimal"
            value={formatDecimalInput(pickupDiscountPercent)}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              setPickupDiscountPercent(parseDecimalInput(e.target.value))
            }
          />
          <p className="text-xs text-muted-foreground">
            Aplica sobre todos os itens do pedido.
          </p>
        </div>
      </div>

      <div className="space-y-4 rounded-md border p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Itens do pedido</h2>
          <Button type="button" variant="outline" size="sm" onClick={() => setPickerOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> Adicionar produto
          </Button>
        </div>

        <div className="hidden overflow-x-auto sm:block">
          <Table className="w-full table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-8 px-1 text-center">Item</TableHead>
                <TableHead className="w-12 px-2">Foto</TableHead>
                <TableHead className="w-[84px] px-2">Código</TableHead>
                <TableHead className="px-2">Descrição</TableHead>
                <TableHead className="w-[76px] px-2">Qtd</TableHead>
                <TableHead className="w-[64px] px-2 text-xs">Tabela</TableHead>
                <TableHead className="w-[72px] px-2">Desc. (%)</TableHead>
                <TableHead className="w-[80px] px-2 text-right">Unit. líq.</TableHead>
                {showIpi && <TableHead className="w-[84px] px-2 text-right">IPI</TableHead>}
                <TableHead className="w-[72px] px-2 text-right">ST</TableHead>
                <TableHead className="w-[88px] px-2 text-right">Unit. c/ imp.</TableHead>
                <TableHead className="w-[96px] px-2 text-right">Total</TableHead>
                <TableHead className="w-9 px-1"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={showIpi ? 13 : 12} className="h-24 text-center text-muted-foreground">
                    Nenhum produto adicionado.
                  </TableCell>
                </TableRow>
              ) : (
                items.map((item, index) => {
                  const unit = netUnitPrice(item);
                  const base = item.quantity * unit;
                  const ipi = (base * item.ipi_percent) / 100;
                  const st = (base * item.st_percent) / 100;
                  const unitWithTaxes = unit * (1 + (item.ipi_percent + item.st_percent) / 100);
                  return (
                    <TableRow key={item.catalog_product_id}>
                      <TableCell className="px-1 text-center text-xs font-medium text-muted-foreground">
                        {index + 1}
                      </TableCell>
                      <TableCell className="px-2">
                        <ProductImage
                          src={item.image_url}
                          alt={item.description}
                          className="h-9 w-9"
                        />
                      </TableCell>
                      <TableCell className="px-2 font-mono text-xs">{item.code}</TableCell>
                      <TableCell className="px-2 text-sm leading-snug">
                        {item.description}
                      </TableCell>
                      <TableCell className="px-2">
                        <Input
                          type="number"
                          min={item.package_qty || 1}
                          step={item.package_qty || 1}
                          value={item.quantity}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((i, idx) =>
                                idx === index
                                  ? { ...i, quantity: parseInt(e.target.value) || 1 }
                                  : i
                              )
                            )
                          }
                          onBlur={() =>
                            setItems((prev) =>
                              prev.map((i, idx) =>
                                idx === index
                                  ? { ...i, quantity: roundToPackage(i.quantity, i.package_qty) }
                                  : i
                              )
                            )
                          }
                          className="h-8 px-2 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                        {!!item.package_qty && item.package_qty > 1 && (
                          <p className="mt-0.5 text-[10px] text-muted-foreground">
                            cx {item.package_qty}un
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="px-2 text-xs text-muted-foreground">
                        {formatCurrency(item.table_price)}
                      </TableCell>
                      <TableCell className="px-2">
                        <Input
                          type="text"
                          inputMode="decimal"
                          value={formatDecimalInput(item.discount_percent)}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((i, idx) =>
                                idx === index
                                  ? {
                                      ...i,
                                      discount_percent: parseDecimalInput(
                                        e.target.value
                                      ),
                                    }
                                  : i
                              )
                            )
                          }
                          className="h-8 px-2"
                        />
                      </TableCell>
                      <TableCell className="px-2 text-right text-sm">
                        {formatCurrency3(unit)}
                      </TableCell>
                      {showIpi && (
                        <TableCell className="px-2 text-right text-sm">
                          {formatCurrency(ipi)}
                          <span className="block text-[10px] text-muted-foreground">
                            {fmtPct(item.ipi_percent)}%
                          </span>
                        </TableCell>
                      )}
                      <TableCell className="px-2 text-right text-xs">
                        {formatCurrency(st)}
                        <span className="block text-[10px] text-muted-foreground">
                          {fmtPct(item.st_percent)}%
                        </span>
                      </TableCell>
                      <TableCell className="px-2 text-right">
                        {/* Único valor em destaque da linha: negrito, azul escuro e fundo azul claro */}
                        <span className="inline-block rounded-md bg-sky-100 px-2 py-1 text-base font-bold text-[#0a4a6e]">
                          {formatCurrency3(unitWithTaxes)}
                        </span>
                      </TableCell>
                      <TableCell className="px-2 text-right text-sm">
                        {formatCurrency(base + ipi + st)}
                      </TableCell>
                      <TableCell className="px-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => setRemoveIndex(index)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        {/* Versão em cards para telas estreitas (celular) */}
        <div className="space-y-3 sm:hidden">
          {items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Nenhum produto adicionado.
            </p>
          ) : (
            items.map((item, index) => {
              const unit = netUnitPrice(item);
              const base = item.quantity * unit;
              const ipi = (base * item.ipi_percent) / 100;
              const st = (base * item.st_percent) / 100;
              return (
                <div
                  key={item.catalog_product_id}
                  className="space-y-3 rounded-md border p-3"
                >
                  <div className="flex items-start gap-3">
                    <ProductImage
                      src={item.image_url}
                      alt={item.description}
                      className="h-12 w-12 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-xs text-muted-foreground">
                        Item {index + 1} · {item.code}
                      </p>
                      <p className="text-sm font-medium leading-snug">
                        {item.description}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Tabela {formatCurrency(item.table_price)}
                        {!!item.package_qty && item.package_qty > 1 && (
                          <> · cx {item.package_qty}un</>
                        )}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0"
                      onClick={() => setRemoveIndex(index)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="grid gap-1">
                      <Label className="text-xs text-muted-foreground">Qtd</Label>
                      <Input
                        type="number"
                        min={item.package_qty || 1}
                        step={item.package_qty || 1}
                        value={item.quantity}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((i, idx) =>
                              idx === index
                                ? { ...i, quantity: parseInt(e.target.value) || 1 }
                                : i
                            )
                          )
                        }
                        onBlur={() =>
                          setItems((prev) =>
                            prev.map((i, idx) =>
                              idx === index
                                ? { ...i, quantity: roundToPackage(i.quantity, i.package_qty) }
                                : i
                            )
                          )
                        }
                        className="[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                    </div>
                    <div className="grid gap-1">
                      <Label className="text-xs text-muted-foreground">
                        Desc. item (%)
                      </Label>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={formatDecimalInput(item.discount_percent)}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((i, idx) =>
                              idx === index
                                ? {
                                    ...i,
                                    discount_percent: parseDecimalInput(
                                      e.target.value
                                    ),
                                  }
                                : i
                            )
                          )
                        }
                      />
                    </div>
                    <div className="grid gap-1">
                      <Label className="text-xs text-muted-foreground">
                        Unit. líquido
                      </Label>
                      <p className="flex h-10 items-center text-sm">
                        {formatCurrency3(unit)}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 border-t pt-2 text-sm">
                    {showIpi && (
                      <div>
                        <p className="text-xs text-muted-foreground">
                          IPI ({fmtPct(item.ipi_percent)}%)
                        </p>
                        <p>{formatCurrency(ipi)}</p>
                      </div>
                    )}
                    <div>
                      <p className="text-xs text-muted-foreground">
                        ST ({fmtPct(item.st_percent)}%)
                      </p>
                      <p>{formatCurrency(st)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Unit. c/ imp.</p>
                      <p className="inline-block rounded-md bg-sky-100 px-2 py-0.5 text-base font-bold text-[#0a4a6e]">
                        {formatCurrency3(unit * (1 + (item.ipi_percent + item.st_percent) / 100))}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-muted-foreground">Total</p>
                      <p>{formatCurrency(base + ipi + st)}</p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex justify-end border-t pt-4">
          <div className="w-full max-w-xs space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Subtotal</span>
              <span>{formatCurrency(totals.subtotal)}</span>
            </div>
            {showIpi && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">IPI</span>
                <span>{formatCurrency(totals.ipi)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">ST (valor aprox.)</span>
              <span>{formatCurrency(totals.st)}</span>
            </div>
            <div className="flex justify-between border-t pt-2 text-lg font-bold">
              <span>Total</span>
              <span>{formatCurrency(totals.total)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-2 rounded-md border p-4">
        <Label htmlFor="order-notes">Observações do pedido</Label>
        <Textarea
          id="order-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={2000}
          rows={3}
          placeholder="Ex: entregar após as 14h, cliente retira na fábrica, condição combinada com o vendedor..."
        />
        <p className="text-xs text-muted-foreground">
          Aparece também no PDF do orçamento.
        </p>
      </div>

      <Dialog open={pickerOpen} onOpenChange={(open) => (open ? setPickerOpen(true) : closePicker())}>
        <DialogContent className="max-w-2xl">
          {selectedProduct ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="-ml-2 h-7 w-7"
                    onClick={() => setSelectedProduct(null)}
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                  Quantidade
                </DialogTitle>
              </DialogHeader>
              <div className="flex items-center gap-3">
                <ProductImage
                  src={selectedProduct.image_url}
                  alt={selectedProduct.description}
                  className="h-16 w-16 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{selectedProduct.description}</p>
                  <p className="text-sm text-muted-foreground">
                    Cód. {selectedProduct.code} ·{" "}
                    {formatCurrency(
                      computeNetUnitPrice(
                        catalogTablePrice(selectedProduct),
                        priceTable,
                        0,
                        cashDiscountPercent,
                        pickupDiscountPercent
                      )
                    )}{" "}
                    / un.
                  </p>
                  {!!selectedProduct.package_qty && (
                    <p className="text-xs text-muted-foreground">
                      Embalagem com {selectedProduct.package_qty} un.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-center gap-3 py-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() =>
                    setSelectedQty((q) =>
                      Math.max(
                        selectedProduct.package_qty || 1,
                        q - (selectedProduct.package_qty || 1)
                      )
                    )
                  }
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <Input
                  type="number"
                  min={selectedProduct.package_qty || 1}
                  step={selectedProduct.package_qty || 1}
                  value={selectedQty}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setSelectedQty(parseInt(e.target.value) || 1)}
                  onBlur={() =>
                    setSelectedQty((q) => roundToPackage(q, selectedProduct.package_qty))
                  }
                  className="w-24 text-center text-lg"
                  autoFocus
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() =>
                    setSelectedQty((q) => q + (selectedProduct.package_qty || 1))
                  }
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {!!selectedProduct.package_qty && selectedProduct.package_qty > 1 && (
                <p className="-mt-1 text-center text-xs text-muted-foreground">
                  Vendido em múltiplos de {selectedProduct.package_qty} un.
                </p>
              )}

              {selectedExistingIndex >= 0 && (
                <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    <strong>Item repetido.</strong> Este produto já está no
                    orçamento (Item {selectedExistingIndex + 1}, quantidade{" "}
                    {items[selectedExistingIndex]!.quantity}). Se continuar, a
                    quantidade será somada:{" "}
                    <strong>
                      {items[selectedExistingIndex]!.quantity} +{" "}
                      {roundToPackage(selectedQty, selectedProduct.package_qty)} ={" "}
                      {items[selectedExistingIndex]!.quantity +
                        roundToPackage(selectedQty, selectedProduct.package_qty)}
                    </strong>
                    .
                  </p>
                </div>
              )}

              <p className="text-center text-sm text-muted-foreground">
                Subtotal:{" "}
                <span className="font-medium text-foreground">
                  {formatCurrency(
                    computeNetUnitPrice(
                      catalogTablePrice(selectedProduct),
                      priceTable,
                      0,
                      cashDiscountPercent,
                      pickupDiscountPercent
                    ) * selectedQty
                  )}
                </span>
              </p>

              <Button type="button" onClick={handleConfirmAdd} className="w-full">
                {selectedExistingIndex >= 0
                  ? `Somar ao Item ${selectedExistingIndex + 1}`
                  : "Adicionar ao pedido"}
              </Button>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Buscar produto no catálogo</DialogTitle>
              </DialogHeader>
              {catalogFromCache && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  Sem conexão — mostrando o catálogo salvo no aparelho.
                </p>
              )}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  autoFocus
                  placeholder="Código, referência, descrição ou código de barras..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9"
                />
              </div>
              <div className="max-h-[50vh] space-y-2 overflow-y-auto">
                {catalogLoading ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    Carregando...
                  </p>
                ) : catalog.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum produto encontrado.
                  </p>
                ) : (
                  catalog.map((p: any) => {
                    // Imposto do estado do cliente (e ST zerado se for
                    // construtora) — o mesmo que será aplicado ao adicionar.
                    const tax = resolveTax(p.code, {
                      ipi_percent: Number(p.ipi_percent ?? 0),
                      st_percent: Number(p.st_percent ?? 0),
                    });
                    const inOrderIndex = items.findIndex(
                      (i) => i.catalog_product_id === p.id
                    );
                    return (
                    <div
                      key={p.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => handlePickProduct(p)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handlePickProduct(p);
                        }
                      }}
                      className="flex w-full cursor-pointer items-start gap-3 rounded-md border p-2 text-left hover:bg-accent"
                    >
                      <ProductImage
                        src={p.image_url}
                        alt={p.description}
                        className="h-12 w-12 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium leading-snug">{p.description}</p>
                        <p className="text-xs text-muted-foreground">
                          Cód. {p.code} · IPI {tax.ipi_percent}% · ST {tax.st_percent}%
                          {!!p.package_qty && p.package_qty > 1 && (
                            <> · cx {p.package_qty}un</>
                          )}
                        </p>
                        {inOrderIndex >= 0 && (
                          <p className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                            Já está no orçamento · Item {inOrderIndex + 1} ·{" "}
                            {items[inOrderIndex]!.quantity} un
                          </p>
                        )}
                      </div>
                      <div className="shrink-0 whitespace-nowrap text-right text-sm font-semibold">
                        {formatCurrency(
                          computeNetUnitPrice(
                            catalogTablePrice(p),
                            priceTable,
                            0,
                            cashDiscountPercent,
                            pickupDiscountPercent
                          )
                        )}
                      </div>
                    </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={removeIndex !== null} onOpenChange={(open) => !open && setRemoveIndex(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Remover produto</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {removeIndex !== null &&
              `Tem certeza que deseja remover "${items[removeIndex]?.description}" do orçamento?`}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRemoveIndex(null)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setItems((prev) => prev.filter((_, i) => i !== removeIndex));
                setRemoveIndex(null);
              }}
            >
              Remover
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
