"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import QRCode from "qrcode";
import { getSupabase } from "@/lib/supabase";
import { useStore } from "@/lib/store-context";
import { buildReceiptHtml, printHtml } from "@/lib/receipt";
import { buildPixBRCode } from "@/lib/pix-brcode";
import PdvIdleScreen from "./IdleScreen";
import PixPaidCelebration from "./PixPaidCelebration";
import { sanitizeTheme, themeStyle } from "@/lib/pdv-theme";
import { resolveLayout, type PdvAction } from "@/lib/pdv-layout";
import { daysOverdue } from "@/lib/credit";
import { buildProductIndex, searchProducts, normalizeSearch } from "@/lib/product-search";
import {
  cacheProducts,
  getCachedProducts,
  cacheKits,
  getCachedKits,
  queueSale,
  getPendingSales,
  removePendingSale,
  markPendingSaleFailed,
  cacheCreditCustomers,
  searchCachedCreditCustomers,
  nowMs,
  isOfflineCapable,
  type PendingSale,
} from "@/lib/pdv-offline";

type Product = {
  id: string;
  name: string;
  price: number;
  stock: number;
  barcode: string | null;
  sold_by_weight: boolean;
  promo_buy_qty: number | null;
  promo_pay_qty: number | null;
  price_wholesale: number | null;
  wholesale_min_qty: number | null;
  price_fiado: number | null;
  on_offer: boolean;
  offer_price: number | null;
  offer_ends_at: string | null;
  // Tela de venda rápida (Pães): quais produtos viram botão e em que ordem.
  quick_sale?: boolean;
  quick_sale_order?: number;
};

type KitOption = {
  id: string;
  name: string;
  price: number;
  buildable: number;
};

type CartLine = {
  productId: string;
  name: string;
  price: number;
  quantity: number;
  stock: number;
  soldByWeight: boolean;
  isKit?: boolean;
  promoBuyQty?: number | null;
  promoPayQty?: number | null;
  priceWholesale?: number | null;
  wholesaleMinQty?: number | null;
  priceFiado?: number | null;
  onOffer?: boolean;
  offerPrice?: number | null;
  offerEndsAt?: string | null;
  // Preço negociado na hora pelo caixa, só pra essa venda — vale no lugar de
  // qualquer preço de tabela/oferta/atacado/fiado/combo. Nunca junto com uma
  // mudança permanente (essa já muda line.price direto, sem precisar disso).
  priceOverride?: number | null;
  // veio de um botão da faixa de pães — estoque de pão não é controlado no
  // dia a dia, então não deve travar nem assustar a venda.
  quick?: boolean;
};

type RecentSale = {
  id: string;
  total: number;
  payment_method: string | null;
  payment_split: { method: string; amount: number }[] | null;
  created_at: string;
  status: string;
  discount_amount: number | null;
  items: {
    name: string;
    quantity: number;
    price: number;
    line_total?: number;
    sold_by_weight?: boolean;
  }[];
};

type CreditCustomer = {
  id: string;
  name: string;
  phone: string;
};

const PAYMENT_LABELS: Record<string, string> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  cartao: "Cartão",
  fiado: "Crediário",
  dividido: "Dividido",
};

type PaymentMethod = "dinheiro" | "pix" | "cartao" | "fiado";

const CASH_BUTTONS = [5, 10, 20, 50, 100, 200];

const shortcutList = (k: Record<PdvAction, string>): [string, string][] => [
  [k.help, "Mostrar esses atalhos"],
  [k.search, "Focar na busca / código de barras"],
  [k.din, "Forma de pagamento: Dinheiro"],
  [k.pix, "Forma de pagamento: Pix"],
  [k.car, "Forma de pagamento: Cartão"],
  [k.cre, "Forma de pagamento: Crediário"],
  [k.finish, "Finalizar venda"],
  [k.cancel, "Cancelar venda / limpar carrinho"],
  [k.client, "Buscar cliente do crediário"],
  [k.split, "Dividir pagamento (ligar/desligar)"],
  [k.quick, "Cadastrar produto rápido"],
];

function formatCurrency(value: number) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function formatQty(line: { quantity: number; soldByWeight: boolean }) {
  return line.soldByWeight ? `${line.quantity.toFixed(3)} kg` : String(line.quantity);
}

// Espelha a ordem de prioridade de preço da função pdv_sale() no banco
// (schema-v45.sql) — sem isso a tela mostra o preço de tabela mesmo quando a
// venda vai ser cobrada por um preço diferente (oferta, atacado, fiado,
// combo), e o troco/soma do pagamento dividido calculado na hora fica errado.
function pdvLineTotal(
  line: CartLine,
  quantity: number,
  paymentMethod: PaymentMethod | null,
  isSplit: boolean,
): number {
  if (line.priceOverride != null) return line.priceOverride * quantity;
  if (line.isKit) return line.price * quantity;
  if (!isSplit && paymentMethod === "fiado" && line.priceFiado != null) {
    return line.priceFiado * quantity;
  }
  if (line.onOffer && line.offerPrice != null && (!line.offerEndsAt || new Date(line.offerEndsAt) > new Date())) {
    return line.offerPrice * quantity;
  }
  if (line.priceWholesale != null && line.wholesaleMinQty != null && quantity >= line.wholesaleMinQty) {
    return line.priceWholesale * quantity;
  }
  if (!line.soldByWeight && line.promoBuyQty && line.promoPayQty && quantity >= line.promoBuyQty) {
    const fullSets = Math.floor(quantity / line.promoBuyQty);
    const remainder = quantity - fullSets * line.promoBuyQty;
    return (fullSets * line.promoPayQty + remainder) * line.price;
  }
  return line.price * quantity;
}

// "500," = 500 gramas (produto por peso) · "5*" = 5 unidades — digitado antes de escolher o produto.
function parseQtyPrefix(raw: string): { qty: number; mode: "peso" | "unidade"; rest: string } | null {
  const m = raw.match(/^(\d+)\s*([,*])\s*(.*)$/);
  if (!m) return null;
  const digits = Number(m[1]);
  if (!digits || digits <= 0) return null;
  if (m[2] === ",") return { qty: round3(digits / 1000), mode: "peso", rest: m[3] };
  return { qty: digits, mode: "unidade", rest: m[3] };
}

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 1400;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
  } catch {
    // sem suporte a Web Audio — só perde o bipe
  }
}

// Ícones pequenos e consistentes (sem lib nova) pra substituir emoji solto em
// botão/estado — mesma linguagem visual em toda a tela.
function IconSearch({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
      <path d="M21 21l-4.3-4.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function IconEye({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}
function IconKeyboard({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="6" width="19" height="12" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 14h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function IconRepeat({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4 12a8 8 0 0 1 14-5.2M20 4v4h-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20 12a8 8 0 0 1-14 5.2M4 20v-4h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconSplit({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4 6h5l6 12h5M4 18h5l2.2-4.4M15.5 6H20M17.5 4l2.5 2-2.5 2M17.5 20l2.5-2-2.5-2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconPrinter({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M6 9V3h12v6" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <rect x="4" y="9" width="16" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M6 14h12v7H6z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}
function IconWarning({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 3.5 2.5 20h19L12 3.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M12 10v4.5M12 17.2v.05" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function IconCheck({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 12.3l2.6 2.6L16.3 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconX({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function IconCart({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L20.5 8H6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="10" cy="20.5" r="1.4" fill="currentColor" />
      <circle cx="17" cy="20.5" r="1.4" fill="currentColor" />
    </svg>
  );
}
function IconBanknote({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="6" width="19" height="12" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.8" />
      <path d="M6 9v.01M18 15v.01" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
function IconPix({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M8.5 4.5 4.5 8.5a2.8 2.8 0 0 0 0 4l4 4a2.8 2.8 0 0 0 4 0l4-4a2.8 2.8 0 0 0 0-4l-4-4a2.8 2.8 0 0 0-4 0Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 9.2 12 12l3-2.8M9 14.8 12 12l3 2.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconCard({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="5.5" width="19" height="13" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M2.5 9.5h19" stroke="currentColor" strokeWidth="1.8" />
      <path d="M6 14h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
function IconBook({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4 5.2c0-.7.6-1.2 1.3-1.1 2 .2 4.3.9 6.7 2.4 2.4-1.5 4.7-2.2 6.7-2.4.7-.1 1.3.4 1.3 1.1v13c0 .7-.6 1.2-1.3 1.1-2-.2-4.3-.8-6.7-2.3-2.4 1.5-4.7 2.1-6.7 2.3-.7.1-1.3-.4-1.3-1.1v-13Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M12 6.5v13" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}
function IconScale({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 3v3M6 6h12M6 6 3.5 11a2.5 2.5 0 0 0 5 0L6 6ZM18 6l-2.5 5a2.5 2.5 0 0 0 5 0L18 6Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 21h8M12 15v6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}
function IconTrash({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4 7h16M9 7V4.8c0-.4.4-.8.9-.8h4.2c.5 0 .9.4.9.8V7M6.5 7l.7 12.3c0 .9.8 1.7 1.7 1.7h6.2c.9 0 1.7-.8 1.7-1.7L17.5 7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconPencil({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3zM14.5 7.5l3 3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Pdv() {
  const store = useStore();
  // Cores personalizadas (Configurações → Cores do PDV): só vale com o liga/desliga ligado.
  // Cor inválida no banco é ignorada, então o PDV nunca quebra por causa disso.
  const pdvTheme = useMemo(() => (store.pdv_theme_enabled ? sanitizeTheme(store.pdv_theme) : null), [store.pdv_theme, store.pdv_theme_enabled]);
  const pdvThemeStyle = useMemo(() => (pdvTheme ? themeStyle(pdvTheme, store.accent_color) : undefined), [pdvTheme, store.accent_color]);
  const payOwn = pdvTheme?.payOwn === true;
  // Posição dos blocos, atalhos e tamanho geral (Configurações → Personalizar o PDV). Sem personalização = como sempre foi.
  const layout = useMemo(() => resolveLayout(pdvTheme ?? {}), [pdvTheme]);
  const keys = layout.keys;
  // ordem/esconder dos blocos: só mexe no estilo quando o dono personalizou
  function blk(side: "l" | "r", id: string): CSSProperties | undefined {
    if (!layout.customOrder) return undefined;
    const idx = (side === "l" ? layout.left : layout.right).indexOf(id);
    return { order: idx + 1, ...(layout.hidden.has(id) ? { display: "none" } : {}) };
  }
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [kits, setKits] = useState<KitOption[]>([]);
  const [search, setSearch] = useState("");
  // qual resultado da busca está marcado (setas ↑ ↓; Enter adiciona ele)
  const [highlight, setHighlight] = useState(0);
  const cartStorageKey = `pdv-cart-${store.id}`;
  const [cart, setCart] = useState<CartLine[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(cartStorageKey);
      return raw ? (JSON.parse(raw) as CartLine[]) : [];
    } catch {
      return [];
    }
  });
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState("");
  const [costDraft, setCostDraft] = useState("");
  const [priceScope, setPriceScope] = useState<"once" | "always">("once");
  const [priceSaving, setPriceSaving] = useState(false);
  // Modo "Pães": mostra a faixa de botões de venda rápida. Lembra a escolha
  // em cada aparelho (o notebook dos pães fica ligado, o outro desligado).
  const paesKey = `mm_pdv_paes_${store.id}`;
  const [paesMode, setPaesMode] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(paesKey) === "1";
    } catch {
      return false;
    }
  });
  const [contagemOpen, setContagemOpen] = useState(false);
  const [contagemDraft, setContagemDraft] = useState<Record<string, string>>({});
  const [contagemSaving, setContagemSaving] = useState(false);
  const [contagemError, setContagemError] = useState<string | null>(null);
  // "Adicionar ao estoque" direto da linha do carrinho que avisa falta de estoque.
  const [stockAddId, setStockAddId] = useState<string | null>(null);
  const [stockAddDraft, setStockAddDraft] = useState("");
  const [stockAddSaving, setStockAddSaving] = useState(false);
  const [stockAddError, setStockAddError] = useState<string | null>(null);
  // Adicionar estoque pede a mesma senha de 4 dígitos da tela de Configurações
  // (quando ela existe) — quem opera o caixa não mexe no estoque sozinho.
  const [stockPinDraft, setStockPinDraft] = useState("");
  const [pinForced, setPinForced] = useState(false);
  const [contagemPinDraft, setContagemPinDraft] = useState("");
  const [pricePinDraft, setPricePinDraft] = useState("");
  const [priceError, setPriceError] = useState<string | null>(null);
  const needsPin = !!store.settings_pin_set || pinForced;
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Salva o carrinho em andamento no navegador — se a página recarregar no
  // meio de uma venda (queda de conexão, celular travou), os itens
  // continuam lá em vez de sumir e obrigar a digitar tudo de novo.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (cart.length === 0) window.localStorage.removeItem(cartStorageKey);
      else window.localStorage.setItem(cartStorageKey, JSON.stringify(cart));
    } catch {
      // localStorage indisponível (modo privado, etc) — carrinho só fica na memória mesmo.
    }
  }, [cart, cartStorageKey]);

  // Assim que a tela abre, o cursor já fica no campo de busca — o caixa
  // consegue passar o leitor de código de barras direto, sem clicar antes.
  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  // Dinheiro é a forma de pagamento mais usada no balcão, então já vem
  // marcada — o caixa só troca quando for outra coisa.
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>("dinheiro");
  const [cashReceived, setCashReceived] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [pixQrImage, setPixQrImage] = useState<string | null>(null);
  const [pixQrLabel, setPixQrLabel] = useState<string | null>(null);
  const [pixQrLoading, setPixQrLoading] = useState(false);
  // Pix automático (Mercado Pago): cobrança única da venda, confirmada sozinha
  const [interCharge, setInterCharge] = useState<{
    txid: string;
    status: "pendente" | "pago" | "cancelado" | "expirado";
    paidAmount: number | null;
    amount: number;
  } | null>(null);
  const [interLoading, setInterLoading] = useState(false);
  // animação "Pix recebido" por cima da tela (Pix 1 confirmado, ou Pix 2 ao finalizar)
  const [pixCelebrate, setPixCelebrate] = useState<{ amount: number; key: string } | null>(null);
  const interTxid = interCharge?.txid ?? null;
  const interPending = interCharge?.status === "pendente";
  const mpOn = !!(store.mp_pix_enabled && store.mp_token_set);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    total: number;
    subtotal: number;
    discountAmount: number;
    troco: number | null;
    items: CartLine[];
    method: PaymentMethod | "dividido";
    split: { method: PaymentMethod; amount: number }[] | null;
    offline: boolean;
  } | null>(null);

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddName, setQuickAddName] = useState("");
  const [quickAddBarcode, setQuickAddBarcode] = useState("");
  const [quickAddPrice, setQuickAddPrice] = useState("");
  const [quickAddCost, setQuickAddCost] = useState("");
  const [quickAddStock, setQuickAddStock] = useState("");
  const [quickAddCategory, setQuickAddCategory] = useState("");
  const [quickAddSoldByWeight, setQuickAddSoldByWeight] = useState(false);
  const [quickAddSaving, setQuickAddSaving] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [lastSale, setLastSale] = useState<CartLine[] | null>(null);
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);
  const [caixaAberto, setCaixaAberto] = useState<boolean | null>(null);
  const [sellerEmail, setSellerEmail] = useState<string | null>(null);
  const [canVoidSales, setCanVoidSales] = useState(false);
  const [voidingSaleId, setVoidingSaleId] = useState<string | null>(null);
  // Venda com os itens abertos na lista "Vendas de hoje" (botão do olho).
  const [openSaleId, setOpenSaleId] = useState<string | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [creditSearch, setCreditSearch] = useState("");
  const [creditMatches, setCreditMatches] = useState<CreditCustomer[]>([]);
  const [creditCustomerId, setCreditCustomerId] = useState<string | null>(null);
  const [creditWarning, setCreditWarning] = useState<{ daysLate: number; blocked: boolean } | null>(null);
  const creditSearchRef = useRef<HTMLInputElement>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [splitPayments, setSplitPayments] = useState<{ method: PaymentMethod; amount: string }[]>([
    { method: "dinheiro", amount: "" },
    { method: "fiado", amount: "" },
  ]);
  const [discountType, setDiscountType] = useState<"valor" | "percentual">("valor");
  const [discountValue, setDiscountValue] = useState("");

  // Suporte a venda sem internet: se a conexão cair, o PDV continua
  // funcionando com o catálogo salvo localmente (IndexedDB) e guarda as
  // vendas numa fila pra sincronizar assim que a conexão voltar.
  const [isOnline, setIsOnline] = useState(true);
  const [pendingSaleCount, setPendingSaleCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const offlineCapable = isOfflineCapable();

  // O catálogo só mostra "Carregando…" (e esconde os resultados da busca) na
  // PRIMEIRA carga. Nas recargas seguintes os produtos que já estão na tela
  // continuam valendo e a lista é trocada em silêncio quando a internet
  // responder — antes, depois de cada venda a busca ficava travada em
  // "Carregando…" até o catálogo inteiro baixar de novo.
  const productsLoadedRef = useRef(false);
  // última vez que o catálogo inteiro foi baixado (recarga em segundo plano de tempos em tempos)
  const lastFullRefreshRef = useRef(0);
  const FULL_REFRESH_MS = 10 * 60 * 1000;

  async function loadProducts() {
    if (!productsLoadedRef.current) setLoadingProducts(true);
    // Supabase só devolve até 1000 linhas por consulta por padrão — sem
    // paginar, loja com catálogo grande não encontrava produto nenhum
    // depois do milésimo na busca do PDV (bem mais grave que só a lista
    // não mostrar: o caixa não conseguia vender o produto).
    const PAGE_SIZE = 1000;
    const all: Product[] = [];
    let from = 0;
    let fetchFailed = false;
    while (true) {
      const { data, error: fetchError } = await getSupabase()
        .from("products")
        .select(
          "id, name, price, stock, barcode, sold_by_weight, promo_buy_qty, promo_pay_qty, price_wholesale, wholesale_min_qty, price_fiado, on_offer, offer_price, offer_ends_at, quick_sale, quick_sale_order",
        )
        .eq("store_id", store.id)
        .order("name", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (fetchError && from === 0) {
        fetchFailed = true;
        break;
      }
      if (!data || data.length === 0) break;
      all.push(...data);
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    if (!fetchFailed) {
      setProducts(all);
      productsLoadedRef.current = true;
      lastFullRefreshRef.current = nowMs();
      if (offlineCapable) cacheProducts(store.id, all).catch(() => {});
    } else if (offlineCapable) {
      const cached = await getCachedProducts(store.id).catch(() => []);
      setProducts(cached as Product[]);
    } else {
      setProducts([]);
    }
    setLoadingProducts(false);
  }

  async function loadKits() {
    const { data } = await getSupabase()
      .from("kits")
      .select("id, name, price, active, kit_items(quantity, products(stock))")
      .eq("store_id", store.id)
      .eq("active", true);
    if (data) {
      const options: KitOption[] = (
        (data as unknown as { id: string; name: string; price: number; kit_items: { quantity: number; products: { stock: number } | null }[] }[]) ?? []
      ).map((k) => ({
        id: k.id,
        name: k.name,
        price: k.price,
        buildable:
          k.kit_items.length === 0
            ? 0
            : Math.min(...k.kit_items.map((i) => Math.floor((i.products?.stock ?? 0) / (i.quantity || 1)))),
      }));
      setKits(options);
      if (offlineCapable) cacheKits(store.id, options).catch(() => {});
    } else if (offlineCapable) {
      const cached = await getCachedKits(store.id).catch(() => []);
      setKits(cached as KitOption[]);
    }
  }

  async function loadRecentSales() {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const { data } = await getSupabase()
      .from("orders")
      .select("id, total, payment_method, payment_split, created_at, status, items, discount_amount")
      .eq("store_id", store.id)
      .eq("channel", "balcao")
      .gte("created_at", startOfDay.toISOString())
      .order("created_at", { ascending: false });
    setRecentSales(data ?? []);
  }

  async function voidSale(sale: RecentSale) {
    if (
      !window.confirm(
        `Estornar essa venda de ${formatCurrency(sale.total)}? Isso devolve o estoque dos produtos e, se foi fiado, tira a dívida do cliente. Não dá pra desfazer.`,
      )
    )
      return;
    setVoidingSaleId(sale.id);
    const { error: voidError } = await getSupabase().rpc("pdv_void_sale", { p_order_id: sale.id });
    setVoidingSaleId(null);
    if (voidError) {
      setError("Não deu pra estornar: " + voidError.message);
      return;
    }
    loadProducts();
    loadRecentSales();
  }

  // Guarda no computador a lista de clientes do fiado, pra achar o cliente
  // mesmo quando a internet cai (a busca do fiado antes só funcionava online
  // e a lista ficava vazia). Roda ao abrir o PDV e depois de cada venda.
  async function refreshCreditCustomersCache() {
    if (!offlineCapable || !navigator.onLine) return;
    const all: CreditCustomer[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error: fetchError } = await getSupabase()
        .from("credit_customers")
        .select("id, name, phone")
        .eq("store_id", store.id)
        .order("name")
        .range(from, from + 999);
      if (fetchError || !data) return; // não troca o que já está guardado por uma lista incompleta
      all.push(...(data as CreditCustomer[]));
      if (data.length < 1000) break;
    }
    cacheCreditCustomers(store.id, all).catch(() => {});
  }

  const caixaStatusKey = `mm_pdv_caixa_${store.id}`;

  async function loadCaixaStatus() {
    const { data, error: fetchError } = await getSupabase()
      .from("cash_sessions")
      .select("id")
      .eq("store_id", store.id)
      .eq("status", "aberto")
      .maybeSingle();
    if (fetchError && !data) {
      // Sem conexão: usa o último status conhecido (salvo localmente da
      // última vez que consultamos com internet) em vez de travar o PDV.
      const cached = localStorage.getItem(caixaStatusKey);
      if (cached !== null) {
        setCaixaAberto(cached === "1");
        return;
      }
    }
    setCaixaAberto(!!data);
    localStorage.setItem(caixaStatusKey, data ? "1" : "0");
  }

  useEffect(() => {
    loadProducts();
    loadKits();
    loadRecentSales();
    loadCaixaStatus();
    refreshCreditCustomersCache();
    getSupabase()
      .auth.getSession()
      .then(({ data }) => setSellerEmail(data.session?.user.email ?? null));
    getSupabase()
      .rpc("get_my_role", { p_store_id: store.id })
      .then(({ data }) => setCanVoidSales(data === "completo"));
    // Antes buscava a categoria de TODO produto (paginado, 2+ consultas
    // numa loja com catálogo grande) só pra montar essa listinha — bem mais
    // lento do que precisava (medido em 2,45s numa loja com 1600+
    // produtos). A RPC já devolve só os nomes únicos, direto do banco.
    getSupabase()
      .rpc("get_product_categories", { p_store_id: store.id })
      .then(({ data }) => setCategories((data ?? []).map((r: { category: string }) => r.category)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.id]);

  async function refreshPendingSaleCount() {
    if (!offlineCapable) return;
    const pending = await getPendingSales(store.id).catch(() => []);
    setPendingSaleCount(pending.length);
  }

  // Reenvia pro servidor cada venda que ficou guardada localmente enquanto
  // estava sem internet. p_allow_negative_stock: true porque a venda já
  // aconteceu de verdade no balcão — não faz sentido rejeitar por estoque
  // agora, só avisar o dono se sobrou diferença.
  async function syncPendingSales() {
    if (!offlineCapable || syncing) return;
    const pending = await getPendingSales(store.id).catch(() => [] as PendingSale[]);
    if (pending.length === 0) {
      setPendingSaleCount(0);
      return;
    }
    setSyncing(true);
    let conflicts = 0;
    let stillPending = 0;
    for (const sale of pending) {
      try {
        const { data, error: rpcError } = await getSupabase().rpc("pdv_sale", {
          ...sale.payload,
          p_allow_negative_stock: true,
        });
        if (rpcError || !data || data.length === 0) {
          await markPendingSaleFailed(sale.localId, rpcError?.message ?? "Falha desconhecida");
          stillPending++;
          continue;
        }
        if (data[0].stock_conflict) conflicts++;
        await removePendingSale(sale.localId);
      } catch {
        stillPending += pending.length - pending.indexOf(sale);
        break;
      }
    }
    setSyncing(false);
    setPendingSaleCount(stillPending);
    if (conflicts > 0) {
      alert(
        `${conflicts} venda${conflicts > 1 ? "s" : ""} feita${conflicts > 1 ? "s" : ""} offline sincronizada${conflicts > 1 ? "s" : ""}, mas com estoque negativo — confere o estoque físico desses produtos.`,
      );
    }
    loadProducts();
    loadRecentSales();
  }

  useEffect(() => {
    function goOnline() {
      setIsOnline(true);
      syncPendingSales();
    }
    function goOffline() {
      setIsOnline(false);
    }
    setIsOnline(navigator.onLine);
    refreshPendingSaleCount();
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    if (navigator.onLine) syncPendingSales();
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.id]);

  useEffect(() => {
    const q = creditSearch.trim();
    if (q.length < 2) {
      setCreditMatches([]);
      return;
    }
    let cancelled = false;
    const timeout = setTimeout(async () => {
      let found: CreditCustomer[] | null = null;
      if (navigator.onLine) {
        try {
          const { data, error: searchError } = await getSupabase()
            .from("credit_customers")
            .select("id, name, phone")
            .eq("store_id", store.id)
            .ilike("name", `%${q}%`)
            .limit(6);
          if (!searchError && data) found = data as CreditCustomer[];
        } catch {
          // sem rede: cai na lista guardada abaixo
        }
      }
      // Sem internet (ou a consulta falhou): usa a lista guardada no computador.
      if (found === null && offlineCapable) {
        found = await searchCachedCreditCustomers(store.id, q, 6).catch(() => []);
      }
      if (!cancelled) setCreditMatches(found ?? []);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [creditSearch, store.id, offlineCapable]);

  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  const qtyPrefix = useMemo(() => parseQtyPrefix(search), [search]);

  const productIndex = useMemo(() => buildProductIndex(products), [products]);
  const matches = useMemo(
    () => searchProducts(productIndex, qtyPrefix ? qtyPrefix.rest : search),
    [productIndex, search, qtyPrefix],
  );
  // a lista rola; acima disso é melhor digitar mais uma palavra
  const MAX_RESULTS = 60;
  const filtered = useMemo(() => matches.slice(0, MAX_RESULTS), [matches]);

  const filteredKits = useMemo(() => {
    const q = normalizeSearch(qtyPrefix ? qtyPrefix.rest : search);
    if (!q) return [];
    return kits.filter((k) => q.split(" ").every((w) => normalizeSearch(k.name).includes(w))).slice(0, 4);
  }, [search, qtyPrefix, kits]);

  const breadProducts = useMemo(
    () =>
      products
        .filter((p) => p.quick_sale)
        .sort((a, b) => (a.quick_sale_order ?? 0) - (b.quick_sale_order ?? 0) || a.name.localeCompare(b.name)),
    [products],
  );

  const subtotal = cart.reduce(
    (sum, line) => sum + pdvLineTotal(line, line.quantity, paymentMethod, splitMode),
    0,
  );
  const discountRaw = Number(discountValue.replace(",", ".")) || 0;
  const discountAmount = Math.min(
    subtotal,
    Math.max(0, discountType === "percentual" ? subtotal * (discountRaw / 100) : discountRaw),
  );
  const total = Math.max(0, subtotal - discountAmount);
  const cashReceivedValue = Number(cashReceived.replace(",", ".")) || 0;
  const troco = cashReceivedValue - total;
  const splitAmounts = splitPayments.map((p) => Number(p.amount.replace(",", ".")) || 0);
  const splitSum = splitAmounts.reduce((a, b) => a + b, 0);
  const splitDiff = Math.round((total - splitSum) * 100) / 100;
  const splitHasFiado = splitPayments.some((p, i) => p.method === "fiado" && splitAmounts[i] > 0);
  // Valor que o QR Pix precisa cobrar: a venda toda, ou só a(s) parte(s) em Pix
  // quando o pagamento está dividido.
  const pixAmount = splitMode
    ? Math.round(splitPayments.reduce((sum, p, i) => sum + (p.method === "pix" ? splitAmounts[i] : 0), 0) * 100) / 100
    : total;

  // Pão não entra no crediário: a parte da compra que é pão tem que ser paga
  // na hora. breadTotal = quanto do carrinho é pão; fiadoMax = o máximo que
  // pode ir pro crediário (o resto da compra, já com o desconto aplicado).
  const breadTotal =
    Math.round(
      cart.filter((l) => l.quick).reduce((sum, l) => sum + pdvLineTotal(l, l.quantity, paymentMethod, splitMode), 0) * 100,
    ) / 100;
  const fiadoMax = Math.max(0, Math.round((total - breadTotal) * 100) / 100);
  const fiadoRequested = splitMode
    ? splitPayments.reduce((sum, pay, i) => sum + (pay.method === "fiado" ? splitAmounts[i] : 0), 0)
    : paymentMethod === "fiado"
      ? total
      : 0;
  const breadFiadoBlocked = breadTotal > 0 && fiadoRequested > fiadoMax + 0.004;

  function focusSearch() {
    searchInputRef.current?.focus();
  }

  function addToCart(product: Product, qtyOverride?: number) {
    const qty = qtyOverride && qtyOverride > 0 ? qtyOverride : 1;
    setCart((prev) => {
      const existing = prev.find((l) => l.productId === product.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === product.id ? { ...l, quantity: round3(l.quantity + qty) } : l,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          price: product.price,
          quantity: qty,
          stock: product.stock,
          soldByWeight: product.sold_by_weight,
          quick: !!product.quick_sale,
          promoBuyQty: product.promo_buy_qty,
          promoPayQty: product.promo_pay_qty,
          priceWholesale: product.price_wholesale,
          wholesaleMinQty: product.wholesale_min_qty,
          priceFiado: product.price_fiado,
          onOffer: product.on_offer,
          offerPrice: product.offer_price,
          offerEndsAt: product.offer_ends_at,
        },
      ];
    });
    playBeep();
    setSearch("");
    setQuickAddOpen(false);
    setSuccess(null);
    focusSearch();
  }

  function addKitToCart(kit: KitOption, qtyOverride?: number) {
    const qty = qtyOverride && qtyOverride > 0 ? qtyOverride : 1;
    setCart((prev) => {
      const existing = prev.find((l) => l.productId === kit.id && l.isKit);
      if (existing) {
        return prev.map((l) => (l.productId === kit.id && l.isKit ? { ...l, quantity: round3(l.quantity + qty) } : l));
      }
      return [
        ...prev,
        {
          productId: kit.id,
          name: `Kit: ${kit.name}`,
          price: kit.price,
          quantity: qty,
          stock: kit.buildable,
          soldByWeight: false,
          isKit: true,
        },
      ];
    });
    playBeep();
    setSearch("");
    setQuickAddOpen(false);
    setSuccess(null);
    focusSearch();
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const total = filtered.length + filteredKits.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (total === 0) return;
      e.preventDefault();
      const next = Math.min(total - 1, Math.max(0, highlight + (e.key === "ArrowDown" ? 1 : -1)));
      setHighlight(next);
      document.getElementById(`pdv-res-${next}`)?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key !== "Enter" || total === 0) return;
    e.preventDefault();
    const idx = Math.min(highlight, total - 1);
    if (idx < filtered.length) addToCart(filtered[idx], qtyPrefix?.qty);
    else addKitToCart(filteredKits[idx - filtered.length], qtyPrefix?.qty);
  }

  // Roda direto no onChange (síncrono) em vez de useEffect: um leitor de código
  // de barras digita tudo e manda Enter em seguida tão rápido que um useEffect
  // (assíncrono) ainda não tinha limpado a busca quando o Enter chegava, e o
  // item acabava entrando 2x — uma vez por aqui, outra pelo handleSearchKeyDown.
  function handleSearchChange(value: string) {
    setQuickAddOpen(false);
    setHighlight(0);
    const parsed = parseQtyPrefix(value);
    const raw = parsed ? parsed.rest : value;
    const q = raw.trim();
    if (q.length >= 6) {
      const exactBarcode = products.find((p) => p.barcode === q);
      if (exactBarcode) {
        addToCart(exactBarcode, parsed?.qty);
        return;
      }
    }
    setSearch(value);
  }

  function changeQuantity(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.productId === productId ? { ...l, quantity: round3(l.quantity + delta) } : l))
        .filter((l) => l.quantity > 0.0005),
    );
  }

  // Pro item por peso, o caixa digita o valor que apareceu na balança
  // (em kg) em vez de só clicar +/- de 100 em 100g.
  function setQuantityDirect(productId: string, value: number) {
    if (!Number.isFinite(value) || value <= 0) return;
    setCart((prev) => prev.map((l) => (l.productId === productId ? { ...l, quantity: round3(value) } : l)));
  }

  // Confere a senha de configuração (4 dígitos) no SERVIDOR — a senha nunca
  // chega ao navegador, então ninguém da equipe consegue "ler" ela. Vale o
  // valor ATUAL no banco, mesmo se a senha foi criada ou trocada depois que a
  // tela abriu. Devolve a mensagem de erro, ou null se pode seguir (inclusive
  // quando a loja não tem senha de configuração).
  async function checkPin(draft: string): Promise<string | null> {
    const { data: ok, error: checkError } = await getSupabase().rpc("check_settings_pin", {
      p_store_id: store.id,
      p_pin: draft.trim(),
    });
    if (checkError) return "Não deu pra conferir a senha agora. Tente de novo.";
    if (ok === true) return null;
    if (!draft.trim()) {
      setPinForced(true);
      return "Digite a senha de configuração pra confirmar.";
    }
    return "Senha incorreta.";
  }

  function openStockAdd(line: CartLine) {
    if (stockAddId === line.productId) {
      setStockAddId(null);
      return;
    }
    // já sugere o que falta pra essa venda passar — um toque em "Adicionar" resolve
    const falta = Math.max(0, round3(line.quantity - line.stock));
    setStockAddDraft(String(falta || 1).replace(".", ","));
    setStockPinDraft("");
    setStockAddError(null);
    setStockAddId(line.productId);
  }

  // Soma ao estoque do cadastro (lê o valor atual do banco antes, pra não somar
  // em cima de um número velho) e já atualiza a linha do carrinho.
  async function confirmStockAdd(line: CartLine) {
    const n = Number(stockAddDraft.trim().replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) {
      setStockAddError("Digite quantas unidades entrar no estoque.");
      return;
    }
    setStockAddSaving(true);
    setStockAddError(null);
    const supabase = getSupabase();

    const pinError = await checkPin(stockPinDraft);
    if (pinError) {
      if (pinError === "Senha incorreta.") setStockPinDraft("");
      setStockAddSaving(false);
      setStockAddError(pinError);
      return;
    }

    const { data: cur, error: readError } = await supabase.from("products").select("stock").eq("id", line.productId).single();
    if (readError || !cur) {
      setStockAddSaving(false);
      setStockAddError("Não consegui ler o estoque. Confira a internet e tente de novo.");
      return;
    }
    const novo = round3(Number(cur.stock) + n);
    const { error: writeError } = await supabase.from("products").update({ stock: novo }).eq("id", line.productId);
    setStockAddSaving(false);
    if (writeError) {
      setStockAddError("Não consegui salvar o estoque. Tente de novo.");
      return;
    }
    setProducts((prev) => prev.map((pr) => (pr.id === line.productId ? { ...pr, stock: novo } : pr)));
    setCart((prev) => prev.map((l) => (l.productId === line.productId ? { ...l, stock: novo } : l)));
    setStockAddId(null);
    setError(null);
    focusSearch();
  }

  function togglePaes() {
    const next = !paesMode;
    setPaesMode(next);
    setContagemOpen(false);
    try {
      window.localStorage.setItem(paesKey, next ? "1" : "0");
    } catch {
      // sem localStorage — a escolha só vale até recarregar a página
    }
    focusSearch();
  }

  function openContagem() {
    if (contagemOpen) {
      setContagemOpen(false);
      return;
    }
    setContagemDraft({});
    setContagemPinDraft("");
    setContagemError(null);
    setContagemOpen(true);
  }

  // "Contagem do dia": o dono digita quantos pães de cada tipo chegaram e isso
  // SUBSTITUI o estoque (não soma). Só mexe nos que foram digitados.
  async function saveContagem() {
    const changes = breadProducts
      .map((p) => ({ p, raw: (contagemDraft[p.id] ?? "").trim() }))
      .filter((x) => x.raw !== "")
      .map((x) => ({ id: x.p.id, value: Number(x.raw) }));
    if (changes.some((c) => !Number.isInteger(c.value) || c.value < 0)) {
      setContagemError("Use só números inteiros (0 ou mais).");
      return;
    }
    if (changes.length === 0) {
      setContagemOpen(false);
      return;
    }
    setContagemSaving(true);
    setContagemError(null);
    const pinError = await checkPin(contagemPinDraft);
    if (pinError) {
      if (pinError === "Senha incorreta.") setContagemPinDraft("");
      setContagemSaving(false);
      setContagemError(pinError);
      return;
    }
    const results = await Promise.all(
      changes.map((c) => getSupabase().from("products").update({ stock: c.value }).eq("id", c.id)),
    );
    setContagemSaving(false);
    if (results.some((r) => r.error)) {
      setContagemError("Não consegui salvar tudo. Confira a internet e tente de novo.");
      return;
    }
    setProducts((prev) =>
      prev.map((pr) => {
        const c = changes.find((x) => x.id === pr.id);
        return c ? { ...pr, stock: c.value } : pr;
      }),
    );
    setContagemOpen(false);
    focusSearch();
  }

  function removeLine(productId: string) {
    setCart((prev) => prev.filter((l) => l.productId !== productId));
    setEditingPriceId((cur) => (cur === productId ? null : cur));
  }

  function openPriceEditor(line: CartLine) {
    if (editingPriceId === line.productId) {
      setEditingPriceId(null);
      return;
    }
    const current = line.priceOverride ?? line.price;
    setPriceDraft(current.toFixed(2).replace(".", ","));
    setCostDraft("");
    setPricePinDraft("");
    setPriceError(null);
    setPriceScope("once");
    setEditingPriceId(line.productId);
  }

  // "Só nessa venda": muda só o carrinho (priceOverride), igual antes.
  // "Em todas as vendas": muda o preço (e custo, se digitado) do produto de
  // vez no cadastro, e a linha do carrinho passa a usar esse preço normal
  // (sem override) — já que agora É o preço de tabela.
  async function confirmPriceDraft(line: CartLine) {
    const parsedPrice = Number(priceDraft.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) return;
    const roundedPrice = Math.round(parsedPrice * 100) / 100;

    if (priceScope === "once") {
      setCart((prev) =>
        prev.map((l) => (l.productId === line.productId ? { ...l, priceOverride: roundedPrice } : l)),
      );
      setEditingPriceId(null);
      focusSearch();
      return;
    }

    // "em todas as vendas" não existe pra kit — kit não tem linha própria em products.
    if (line.isKit) {
      setEditingPriceId(null);
      return;
    }

    const parsedCost = costDraft.trim() ? Number(costDraft.replace(/\./g, "").replace(",", ".")) : null;
    if (costDraft.trim() && (!Number.isFinite(parsedCost) || (parsedCost as number) < 0)) return;

    setPriceSaving(true);
    setPriceError(null);
    const pinError = await checkPin(pricePinDraft);
    if (pinError) {
      if (pinError === "Senha incorreta.") setPricePinDraft("");
      setPriceSaving(false);
      setPriceError(pinError);
      return;
    }
    const update: Record<string, number> = { price: roundedPrice };
    if (parsedCost != null) update.cost_price = parsedCost;
    const { error } = await getSupabase().from("products").update(update).eq("id", line.productId);
    setPriceSaving(false);
    if (error) {
      setPriceError("Não consegui salvar. Confira a internet e tente de novo.");
      return;
    }

    setCart((prev) =>
      prev.map((l) =>
        l.productId === line.productId ? { ...l, price: roundedPrice, priceOverride: null } : l,
      ),
    );
    setProducts((prev) => prev.map((p) => (p.id === line.productId ? { ...p, price: roundedPrice } : p)));
    setEditingPriceId(null);
    focusSearch();
  }

  // Se o carrinho mudar depois do QR gerado, o código impresso ficaria com
  // o valor antigo — mais seguro derrubar o QR do que arriscar cobrar o
  // valor errado.
  useEffect(() => {
    setPixQrImage(null);
    setPixQrLabel(null);
    setInterCharge(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pixAmount]);

  // Enquanto espera o cliente pagar no Pix automático, pergunta ao servidor
  // (que pergunta ao Mercado Pago) a cada 3 segundos se o dinheiro já chegou.
  useEffect(() => {
    if (!interTxid || !interPending) return;
    let inFlight = false;
    const timer = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const { data: sessionData } = await getSupabase().auth.getSession();
        const res = await fetch("/api/pix/conferir", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session?.access_token ?? ""}` },
          body: JSON.stringify({ store_id: store.id, txid: interTxid }),
        });
        if (!res.ok) return; // falha passageira: tenta de novo no próximo ciclo
        const json = (await res.json()) as { status: "pendente" | "pago" | "cancelado" | "expirado"; paidAmount: number | null };
        if (json.status === "pago" && store.pdv_pix_animation_enabled !== false) {
          setPixCelebrate({ amount: json.paidAmount ?? 0, key: interTxid });
        }
        setInterCharge((prev) =>
          prev && prev.txid === interTxid ? { ...prev, status: json.status, paidAmount: json.paidAmount } : prev,
        );
      } catch {
        // sem internet por um instante — segue tentando
      } finally {
        inFlight = false;
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [interTxid, interPending, store.id, store.pdv_pix_animation_enabled]);

  function cancelSale() {
    if (cart.length === 0) return;
    if (!window.confirm("Cancelar essa venda e limpar o carrinho?")) return;
    setCart([]);
    setPaymentMethod("dinheiro");
    setCashReceived("");
    setCustomerName("");
    setCustomerPhone("");
    setCreditSearch("");
    setCreditMatches([]);
    setCreditCustomerId(null);
    setCreditWarning(null);
    setDiscountValue("");
    setError(null);
    setPixQrImage(null);
    setPixQrLabel(null);
    setInterCharge(null);
    focusSearch();
  }

  // Pix automático: o servidor cria a cobrança no Mercado Pago (QR único dessa venda)
  // e a tela fica esperando o aviso de "pago".
  async function generateInterQr() {
    if (interLoading || pixAmount <= 0) return;
    setInterLoading(true);
    setError(null);
    try {
      const { data: sessionData } = await getSupabase().auth.getSession();
      const res = await fetch("/api/pix/cobranca", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session?.access_token ?? ""}` },
        body: JSON.stringify({ store_id: store.id, amount: pixAmount }),
      });
      const json = (await res.json()) as { error?: string; txid?: string; brcode?: string; amount?: number };
      if (!res.ok || !json.txid || !json.brcode) {
        setError((json.error || "Não deu pra gerar o Pix automático.") + " Dá pra usar o QR manual.");
        return;
      }
      const dataUrl = await QRCode.toDataURL(json.brcode, { width: 260, margin: 1 });
      setPixQrImage(dataUrl);
      setPixQrLabel("Pix 1");
      setInterCharge({ txid: json.txid, status: "pendente", paidAmount: null, amount: json.amount ?? pixAmount });
    } catch {
      setError("Não deu pra falar com o servidor agora. Dá pra usar o QR manual.");
    } finally {
      setInterLoading(false);
    }
  }

  async function generatePixQr(pixKey: string, label: string) {
    setInterCharge(null); // QR manual: sem confirmação automática
    setPixQrLoading(true);
    setPixQrLabel(label);
    try {
      const brCode = buildPixBRCode({
        pixKey,
        merchantName: store.pix_receiver_name || store.name,
        merchantCity: store.pix_city || "BRASIL",
        amount: pixAmount,
      });
      const dataUrl = await QRCode.toDataURL(brCode, { width: 260, margin: 1 });
      setPixQrImage(dataUrl);
    } catch {
      setError("Não deu pra gerar o QR Pix.");
    } finally {
      setPixQrLoading(false);
    }
  }

  function repeatLastSale() {
    if (!lastSale) return;
    setCart(
      lastSale.map((line) => {
        if (line.isKit) {
          const currentKit = kits.find((k) => k.id === line.productId);
          return currentKit ? { ...line, price: currentKit.price, stock: currentKit.buildable } : line;
        }
        const current = products.find((p) => p.id === line.productId);
        return current
          ? {
              ...line,
              price: current.price,
              stock: current.stock,
              soldByWeight: current.sold_by_weight,
              promoBuyQty: current.promo_buy_qty,
              promoPayQty: current.promo_pay_qty,
              priceWholesale: current.price_wholesale,
              wholesaleMinQty: current.wholesale_min_qty,
              priceFiado: current.price_fiado,
              onOffer: current.on_offer,
              offerPrice: current.offer_price,
              offerEndsAt: current.offer_ends_at,
            }
          : line;
      }),
    );
    setSuccess(null);
    focusSearch();
  }

  function printReceipt(
    items: CartLine[],
    saleTotal: number,
    method: PaymentMethod | "dividido",
    troco: number | null,
    split: { method: PaymentMethod; amount: number }[] | null,
    saleSubtotal?: number,
    saleDiscount?: number,
  ) {
    const html = buildReceiptHtml({
      storeName: store.name,
      whatsapp: store.whatsapp,
      cnpj: store.cnpj,
      paperMm: store.receipt_paper_mm || 55,
      items: items.map((line) => ({
        name: line.name,
        qtyLabel: formatQty(line),
        lineTotal: pdvLineTotal(line, line.quantity, split ? null : (method as PaymentMethod), split !== null),
      })),
      subtotal: saleSubtotal,
      discount: saleDiscount,
      total: saleTotal,
      paymentLines: split
        ? split.map((p) => `${PAYMENT_LABELS[p.method]}: ${formatCurrency(p.amount)}`)
        : [`Pagamento: ${PAYMENT_LABELS[method]}`],
      troco,
    });
    printHtml(html);
  }

  function openQuickAdd() {
    const q = search.trim();
    const looksLikeBarcode = /^\d{6,}$/.test(q);
    setQuickAddName(looksLikeBarcode ? "" : q);
    setQuickAddBarcode(looksLikeBarcode ? q : "");
    setQuickAddOpen(true);
  }

  async function handleQuickAdd(e: FormEvent) {
    e.preventDefault();
    const priceValue = Number(quickAddPrice.replace(",", "."));
    const stockValue = Number(quickAddStock) || 0;
    const costValue = quickAddCost.trim() ? Number(quickAddCost.replace(",", ".")) : null;
    if (!quickAddName.trim() || Number.isNaN(priceValue) || priceValue < 0) return;
    if (costValue !== null && (Number.isNaN(costValue) || costValue < 0)) return;

    setQuickAddSaving(true);
    const { data, error: insertError } = await getSupabase()
      .from("products")
      .insert({
        store_id: store.id,
        name: quickAddName.trim(),
        price: priceValue,
        cost_price: costValue,
        stock: stockValue,
        barcode: quickAddBarcode.trim() || null,
        sold_by_weight: quickAddSoldByWeight,
        category: quickAddCategory || null,
      })
      .select(
        "id, name, price, cost_price, stock, barcode, sold_by_weight, promo_buy_qty, promo_pay_qty, price_wholesale, wholesale_min_qty, price_fiado, on_offer, offer_price, offer_ends_at",
      )
      .single();
    setQuickAddSaving(false);

    if (insertError || !data) {
      setError("Não deu pra cadastrar o produto: " + insertError?.message);
      return;
    }

    setProducts((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
    setQuickAddName("");
    setQuickAddBarcode("");
    setQuickAddPrice("");
    setQuickAddCost("");
    setQuickAddStock("");
    setQuickAddCategory("");
    setQuickAddSoldByWeight(false);
    addToCart(data, qtyPrefix?.qty);
  }

  function selectPayment(method: PaymentMethod) {
    setPaymentMethod(method);
    setError(null);
    if (method !== "dinheiro") setCashReceived("");
    if (method !== "fiado") {
      setCreditSearch("");
      setCreditMatches([]);
      setCreditCustomerId(null);
      setCreditWarning(null);
      setCustomerName("");
      setCustomerPhone("");
    }
    if (method !== "pix") {
      setPixQrImage(null);
      setPixQrLabel(null);
      setInterCharge(null);
    }
  }

  function selectCreditCustomer(customer: CreditCustomer) {
    setCreditCustomerId(customer.id);
    setCustomerName(customer.name);
    setCustomerPhone(customer.phone);
    setCreditSearch(customer.name);
    setCreditMatches([]);
    checkCreditWarning(customer.id, customer.phone);
  }

  // Só um aviso — o dono decide na hora se vende fiado de novo ou não pra
  // quem já está devendo há muito tempo. Não trava a venda no balcão.
  async function checkCreditWarning(customerId: string, phone: string) {
    setCreditWarning(null);
    // atraso só de compra ainda em aberto (pagamento abate as mais antigas primeiro)
    const [{ data: overdue }, { data: note }] = await Promise.all([
      getSupabase().rpc("credit_customer_overdue", { p_customer_id: customerId }),
      getSupabase().from("customer_notes").select("blocked").eq("store_id", store.id).eq("phone", phone).maybeSingle(),
    ]);
    const oldest = (overdue as { oldest_due: string }[] | null)?.[0]?.oldest_due;
    if (oldest) {
      setCreditWarning({ daysLate: daysOverdue(oldest), blocked: note?.blocked ?? false });
    }
  }

  function focusCreditSearch() {
    if (splitMode) {
      setTimeout(() => creditSearchRef.current?.focus(), 0);
      return;
    }
    if (paymentMethod !== "fiado") selectPayment("fiado");
    setTimeout(() => creditSearchRef.current?.focus(), 0);
  }

  function toggleSplitMode() {
    setSplitMode((prev) => {
      const next = !prev;
      setPaymentMethod(null);
      setCashReceived("");
      setCreditSearch("");
      setCreditMatches([]);
      setCreditCustomerId(null);
      setCreditWarning(null);
      setCustomerName("");
      setCustomerPhone("");
      if (next) {
        setSplitPayments([
          { method: "dinheiro", amount: "" },
          { method: "fiado", amount: "" },
        ]);
      }
      return next;
    });
  }

  function updateSplitRow(index: number, patch: Partial<{ method: PaymentMethod; amount: string }>) {
    setSplitPayments((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  }

  function addSplitRow() {
    setSplitPayments((prev) => (prev.length >= 4 ? prev : [...prev, { method: "cartao", amount: "" }]));
  }

  // "Pães agora, resto no crediário": monta o pagamento dividido já com a parte
  // dos pães paga na hora e o resto no crediário, sem perder o cliente do
  // crediário que já tenha sido escolhido.
  function applyBreadSplit() {
    const fmt = (v: number) => v.toFixed(2).replace(".", ",");
    setSplitMode(true);
    setPaymentMethod(null);
    setCashReceived("");
    setSplitPayments([
      { method: "dinheiro", amount: fmt(breadTotal) },
      { method: "fiado", amount: fmt(fiadoMax) },
    ]);
  }

  function removeSplitRow(index: number) {
    setSplitPayments((prev) => (prev.length <= 2 ? prev : prev.filter((_, i) => i !== index)));
  }

  const canFinalize =
    cart.length > 0 &&
    !saving &&
    !breadFiadoBlocked &&
    (splitMode
      ? splitAmounts.every((a) => a > 0) &&
        Math.abs(splitDiff) < 0.005 &&
        (!splitHasFiado || customerPhone.trim().length > 0)
      : paymentMethod !== null &&
        !(paymentMethod === "fiado" && !customerPhone.trim()));

  async function handleFinalize() {
    if (!canFinalize) return;
    setSaving(true);
    setError(null);

    const items = cart.map((l) => {
      const base = l.isKit
        ? { kit_id: l.productId, quantity: l.quantity }
        : { product_id: l.productId, quantity: l.quantity };
      return l.priceOverride != null ? { ...base, unit_price: l.priceOverride } : base;
    });

    const payload: Record<string, unknown> = splitMode
      ? {
          p_store_id: store.id,
          p_items: items,
          p_payment_method: "dividido",
          p_customer_name: customerName.trim() || "Cliente balcão",
          p_customer_phone: customerPhone.trim() || null,
          p_payments: splitPayments.map((p, i) => ({ method: p.method, amount: splitAmounts[i] })),
          p_discount_amount: discountAmount,
        }
      : {
          p_store_id: store.id,
          p_items: items,
          p_payment_method: paymentMethod,
          p_customer_name: customerName.trim() || "Cliente balcão",
          p_customer_phone: customerPhone.trim() || null,
          p_discount_amount: discountAmount,
        };

    // Pão não trava por estoque (a contagem do dia pode estar desatualizada e
    // fila não espera): só libera quando a única falta de estoque é de pão.
    if (cart.some((l) => l.quick && l.quantity > l.stock) && cart.every((l) => l.quick || l.quantity <= l.stock)) {
      payload.p_allow_negative_stock = true;
    }

    let saleTotal = total;
    let wentOffline = false;

    // Sem internet: nem tenta a chamada, guarda direto na fila local pra
    // não travar o caixa esperando um pedido que nunca vai responder.
    const shouldTryNetwork = navigator.onLine;
    let networkFailed = false;
    let rpcMessage: string | null = null;

    if (shouldTryNetwork) {
      try {
        const { data, error: rpcError } = await getSupabase().rpc("pdv_sale", payload);
        if (rpcError) {
          // pdv_sale() só recusa venda com "raise exception" liso, sem
          // SQLSTATE próprio — isso sempre vira o código P0001 no Postgres.
          // Qualquer OUTRA coisa (rede caiu, sessão expirou depois de
          // horas offline, erro 500 inesperado) não é isso — mais seguro
          // tratar como "sem internet" e guardar na fila pra tentar de
          // novo depois do que arriscar mostrar erro e perder a venda.
          if (rpcError.code === "P0001") {
            rpcMessage = rpcError.message;
          } else {
            networkFailed = true;
          }
        } else if (!data || data.length === 0) {
          rpcMessage = "Não deu pra registrar a venda.";
        } else {
          saleTotal = data[0].total;
        }
      } catch {
        networkFailed = true;
      }
    } else {
      networkFailed = true;
    }

    if (rpcMessage) {
      setSaving(false);
      setError(rpcMessage);
      return;
    }

    if (networkFailed) {
      if (!offlineCapable) {
        setSaving(false);
        setError("Sem internet e esse navegador não guarda vendas offline. Tenta de novo quando a conexão voltar.");
        return;
      }
      await queueSale(store.id, payload, cart);
      wentOffline = true;
      setPendingSaleCount((n) => n + 1);
      // Desconta o estoque só localmente pros próximos itens da sessão
      // offline não venderem além do que realmente existe — o valor de
      // verdade é recalculado no servidor quando sincronizar.
      setProducts((prev) => {
        const next = prev.map((p) => ({ ...p }));
        for (const line of cart) {
          if (line.isKit) continue;
          const p = next.find((x) => x.id === line.productId);
          if (p) p.stock = Math.max(0, p.stock - line.quantity);
        }
        if (offlineCapable) cacheProducts(store.id, next).catch(() => {});
        return next;
      });
    }

    setSaving(false);

    setSuccess({
      total: saleTotal,
      subtotal,
      discountAmount,
      troco: !splitMode && paymentMethod === "dinheiro" ? cashReceivedValue - saleTotal : null,
      items: cart,
      method: splitMode ? "dividido" : (paymentMethod as PaymentMethod),
      split: splitMode ? splitPayments.map((p, i) => ({ method: p.method, amount: splitAmounts[i] })) : null,
      offline: wentOffline,
    });
    setLastSale(cart);
    // Pix 2 (QR manual): quem confirma o pagamento é o caixa, ao finalizar — mostra a mesma animação do Pix 1.
    // (No Pix 1 a animação já apareceu quando o pagamento foi confirmado.)
    const manualPix = interCharge ? 0 : splitMode ? pixAmount : paymentMethod === "pix" ? saleTotal : 0;
    if (manualPix > 0 && store.pdv_pix_animation_enabled !== false) setPixCelebrate({ amount: manualPix, key: `manual-${nowMs()}` });
    setCart([]);
    setPaymentMethod("dinheiro");
    setCashReceived("");
    setCustomerName("");
    setCustomerPhone("");
    setCreditSearch("");
    setCreditMatches([]);
    setCreditCustomerId(null);
    setCreditWarning(null);
    setDiscountValue("");
    if (splitMode) {
      setSplitPayments([
        { method: "dinheiro", amount: "" },
        { method: "fiado", amount: "" },
      ]);
    }
    if (!wentOffline) {
      // Baixar o catálogo inteiro (1.700+ produtos, ~600 KB) depois de CADA venda
      // deixava o caixa lento com internet fraca. Agora: desconta o estoque aqui
      // mesmo, atualiza só as vendas de hoje (leve) e só refaz o catálogo todo de
      // tempos em tempos, em segundo plano. O servidor continua sendo quem confere
      // o estoque de verdade na hora de registrar a venda.
      const sold = new Map<string, number>();
      for (const line of cart) if (!line.isKit) sold.set(line.productId, (sold.get(line.productId) ?? 0) + line.quantity);
      if (sold.size > 0) {
        setProducts((prev) => prev.map((pr) => (sold.has(pr.id) ? { ...pr, stock: round3(pr.stock - (sold.get(pr.id) ?? 0)) } : pr)));
      }
      loadRecentSales();
      // cliente novo no fiado entra na lista guardada na hora; kits dependem do estoque dos componentes
      const usedCredit = (splitMode ? splitPayments.some((sp) => sp.method === "fiado") : paymentMethod === "fiado") && !creditCustomerId;
      if (usedCredit) refreshCreditCustomersCache();
      if (cart.some((line) => line.isKit)) loadKits();
      if (nowMs() - lastFullRefreshRef.current > FULL_REFRESH_MS) {
        lastFullRefreshRef.current = nowMs(); // evita disparar duas vezes seguidas
        loadProducts();
        loadKits();
        refreshCreditCustomersCache();
      }
    }
    focusSearch();
  }

  // Pix automático confirmado → finaliza a venda sozinho (se estiver ligado nas
  // Configurações). A trava garante que cada cobrança só finaliza uma vez; se
  // der erro, o caixa finaliza na mão.
  const autoFinalizedRef = useRef<string | null>(null);
  useEffect(() => {
    if (interCharge?.status !== "pago" || !store.mp_pix_auto_finalize) return;
    if (autoFinalizedRef.current === interCharge.txid) return;
    if (!canFinalize || saving) return;
    autoFinalizedRef.current = interCharge.txid;
    handleFinalize();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interCharge?.status, interCharge?.txid, canFinalize, saving]);

  useEffect(() => {
    function handleKeyDown(e: globalThis.KeyboardEvent) {
      // F1–F12, Insert ou Alt+letra/número — as teclas vêm de Configurações → Personalizar o PDV
      let combo: string | null = null;
      if (/^F([1-9]|1[0-2])$/.test(e.key) || e.key === "Insert") combo = e.key;
      else if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (/^Key[A-Z]$/.test(e.code)) combo = `Alt+${e.code.slice(3)}`;
        else if (/^Digit[0-9]$/.test(e.code)) combo = `Alt+${e.code.slice(5)}`;
      }
      if (!combo) return;
      const action = (Object.keys(keys) as PdvAction[]).find((a) => keys[a].toUpperCase() === combo!.toUpperCase());
      if (!action) return;
      switch (action) {
        case "help":
          e.preventDefault();
          setShowShortcuts((prev) => !prev);
          break;
        case "search":
          e.preventDefault();
          focusSearch();
          break;
        case "din":
          e.preventDefault();
          selectPayment("dinheiro");
          break;
        case "pix":
          e.preventDefault();
          selectPayment("pix");
          break;
        case "car":
          e.preventDefault();
          selectPayment("cartao");
          break;
        case "cre":
          e.preventDefault();
          selectPayment("fiado");
          break;
        case "finish":
          e.preventDefault();
          handleFinalize();
          break;
        case "cancel":
          e.preventDefault();
          cancelSale();
          break;
        case "client":
          e.preventDefault();
          focusCreditSearch();
          break;
        case "split":
          e.preventDefault();
          toggleSplitMode();
          break;
        case "quick":
          e.preventDefault();
          openQuickAdd();
          break;
        default:
          break;
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, paymentMethod, cashReceivedValue, customerPhone, saving, total, creditCustomerId, splitMode, splitPayments, customerName, search, keys]);

  const PAYMENT_OPTIONS: [PaymentMethod, string, (p: { className?: string }) => React.JSX.Element][] = [
    ["dinheiro", "Dinheiro", IconBanknote],
    ["pix", "Pix", IconPix],
    ["cartao", "Cartão", IconCard],
    ["fiado", "Crediário", IconBook],
  ];

  return (
    <div className="relative overflow-hidden rounded-[22px] bg-[var(--pdv-bg,#000)]" style={pdvThemeStyle}>
      {pixCelebrate && pixCelebrate.amount > 0 && (
        <PixPaidCelebration key={pixCelebrate.key} amount={pixCelebrate.amount} onDone={() => setPixCelebrate(null)} />
      )}
      {/* Tela de descanso: só aparece com o caixa parado e livre — nunca por cima de venda, Pix esperando ou janela aberta */}
      <PdvIdleScreen
        enabled={store.pdv_idle_enabled !== false}
        minutes={store.pdv_idle_minutes ?? 1}
        style={store.pdv_idle_style ?? "todos"}
        blocked={
          cart.length > 0 ||
          !!interCharge ||
          !!pixQrImage ||
          saving ||
          quickAddOpen ||
          showShortcuts ||
          contagemOpen
        }
        name={store.name}
        brandColor={store.brand_color}
        accentColor={store.accent_color}
        onWake={focusSearch}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 -top-44 h-[520px] w-[520px] -translate-x-1/2 rounded-full opacity-50 blur-[90px]"
        style={{ background: "radial-gradient(circle, var(--pdv-glow-ok,rgba(52,232,140,0.16)), transparent 65%)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-36 top-56 h-[420px] w-[420px] rounded-full opacity-50 blur-[90px]"
        style={{ background: "radial-gradient(circle, rgba(92,172,255,0.14), transparent 65%)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -left-36 -bottom-16 h-[380px] w-[380px] rounded-full opacity-30 blur-[90px]"
        style={{ background: "radial-gradient(circle, var(--pdv-glow-warn,rgba(240,187,94,0.12)), transparent 65%)" }}
      />

      <div
        className={`relative grid grid-cols-1 gap-5 p-4 text-[var(--pdv-tx,#F5F3EF)] sm:p-6 ${
          layout.pos === "left" ? "lg:grid-cols-[var(--pdv-pw,400px)_1fr] lg:[&>*:first-child]:order-2" : "lg:grid-cols-[1fr_var(--pdv-pw,400px)]"
        }`}
        style={
          pdvTheme
            ? ({ ...(layout.zoom !== 100 ? { zoom: layout.zoom / 100 } : {}), ...(pdvTheme.pw ? { "--pdv-pw": `${pdvTheme.pw}px` } : {}) } as CSSProperties)
            : undefined
        }
      >
      <div className={layout.customOrder ? "flex flex-col" : undefined}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[var(--pdv-tx,#F5F3EF)]">
              PDV <span className="font-normal text-white/35">— venda no balcão</span>
            </h1>
            {sellerEmail && (
              <p className="mt-0.5 text-xs text-white/30">Vendendo como {sellerEmail}</p>
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setShowShortcuts((prev) => !prev)}
              style={layout.hideTop.has("atalhos") ? { display: "none" } : undefined}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.035] px-3 py-1.5 text-sm font-medium text-white/55 backdrop-blur-xl transition hover:bg-white/[0.06] hover:text-white/80"
            >
              <IconKeyboard className="h-4 w-4" />
              Atalhos
              <kbd className="ml-0.5 rounded bg-white/10 px-1 py-0.5 font-mono text-[10px] text-white/45">{keys.help}</kbd>
            </button>
            <button
              type="button"
              onClick={togglePaes}
              aria-pressed={paesMode}
              style={layout.hideTop.has("paes") ? { display: "none" } : undefined}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium backdrop-blur-xl transition ${
                paesMode
                  ? "border-[var(--mm-accent)]/50 bg-[var(--mm-accent)]/15 text-[var(--mm-accent)]"
                  : "border-white/[0.09] bg-white/[0.035] text-white/55 hover:bg-white/[0.06] hover:text-white/80"
              }`}
            >
              <span className={`relative inline-block h-4 w-7 rounded-full transition ${paesMode ? "bg-[var(--mm-accent)]" : "bg-white/15"}`}>
                <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${paesMode ? "left-[14px]" : "left-0.5"}`} />
              </span>
              Pães
            </button>
            {!layout.hideTop.has("repetir") && lastSale && lastSale.length > 0 && (
              <button
                onClick={repeatLastSale}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.035] px-3 py-1.5 text-sm font-medium text-white/55 backdrop-blur-xl transition hover:bg-white/[0.06] hover:text-white/80"
              >
                <IconRepeat className="h-4 w-4" />
                Repetir última venda
              </button>
            )}
          </div>
        </div>

        {showShortcuts && (
          <div className="mt-3 rounded-2xl border border-white/[0.09] bg-white/[0.035] p-4 backdrop-blur-xl">
            <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              {shortcutList(keys).map(([key, label]) => (
                <p key={key} className="flex items-center gap-2 text-white/50">
                  <kbd className="min-w-9 shrink-0 rounded-md bg-white/10 px-1.5 py-1 text-center font-mono text-xs font-semibold text-white/70">
                    {key}
                  </kbd>
                  {label}
                </p>
              ))}
            </div>
          </div>
        )}

        {caixaAberto === false && (
          <p className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--pdv-warn,#F0BB5E)]/25 bg-[var(--pdv-warn,#F0BB5E)]/10 px-3 py-2.5 text-sm text-[var(--pdv-warn,#F0BB5E)]">
            <IconWarning className="h-4 w-4 shrink-0" />
            O caixa de hoje ainda não foi aberto.{" "}
            <a href="/painel/caixa" className="font-semibold underline underline-offset-2">
              Abrir caixa
            </a>
          </p>
        )}

        {!isOnline && (
          <p className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--pdv-bad,#FF5C68)]/25 bg-[var(--pdv-bad,#FF5C68)]/10 px-3 py-2.5 text-sm text-[var(--pdv-bad,#FF5C68)]">
            <IconWarning className="h-4 w-4 shrink-0" />
            Sem internet — o PDV continua vendendo normal e guarda tudo pra sincronizar quando a conexão voltar.
          </p>
        )}

        {isOnline && pendingSaleCount > 0 && (
          <p className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--mm-accent)]/25 bg-[var(--mm-accent)]/10 px-3 py-2.5 text-sm text-[var(--mm-accent)]">
            <IconWarning className="h-4 w-4 shrink-0" />
            {syncing
              ? "Sincronizando vendas feitas sem internet…"
              : `${pendingSaleCount} venda${pendingSaleCount > 1 ? "s" : ""} ainda não sincronizada${pendingSaleCount > 1 ? "s" : ""}.`}
          </p>
        )}

        {paesMode && (
          <div className="mt-4 rounded-2xl border border-white/[0.09] bg-white/[0.035] p-3 backdrop-blur-xl">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wide text-white/40">Pães</p>
              <button
                type="button"
                onClick={openContagem}
                className="text-xs font-semibold text-white/50 underline underline-offset-2 hover:text-white/80"
              >
                Contagem do dia
              </button>
            </div>
            {breadProducts.length === 0 ? (
              <p className="text-sm text-white/40">
                {loadingProducts ? "Carregando…" : "Nenhum produto marcado como venda rápida ainda."}
              </p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
                {breadProducts.map((p) => {
                  const q = cart.find((l) => l.productId === p.id)?.quantity ?? 0;
                  const resta = p.stock - q;
                  return (
                    <div key={p.id} className="relative">
                      <button
                        type="button"
                        onClick={() => addToCart(p)}
                        className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-left transition hover:bg-white/[0.08] active:scale-[0.98]"
                      >
                        <span className="block pr-7 text-sm font-semibold leading-tight text-[var(--pdv-tx,#F5F3EF)]">{p.name}</span>
                        <span className="mt-1 block text-xs text-white/40">{formatCurrency(p.price)}</span>
                        <span className={`mt-1 block text-[11px] ${resta > 0 ? "text-white/30" : "text-[var(--pdv-bad,#FF5C68)]"}`}>
                          {resta > 0 ? `restam ${resta}` : "acabou"}
                        </span>
                      </button>
                      {q > 0 && (
                        <>
                          <span className="pointer-events-none absolute right-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-full bg-[var(--mm-accent)] px-1.5 text-sm font-bold text-[var(--pdv-ac-tx,#0A0A0C)]">
                            {q}
                          </span>
                          <button
                            type="button"
                            onClick={() => changeQuantity(p.id, -1)}
                            aria-label={`Tirar um ${p.name}`}
                            className="absolute bottom-1.5 right-1.5 rounded-md border border-white/15 bg-black/40 px-2 text-sm leading-6 text-white/70 hover:text-white"
                          >
                            −
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {contagemOpen && (
              <div className="mt-3 border-t border-white/[0.06] pt-3">
                <p className="mb-2 text-xs text-white/40">
                  Quantos pães chegaram hoje? O número digitado substitui o estoque atual de cada pão (deixe em branco o que não mudou).
                </p>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2">
                  {breadProducts.map((p) => (
                    <label key={p.id} className="flex items-center justify-between gap-2 text-xs text-white/60">
                      <span className="truncate">{p.name}</span>
                      <input
                        inputMode="numeric"
                        value={contagemDraft[p.id] ?? ""}
                        onChange={(e) => setContagemDraft((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder={String(p.stock)}
                        className="w-16 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-center text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                      />
                    </label>
                  ))}
                </div>
                {contagemError && <p className="mt-2 text-xs text-[var(--pdv-bad,#FF5C68)]">{contagemError}</p>}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {needsPin && (
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={contagemPinDraft}
                      onChange={(e) => {
                        setContagemPinDraft(e.target.value);
                        setContagemError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          saveContagem();
                        }
                      }}
                      placeholder="Senha"
                      aria-label="Senha de configuração"
                      className="w-24 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-center text-sm font-semibold tracking-widest text-[var(--pdv-tx,#F5F3EF)] placeholder:tracking-normal placeholder:text-white/25 focus:border-[var(--pdv-warn,#F0BB5E)]/50 focus:outline-none"
                    />
                  )}
                  <button
                    type="button"
                    onClick={saveContagem}
                    disabled={contagemSaving}
                    className="rounded-lg bg-[var(--pdv-fin,#F0BB5E)] px-3 py-1.5 text-sm font-semibold text-[var(--pdv-fin-tx,#000)] transition hover:brightness-110 disabled:opacity-60"
                  >
                    {contagemSaving ? "Salvando…" : "Salvar contagem"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setContagemOpen(false)}
                    className="rounded-lg px-3 py-1.5 text-sm text-white/40 transition hover:text-white/70"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="relative mt-4" style={blk("l", "busca")}>
          <IconSearch className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white/30" />
          <input
            ref={searchInputRef}
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Buscar por nome ou passar código de barras…"
            autoComplete="off"
            className="w-full rounded-xl border border-white/[0.09] bg-white/[0.035] py-3.5 pl-11 pr-4 text-base text-[var(--pdv-tx,#F5F3EF)] backdrop-blur-xl transition placeholder:text-white/25 focus:border-[var(--mm-accent)]/50 focus:outline-none focus:ring-2 focus:ring-[var(--mm-accent)]/15"
          />

          {search.trim() && (
            <div className="absolute z-10 mt-1.5 w-full overflow-hidden rounded-xl border border-white/10 bg-[var(--pdv-pop,#141414)] shadow-2xl shadow-black/50">
              {loadingProducts ? (
                <p className="px-4 py-3 text-sm text-white/40">Carregando…</p>
              ) : filtered.length > 0 || filteredKits.length > 0 ? (
                <>
                  <p className="border-b border-white/[0.06] bg-white/[0.03] px-4 py-1.5 text-xs text-white/40">
                    {matches.length > filtered.length
                      ? `Mostrando ${filtered.length} de ${matches.length} produtos — digite mais uma palavra pra afinar`
                      : `${filtered.length + filteredKits.length} resultado${filtered.length + filteredKits.length === 1 ? "" : "s"}`}
                    {filtered.length + filteredKits.length > 1 ? " · role a lista ou use ↑ ↓ e Enter" : ""}
                  </p>
                  <div className="max-h-[55vh] overflow-y-auto overscroll-contain">
                  {filtered.map((p, i) => (
                    <button
                      key={p.id}
                      id={`pdv-res-${i}`}
                      onClick={() => addToCart(p, qtyPrefix?.qty)}
                      onMouseMove={() => setHighlight(i)}
                      className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition ${highlight === i ? "bg-white/[0.10]" : ""}`}
                    >
                      <span className="flex items-center gap-1.5 text-[var(--pdv-tx,#F5F3EF)]">
                        {p.name}
                        {p.sold_by_weight && <IconScale className="h-3.5 w-3.5 text-white/30" />}
                      </span>
                      <span className="shrink-0 text-white/40">
                        {formatCurrency(
                          p.on_offer && p.offer_price != null && (!p.offer_ends_at || new Date(p.offer_ends_at) > new Date())
                            ? p.offer_price
                            : p.price,
                        )}
                        {p.sold_by_weight ? "/kg" : ""} · estoque{" "}
                        {Number.isInteger(p.stock) ? p.stock : p.stock.toFixed(3)}
                      </span>
                    </button>
                  ))}
                  {filteredKits.map((k, i) => (
                    <button
                      key={k.id}
                      id={`pdv-res-${filtered.length + i}`}
                      onClick={() => addKitToCart(k, qtyPrefix?.qty)}
                      onMouseMove={() => setHighlight(filtered.length + i)}
                      disabled={k.buildable <= 0}
                      className={`flex w-full items-center justify-between border-t border-white/[0.06] px-4 py-2.5 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${highlight === filtered.length + i ? "bg-white/[0.10]" : ""}`}
                    >
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#B98CFF]/15 px-2 py-0.5 text-xs font-semibold text-[#B98CFF]">
                        Kit
                      </span>
                      <span className="min-w-0 flex-1 truncate px-2 text-[var(--pdv-tx,#F5F3EF)]">{k.name}</span>
                      <span className="shrink-0 text-white/40">
                        {formatCurrency(k.price)} · {k.buildable > 0 ? `dá pra montar ${k.buildable}` : "sem estoque"}
                      </span>
                    </button>
                  ))}
                  </div>
                  {qtyPrefix && (
                    <p className="flex items-center gap-1.5 border-t border-white/[0.06] bg-white/[0.03] px-4 py-1.5 text-xs text-white/40">
                      {qtyPrefix.mode === "peso" ? (
                        <>
                          <IconScale className="h-3.5 w-3.5" /> Vai adicionar {qtyPrefix.qty.toFixed(3)} kg do produto escolhido
                        </>
                      ) : (
                        `Vai adicionar ${qtyPrefix.qty} unidades do produto escolhido`
                      )}
                    </p>
                  )}
                </>
              ) : (
                <div className="px-4 py-3">
                  <p className="text-sm text-white/40">
                    Nenhum produto encontrado pra &quot;{search.trim()}&quot;.
                  </p>
                  {!quickAddOpen ? (
                    <button
                      onClick={openQuickAdd}
                      className="mt-2 text-sm font-semibold text-[var(--mm-accent)] hover:underline"
                    >
                      Cadastrar rápido <kbd className="ml-0.5 rounded bg-white/10 px-1 py-0.5 font-mono text-[10px] text-white/45">{keys.quick}</kbd>
                    </button>
                  ) : (
                    <form onSubmit={handleQuickAdd} className="mt-2 flex flex-col gap-2">
                      <input
                        value={quickAddName}
                        onChange={(e) => setQuickAddName(e.target.value)}
                        placeholder="Nome do produto"
                        autoFocus
                        className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={quickAddBarcode}
                          onChange={(e) => setQuickAddBarcode(e.target.value)}
                          placeholder="Código de barras (opcional)"
                          className="w-40 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                        />
                        <input
                          value={quickAddPrice}
                          onChange={(e) => setQuickAddPrice(e.target.value)}
                          placeholder="Preço (R$)"
                          inputMode="decimal"
                          className="w-28 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                        />
                        <input
                          value={quickAddCost}
                          onChange={(e) => setQuickAddCost(e.target.value)}
                          placeholder="Custo (opcional)"
                          inputMode="decimal"
                          className="w-28 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                        />
                        <input
                          value={quickAddStock}
                          onChange={(e) => setQuickAddStock(e.target.value)}
                          placeholder={quickAddSoldByWeight ? "Estoque (kg)" : "Estoque"}
                          inputMode="decimal"
                          className="w-24 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                        />
                        <select
                          value={quickAddCategory}
                          onChange={(e) => setQuickAddCategory(e.target.value)}
                          className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)]"
                        >
                          <option value="">Categoria (opcional)</option>
                          {categories.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <label className="flex items-center gap-1.5 text-xs text-white/45">
                          <input
                            type="checkbox"
                            checked={quickAddSoldByWeight}
                            onChange={(e) => setQuickAddSoldByWeight(e.target.checked)}
                            className="h-4 w-4 rounded border-white/20 bg-transparent"
                          />
                          <IconScale className="h-3.5 w-3.5" /> por kg
                        </label>
                        <button
                          type="submit"
                          disabled={quickAddSaving}
                          className="rounded-lg bg-[var(--pdv-fin,#F0BB5E)] px-3 py-1.5 text-sm font-semibold text-[var(--pdv-fin-tx,#241705)] disabled:opacity-60"
                        >
                          {quickAddSaving ? "Salvando…" : "Salvar e adicionar"}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div style={blk("l", "carrinho")}>
        {cart.length > 0 && (
          <div className="mt-3 flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wide text-white/30">
              {cart.length} {cart.length === 1 ? "item" : "itens"} no carrinho
            </p>
            <button
              onClick={cancelSale}
              className="inline-flex items-center gap-1 text-sm font-medium text-[var(--pdv-bad,#FF5C68)] hover:underline"
            >
              <IconTrash className="h-3.5 w-3.5" />
              Cancelar venda
            </button>
          </div>
        )}

        <div className="mt-2 space-y-2">
          {cart.length === 0 && (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-white/[0.09] bg-white/[0.025] px-4 py-12 text-center backdrop-blur-xl">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.05]">
                <IconCart className="h-7 w-7 text-white/25" />
              </span>
              <p className="text-sm text-white/40">
                Carrinho vazio — busque um produto acima pra começar a venda.
              </p>
            </div>
          )}
          {cart.map((line) => (
            <div
              key={line.productId}
              className="rounded-2xl border border-white/[0.09] bg-white/[0.035] p-3.5 backdrop-blur-xl"
            >
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-[var(--pdv-tx,#F5F3EF)]">{line.name}</p>
                <p className="text-sm text-white/40">
                  {formatCurrency(line.priceOverride ?? line.price)} {line.soldByWeight ? "/kg" : "un."}
                </p>
                {!line.quick && line.quantity > line.stock && (
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <p className="inline-flex items-center gap-1 rounded-full bg-[var(--pdv-bad,#FF5C68)]/10 px-2 py-0.5 text-xs font-medium text-[var(--pdv-bad,#FF5C68)]">
                      <IconWarning className="h-3 w-3" />
                      Só tem {line.soldByWeight ? line.stock.toFixed(3) : line.stock} em estoque
                    </p>
                    {!line.isKit && (
                      <button
                        type="button"
                        onClick={() => openStockAdd(line)}
                        className="text-xs font-semibold text-[var(--pdv-warn,#F0BB5E)] underline underline-offset-2 transition hover:brightness-110"
                      >
                        Adicionar ao estoque
                      </button>
                    )}
                  </div>
                )}
                {!line.quick && line.quantity <= line.stock && line.quantity === line.stock && (
                  <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-[var(--pdv-warn,#F0BB5E)]/10 px-2 py-0.5 text-xs font-medium text-[var(--pdv-warn,#F0BB5E)]">
                    <IconWarning className="h-3 w-3" />
                    Vai zerar o estoque
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                <div className="flex items-center gap-1.5 rounded-lg border border-white/10 p-1">
                  <button
                    onClick={() => changeQuantity(line.productId, line.soldByWeight ? -0.1 : -1)}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none text-white/55 transition hover:bg-white/10"
                    aria-label="Diminuir quantidade"
                  >
                    −
                  </button>
                  {line.soldByWeight ? (
                    <input
                      type="text"
                      inputMode="decimal"
                      defaultValue={line.quantity.toFixed(3)}
                      key={line.quantity}
                      onBlur={(e) => {
                        const parsed = Number(e.target.value.replace(",", "."));
                        if (Number.isFinite(parsed) && parsed > 0) setQuantityDirect(line.productId, parsed);
                        else e.target.value = line.quantity.toFixed(3);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                      }}
                      className="w-16 rounded-md border border-transparent bg-transparent text-center text-sm font-semibold tabular-nums text-[var(--pdv-tx,#F5F3EF)] focus:border-white/20 focus:bg-white/[0.06] focus:outline-none"
                      aria-label="Peso em kg"
                    />
                  ) : (
                    <span className="w-16 text-center text-sm font-semibold tabular-nums text-[var(--pdv-tx,#F5F3EF)]">
                      {formatQty(line)}
                    </span>
                  )}
                  <button
                    onClick={() => changeQuantity(line.productId, line.soldByWeight ? 0.1 : 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none text-white/55 transition hover:bg-white/10"
                    aria-label="Aumentar quantidade"
                  >
                    +
                  </button>
                </div>
                <p className="w-20 shrink-0 text-right font-semibold tabular-nums text-[var(--pdv-tx,#F5F3EF)]">
                  {formatCurrency(pdvLineTotal(line, line.quantity, paymentMethod, splitMode))}
                </p>
                <div className="flex shrink-0 items-center">
                  <button
                    onClick={() => openPriceEditor(line)}
                    aria-label="Alterar preço do item"
                    title="Alterar preço"
                    className={`rounded-lg p-1.5 transition hover:bg-[var(--pdv-warn,#F0BB5E)]/10 hover:text-[var(--pdv-warn,#F0BB5E)] ${
                      editingPriceId === line.productId ? "text-[var(--pdv-warn,#F0BB5E)]" : "text-white/30"
                    }`}
                  >
                    <IconPencil className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => removeLine(line.productId)}
                    aria-label="Remover item"
                    className="rounded-lg p-1.5 text-white/30 transition hover:bg-[var(--pdv-bad,#FF5C68)]/10 hover:text-[var(--pdv-bad,#FF5C68)]"
                  >
                    <IconTrash className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
            {stockAddId === line.productId && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                <label className="text-sm text-white/55" htmlFor={`stock-${line.productId}`}>
                  Adicionar quantas {line.soldByWeight ? "kg" : "unidades"} ao estoque?
                </label>
                <input
                  id={`stock-${line.productId}`}
                  autoFocus
                  type="text"
                  inputMode="decimal"
                  value={stockAddDraft}
                  onChange={(e) => {
                    setStockAddDraft(e.target.value);
                    setStockAddError(null);
                  }}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmStockAdd(line);
                    } else if (e.key === "Escape") {
                      setStockAddId(null);
                      focusSearch();
                    }
                  }}
                  className="w-24 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-center text-sm font-semibold tabular-nums text-[var(--pdv-tx,#F5F3EF)] focus:border-[var(--pdv-warn,#F0BB5E)]/50 focus:outline-none"
                />
                {needsPin && (
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={stockPinDraft}
                    onChange={(e) => {
                      setStockPinDraft(e.target.value);
                      setStockAddError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        confirmStockAdd(line);
                      } else if (e.key === "Escape") {
                        setStockAddId(null);
                        focusSearch();
                      }
                    }}
                    placeholder="Senha"
                    aria-label="Senha de configuração"
                    className="w-24 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-center text-sm font-semibold tracking-widest text-[var(--pdv-tx,#F5F3EF)] placeholder:tracking-normal placeholder:text-white/25 focus:border-[var(--pdv-warn,#F0BB5E)]/50 focus:outline-none"
                  />
                )}
                <button
                  type="button"
                  onClick={() => confirmStockAdd(line)}
                  disabled={stockAddSaving}
                  className="rounded-lg bg-[var(--pdv-fin,#F0BB5E)] px-3 py-1.5 text-sm font-semibold text-[var(--pdv-fin-tx,#000)] transition hover:brightness-110 disabled:opacity-60"
                >
                  {stockAddSaving ? "Salvando…" : "Adicionar"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockAddId(null);
                    focusSearch();
                  }}
                  className="rounded-lg px-3 py-1.5 text-sm text-white/40 transition hover:text-white/70"
                >
                  Cancelar
                </button>
                {stockAddError && <p className="w-full text-xs text-[var(--pdv-bad,#FF5C68)]">{stockAddError}</p>}
              </div>
            )}
            {editingPriceId === line.productId && (
              <div className="mt-3 space-y-2.5 border-t border-white/[0.06] pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-sm text-white/55" htmlFor={`price-${line.productId}`}>
                    Novo preço {line.soldByWeight ? "por kg" : "da unidade"}
                  </label>
                  <div className="flex items-center rounded-lg border border-white/10 bg-white/[0.04] px-2.5 focus-within:border-[var(--pdv-warn,#F0BB5E)]/50">
                    <span className="text-sm text-white/40">R$</span>
                    <input
                      id={`price-${line.productId}`}
                      autoFocus
                      type="text"
                      inputMode="decimal"
                      value={priceDraft}
                      onChange={(e) => setPriceDraft(e.target.value)}
                      onFocus={(e) => e.currentTarget.select()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          confirmPriceDraft(line);
                        } else if (e.key === "Escape") {
                          setEditingPriceId(null);
                          focusSearch();
                        }
                      }}
                      className="w-24 bg-transparent px-2 py-1.5 text-sm font-semibold tabular-nums text-[var(--pdv-tx,#F5F3EF)] focus:outline-none"
                    />
                  </div>
                </div>

                {!line.isKit && (
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <label className="flex items-center gap-1.5 text-white/60">
                      <input
                        type="radio"
                        name={`scope-${line.productId}`}
                        checked={priceScope === "once"}
                        onChange={() => setPriceScope("once")}
                        className="accent-[var(--pdv-fin,#F0BB5E)]"
                      />
                      Só nessa venda
                    </label>
                    <label className="flex items-center gap-1.5 text-white/60">
                      <input
                        type="radio"
                        name={`scope-${line.productId}`}
                        checked={priceScope === "always"}
                        onChange={() => setPriceScope("always")}
                        className="accent-[var(--pdv-fin,#F0BB5E)]"
                      />
                      Em todas as vendas (muda o cadastro)
                    </label>
                  </div>
                )}

                {priceScope === "always" && !line.isKit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-sm text-white/55" htmlFor={`cost-${line.productId}`}>
                      Novo custo (opcional)
                    </label>
                    <div className="flex items-center rounded-lg border border-white/10 bg-white/[0.04] px-2.5 focus-within:border-[var(--pdv-warn,#F0BB5E)]/50">
                      <span className="text-sm text-white/40">R$</span>
                      <input
                        id={`cost-${line.productId}`}
                        type="text"
                        inputMode="decimal"
                        value={costDraft}
                        onChange={(e) => setCostDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            confirmPriceDraft(line);
                          }
                        }}
                        className="w-24 bg-transparent px-2 py-1.5 text-sm font-semibold tabular-nums text-[var(--pdv-tx,#F5F3EF)] focus:outline-none"
                      />
                    </div>
                    {needsPin && (
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        value={pricePinDraft}
                        onChange={(e) => {
                          setPricePinDraft(e.target.value);
                          setPriceError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            confirmPriceDraft(line);
                          }
                        }}
                        placeholder="Senha"
                        aria-label="Senha de configuração"
                        className="w-24 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-center text-sm font-semibold tracking-widest text-[var(--pdv-tx,#F5F3EF)] placeholder:tracking-normal placeholder:text-white/25 focus:border-[var(--pdv-warn,#F0BB5E)]/50 focus:outline-none"
                      />
                    )}
                  </div>
                )}

                {priceError && <p className="text-xs text-[var(--pdv-bad,#FF5C68)]">{priceError}</p>}

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => confirmPriceDraft(line)}
                    disabled={priceSaving}
                    className="rounded-lg bg-[var(--pdv-fin,#F0BB5E)] px-3 py-1.5 text-sm font-semibold text-[var(--pdv-fin-tx,#000)] transition hover:brightness-110 disabled:opacity-60"
                  >
                    {priceSaving ? "Salvando…" : "Aplicar"}
                  </button>
                  <button
                    onClick={() => {
                      setEditingPriceId(null);
                      focusSearch();
                    }}
                    className="rounded-lg px-3 py-1.5 text-sm text-white/40 transition hover:text-white/70"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
            </div>
          ))}
        </div>
        </div>

        {recentSales.length > 0 && (
          <details style={blk("l", "vendas")} className="mt-6 overflow-hidden rounded-2xl border border-white/[0.09] bg-white/[0.035] backdrop-blur-xl">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-white/55">
              Vendas de hoje no balcão <span className="text-white/30">({recentSales.length})</span>
            </summary>
            <div className="space-y-1 border-t border-white/[0.06] px-4 py-3 text-sm">
              {recentSales.map((sale) => (
                <div key={sale.id}>
                <div className="flex items-center justify-between gap-2 text-white/40">
                  <span className={sale.status === "cancelado" ? "line-through opacity-50" : ""}>
                    {new Date(sale.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                    {" · "}
                    {sale.payment_method === "dividido" && sale.payment_split
                      ? sale.payment_split
                          .map((p) => `${PAYMENT_LABELS[p.method] ?? p.method} ${formatCurrency(p.amount)}`)
                          .join(" + ")
                      : sale.payment_method
                        ? PAYMENT_LABELS[sale.payment_method] ?? sale.payment_method
                        : "—"}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`font-medium tabular-nums ${sale.status === "cancelado" ? "text-white/30 line-through" : "text-[var(--pdv-tx,#F5F3EF)]"}`}
                    >
                      {formatCurrency(sale.total)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenSaleId((open) => (open === sale.id ? null : sale.id))}
                      aria-expanded={openSaleId === sale.id}
                      aria-label={`Ver os itens da venda de ${formatCurrency(sale.total)}`}
                      title="Ver os itens dessa venda"
                      className={`rounded-lg p-1.5 transition hover:bg-white/10 hover:text-[var(--pdv-tx,#F5F3EF)] ${
                        openSaleId === sale.id ? "bg-white/10 text-[var(--pdv-tx,#F5F3EF)]" : "text-white/45"
                      }`}
                    >
                      <IconEye className="h-4 w-4" />
                    </button>
                    {sale.status === "cancelado" ? (
                      <span className="text-xs text-[var(--pdv-bad,#FF5C68)]">estornada</span>
                    ) : (
                      canVoidSales && (
                        <button
                          onClick={() => voidSale(sale)}
                          disabled={voidingSaleId === sale.id}
                          className="text-xs font-medium text-[var(--pdv-bad,#FF5C68)] hover:underline disabled:opacity-50"
                        >
                          {voidingSaleId === sale.id ? "Estornando…" : "Estornar"}
                        </button>
                      )
                    )}
                  </div>
                </div>
                {openSaleId === sale.id && (
                  <ul className="mb-2 mt-1 space-y-1 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-white/60">
                    {(sale.items ?? []).map((item, i) => (
                      <li key={i} className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="tabular-nums text-[var(--pdv-tx,#F5F3EF)]">
                            {item.sold_by_weight
                              ? `${item.quantity.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} kg`
                              : `${item.quantity}x`}
                          </span>{" "}
                          {item.name}
                          <span className="text-white/30">
                            {" "}
                            ({formatCurrency(item.price)} {item.sold_by_weight ? "o kg" : "cada"})
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums">{formatCurrency(item.line_total ?? item.price * item.quantity)}</span>
                      </li>
                    ))}
                    {Number(sale.discount_amount) > 0 && (
                      <li className="flex justify-between gap-3 border-t border-white/[0.06] pt-1">
                        <span>Desconto</span>
                        <span className="shrink-0 tabular-nums">− {formatCurrency(Number(sale.discount_amount))}</span>
                      </li>
                    )}
                  </ul>
                )}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      <div className={`h-fit rounded-2xl border border-white/[0.09] bg-white/[0.035] p-5 backdrop-blur-xl${layout.customOrder ? " flex flex-col" : ""}`}>
        {success && (
          <div
            className={`mb-4 rounded-xl border p-3.5 text-sm ${
              success.offline
                ? "border-[var(--pdv-warn,#F0BB5E)]/25 bg-[var(--pdv-warn,#F0BB5E)]/10 text-[var(--pdv-warn,#F0BB5E)]"
                : "border-[var(--pdv-ok,#34E88C)]/25 bg-[var(--pdv-ok,#34E88C)]/10 text-[var(--pdv-ok,#34E88C)]"
            }`}
          >
            <p className="flex items-center gap-1.5 font-semibold">
              <IconCheck className="h-4 w-4" />
              {success.offline ? "Venda guardada (sem internet)!" : "Venda registrada!"} {formatCurrency(success.total)}
            </p>
            {success.offline && (
              <p className="mt-0.5 pl-6">Vai sincronizar sozinha assim que a internet voltar.</p>
            )}
            {success.troco !== null && (
              <p className="mt-0.5 pl-6">Troco: {formatCurrency(Math.max(0, success.troco))}</p>
            )}
            <button
              onClick={() =>
                printReceipt(
                  success.items,
                  success.total,
                  success.method,
                  success.troco,
                  success.split,
                  success.subtotal,
                  success.discountAmount,
                )
              }
              className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium underline underline-offset-2"
            >
              <IconPrinter className="h-3.5 w-3.5" />
              Imprimir cupom
            </button>
          </div>
        )}

        <div className="mb-3 flex items-center justify-between gap-2" style={blk("r", "desconto")}>
          <p className="text-sm font-medium text-white/55">Desconto</p>
          <div className="flex items-center gap-1.5">
            <select
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value as "valor" | "percentual")}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)]"
            >
              <option value="valor" className="bg-[var(--pdv-pop,#141414)]">R$</option>
              <option value="percentual" className="bg-[var(--pdv-pop,#141414)]">%</option>
            </select>
            <input
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value)}
              placeholder="0"
              inputMode="decimal"
              className="w-20 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.09] bg-white/[0.035] p-4 text-center backdrop-blur-xl" style={blk("r", "total")}>
          {discountAmount > 0 && (
            <p className="text-sm text-white/30 line-through">{formatCurrency(subtotal)}</p>
          )}
          <p className="text-[11px] font-bold uppercase tracking-wide text-white/30">
            Total{discountAmount > 0 ? ` (desconto de ${formatCurrency(discountAmount)})` : ""}
          </p>
          <p
            className="my-0.5 text-4xl font-black tabular-nums tracking-tight"
            style={{
              backgroundImage: "linear-gradient(180deg, #EFFFF6 0%, var(--pdv-ok,#34E88C) 130%)",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              color: "transparent",
              textShadow: "0 0 40px var(--pdv-glow-ok3,rgba(52,232,140,0.3))",
            }}
          >
            {formatCurrency(total)}
          </p>
        </div>

        <div style={blk("r", "pagamento")}>
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium text-white/55">Forma de pagamento</p>
            <button
              onClick={toggleSplitMode}
              className={`inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2 ${
                splitMode ? "text-[var(--mm-accent)]" : "text-white/40"
              }`}
            >
              {splitMode ? (
                <>
                  <IconX className="h-3 w-3" /> Cancelar divisão
                </>
              ) : (
                <>
                  <IconSplit className="h-3.5 w-3.5" /> Dividir pagamento <kbd className="font-mono text-[10px]">{keys.split}</kbd>
                </>
              )}
            </button>
          </div>

          {!splitMode ? (
            <div className="grid grid-cols-2 gap-2">
              {PAYMENT_OPTIONS.map(([value, label, Icon]) => {
                const selected = paymentMethod === value;
                // cor própria por forma de pagamento (Configurações → Cores do PDV); desligado = como sempre foi
                const payColor = `var(--pdv-pay-${value === "dinheiro" ? "din" : value === "pix" ? "pix" : value === "cartao" ? "car" : "cre"})`;
                return (
                  <button
                    key={value}
                    onClick={() => selectPayment(value)}
                    style={
                      payOwn && selected
                        ? {
                            borderColor: `color-mix(in srgb, ${payColor} 35%, transparent)`,
                            backgroundColor: `color-mix(in srgb, ${payColor} 12%, transparent)`,
                            color: payColor,
                          }
                        : undefined
                    }
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition ${
                      selected
                        ? "border-[var(--mm-accent)]/35 bg-[var(--mm-accent)]/12 text-[var(--mm-accent)]"
                        : "border-white/10 bg-white/[0.02] text-white/55 hover:border-white/20 hover:bg-white/[0.05]"
                    }`}
                  >
                    {payOwn ? (
                      <span style={{ color: payColor }} className="inline-flex shrink-0">
                        <Icon className="h-4 w-4 shrink-0" />
                      </span>
                    ) : (
                      <Icon className={`h-4 w-4 shrink-0 ${selected ? "text-[var(--mm-accent)]" : "text-white/30"}`} />
                    )}
                    {label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-white/10 p-3">
              {splitPayments.map((row, i) => (
                <div key={i} className="flex items-center gap-2">
                  <select
                    value={row.method}
                    onChange={(e) => updateSplitRow(i, { method: e.target.value as PaymentMethod })}
                    className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-2 text-sm text-[var(--pdv-tx,#F5F3EF)]"
                  >
                    <option value="dinheiro" className="bg-[var(--pdv-pop,#141414)]">Dinheiro</option>
                    <option value="pix" className="bg-[var(--pdv-pop,#141414)]">Pix</option>
                    <option value="cartao" className="bg-[var(--pdv-pop,#141414)]">Cartão</option>
                    <option value="fiado" className="bg-[var(--pdv-pop,#141414)]">Crediário</option>
                  </select>
                  <input
                    value={row.amount}
                    onChange={(e) => updateSplitRow(i, { amount: e.target.value })}
                    placeholder="Valor (R$)"
                    inputMode="decimal"
                    className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                  />
                  {splitPayments.length > 2 && (
                    <button
                      onClick={() => removeSplitRow(i)}
                      aria-label="Remover forma de pagamento"
                      className="rounded-lg p-1.5 text-white/30 transition hover:bg-[var(--pdv-bad,#FF5C68)]/10 hover:text-[var(--pdv-bad,#FF5C68)]"
                    >
                      <IconX className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
              {splitPayments.length < 4 && (
                <button
                  onClick={addSplitRow}
                  className="text-xs font-medium text-[var(--mm-accent)] underline underline-offset-2"
                >
                  + Adicionar forma
                </button>
              )}
              <p
                className={`flex items-center gap-1.5 text-sm font-semibold ${
                  Math.abs(splitDiff) < 0.005
                    ? "text-[var(--pdv-ok,#34E88C)]"
                    : splitDiff > 0
                      ? "text-[var(--pdv-warn,#F0BB5E)]"
                      : "text-[var(--pdv-bad,#FF5C68)]"
                }`}
              >
                {Math.abs(splitDiff) < 0.005 ? (
                  <>
                    <IconCheck className="h-3.5 w-3.5" /> Bate certinho com o total
                  </>
                ) : splitDiff > 0 ? (
                  `Falta ${formatCurrency(splitDiff)}`
                ) : (
                  `Passou ${formatCurrency(-splitDiff)}`
                )}
              </p>
            </div>
          )}
        </div>

        {paymentMethod === "dinheiro" && (
          <div className="mt-4 space-y-2.5 rounded-xl border border-white/10 p-3.5">
            <div className="flex flex-wrap gap-1.5">
              {CASH_BUTTONS.map((value) => (
                <button
                  key={value}
                  onClick={() =>
                    setCashReceived((prev) => String((Number(prev.replace(",", ".")) || 0) + value))
                  }
                  className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1 text-sm font-medium text-white/60 transition hover:border-[var(--mm-accent)]/40 hover:text-[var(--mm-accent)]"
                >
                  +{formatCurrency(value)}
                </button>
              ))}
              <button
                onClick={() => setCashReceived(String(total))}
                className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1 text-sm font-medium text-white/60 transition hover:border-[var(--mm-accent)]/40 hover:text-[var(--mm-accent)]"
              >
                Valor exato
              </button>
            </div>
            <input
              value={cashReceived}
              onChange={(e) => setCashReceived(e.target.value)}
              placeholder="Valor recebido (R$)"
              inputMode="decimal"
              className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
            />
            <p className={`text-sm font-semibold tabular-nums ${troco < 0 ? "text-[var(--pdv-bad,#FF5C68)]" : "text-[var(--pdv-ok,#34E88C)]"}`}>
              Troco: {formatCurrency(Math.max(0, troco))}
              {troco < 0 && " (falta " + formatCurrency(-troco) + ")"}
            </p>
          </div>
        )}

        {((paymentMethod === "pix" && !splitMode) || (splitMode && pixAmount > 0)) && (
          <div className="mt-4 space-y-3 rounded-xl border border-white/10 p-3.5">
            {!store.pix_key_1 && !store.pix_key_2 && !mpOn ? (
              <p className="text-sm text-white/40">
                Nenhuma chave Pix cadastrada ainda — configure em Configurações.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {mpOn && (
                    <button
                      onClick={generateInterQr}
                      disabled={interLoading || pixQrLoading || pixAmount <= 0}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition disabled:opacity-60 ${
                        pixQrLabel === "Pix 1"
                          ? "border-[var(--pdv-ok,#34E88C)]/50 bg-[var(--pdv-ok,#34E88C)]/10 text-[var(--pdv-ok,#34E88C)]"
                          : "border-white/10 bg-white/[0.03] text-white/60 hover:border-[var(--pdv-ok,#34E88C)]/40 hover:text-[var(--pdv-ok,#34E88C)]"
                      }`}
                    >
                      {interLoading ? "Gerando…" : "Pix 1"}
                    </button>
                  )}
                  {store.pix_key_1 && !(mpOn) && (
                    <button
                      onClick={() => generatePixQr(store.pix_key_1!, store.pix_key_1_label || "Conta 1")}
                      disabled={pixQrLoading}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition disabled:opacity-60 ${
                        pixQrLabel === (store.pix_key_1_label || "Conta 1")
                          ? "border-[var(--pdv-ok,#34E88C)]/50 bg-[var(--pdv-ok,#34E88C)]/10 text-[var(--pdv-ok,#34E88C)]"
                          : "border-white/10 bg-white/[0.03] text-white/60 hover:border-[var(--pdv-ok,#34E88C)]/40 hover:text-[var(--pdv-ok,#34E88C)]"
                      }`}
                    >
                      {store.pix_key_1_label || "Conta 1"}
                    </button>
                  )}
                  {store.pix_key_2 && (
                    <button
                      onClick={() => generatePixQr(store.pix_key_2!, mpOn ? "Pix 2" : store.pix_key_2_label || "Conta 2")}
                      disabled={pixQrLoading}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition disabled:opacity-60 ${
                        pixQrLabel === (mpOn ? "Pix 2" : store.pix_key_2_label || "Conta 2")
                          ? "border-[var(--pdv-ok,#34E88C)]/50 bg-[var(--pdv-ok,#34E88C)]/10 text-[var(--pdv-ok,#34E88C)]"
                          : "border-white/10 bg-white/[0.03] text-white/60 hover:border-[var(--pdv-ok,#34E88C)]/40 hover:text-[var(--pdv-ok,#34E88C)]"
                      }`}
                    >
                      {mpOn ? "Pix 2" : store.pix_key_2_label || "Conta 2"}
                    </button>
                  )}
                </div>
                {pixQrLoading && <p className="text-sm text-white/40">Gerando QR…</p>}
                {pixQrImage && !pixQrLoading && (
                  <div className="flex flex-col items-center gap-2 rounded-xl bg-white p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={pixQrImage} alt={`QR Pix — ${pixQrLabel}`} className="h-56 w-56" />
                    <p className="text-sm font-semibold text-black">{formatCurrency(pixAmount)}</p>
                    {!interCharge && (
                      <p className="text-xs text-black/50">
                        Confirme o Pix no seu banco antes de finalizar a venda
                      </p>
                    )}
                    {interCharge?.status === "pendente" && (
                      <p className="text-xs font-medium text-black/60">Aguardando o pagamento…</p>
                    )}
                    {interCharge?.status === "pago" && (
                      <p className="rounded-lg bg-[#1FA463] px-3 py-1.5 text-sm font-bold text-white">
                        ✓ Pix recebido{interCharge.paidAmount != null ? " · " + formatCurrency(interCharge.paidAmount) : ""}{store.mp_pix_auto_finalize ? " — finalizando…" : ""}
                      </p>
                    )}
                    {(interCharge?.status === "expirado" || interCharge?.status === "cancelado") && (
                      <p className="text-xs font-semibold text-[#C0392B]">
                        Esse QR venceu. Gere um novo pelo botão acima.
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {(paymentMethod === "fiado" || (splitMode && splitHasFiado)) && (
          <div className="mt-4 space-y-2.5 rounded-xl border border-white/10 p-3.5">
            <div className="relative">
              <input
                ref={creditSearchRef}
                value={creditSearch}
                onChange={(e) => {
                  setCreditSearch(e.target.value);
                  if (creditCustomerId) {
                    setCreditCustomerId(null);
                    setCreditWarning(null);
                    setCustomerName("");
                    setCustomerPhone("");
                  }
                }}
                placeholder="Buscar cliente já cadastrado no crediário"
                autoComplete="off"
                className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
              />
              {!creditCustomerId && creditMatches.length > 0 && (
                <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-white/10 bg-[var(--pdv-pop,#141414)] shadow-2xl shadow-black/50">
                  {creditMatches.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => selectCreditCustomer(c)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-white/[0.06]"
                    >
                      <span className="text-[var(--pdv-tx,#F5F3EF)]">{c.name}</span>
                      <span className="text-white/40">{c.phone}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {creditCustomerId ? (
              <>
                <p className="flex items-center gap-1.5 rounded-lg bg-[var(--pdv-ok,#34E88C)]/10 px-3 py-2 text-sm text-[var(--pdv-ok,#34E88C)]">
                  <IconCheck className="h-4 w-4 shrink-0" />
                  Cliente encontrado: {customerName} · {customerPhone}
                </p>
                {creditWarning && (
                  <p className="flex items-center gap-1.5 rounded-lg bg-[var(--pdv-warn,#F0BB5E)]/10 px-3 py-2 text-sm text-[var(--pdv-warn,#F0BB5E)]">
                    <IconWarning className="h-4 w-4 shrink-0" />
                    Esse cliente já está atrasado no fiado há {creditWarning.daysLate} dias
                    {creditWarning.blocked ? " e está bloqueado na vitrine" : ""} — decida se vende fiado de novo.
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-xs text-white/40">
                  Cliente novo? Preencha os dados abaixo pra cadastrar.
                </p>
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Nome do cliente"
                  className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                />
                <div className="flex gap-2">
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="WhatsApp do cliente (obrigatório pra cliente novo)"
                    className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[var(--pdv-tx,#F5F3EF)] placeholder:text-white/25"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      // Cliente de confiança sem celular: gera um número
                      // fictício ÚNICO (não um fixo repetido), senão todo
                      // cliente sem telefone viraria "a mesma pessoa" no
                      // sistema e as dívidas de fiado se misturariam.
                      setCustomerPhone(
                        "000" + Math.floor(10000000 + Math.random() * 90000000).toString(),
                      )
                    }
                    className="shrink-0 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white/70 hover:bg-white/[0.08]"
                  >
                    Sem telefone
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {breadFiadoBlocked && (
          <div className="mt-3 rounded-lg bg-[var(--pdv-bad,#FF5C68)]/10 px-3 py-2 text-sm text-[var(--pdv-bad,#FF5C68)]">
            <p className="flex items-start gap-1.5 font-medium">
              <IconWarning className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Pão não entra no crediário. Os pães somam {formatCurrency(breadTotal)} e precisam ser pagos agora
                {fiadoMax > 0
                  ? ` — só ${formatCurrency(fiadoMax)} (o resto da compra) pode ir pro crediário.`
                  : ". Escolha Dinheiro, Pix ou Cartão."}
              </span>
            </p>
            {fiadoMax > 0 && (
              <button
                type="button"
                onClick={applyBreadSplit}
                className="mt-2 rounded-md border border-[var(--pdv-bad,#FF5C68)]/40 px-2.5 py-1 text-xs font-semibold transition hover:bg-[var(--pdv-bad,#FF5C68)]/10"
              >
                Pagar {formatCurrency(breadTotal)} dos pães agora e {formatCurrency(fiadoMax)} no crediário
              </button>
            )}
          </div>
        )}

        {error && (
          <p className="mt-3 flex items-center gap-1.5 text-sm text-[var(--pdv-bad,#FF5C68)]">
            <IconWarning className="h-4 w-4 shrink-0" />
            {error}
          </p>
        )}
        </div>

        <button
          onClick={handleFinalize}
          style={blk("r", "finalizar")}
          disabled={!canFinalize}
          className="mt-4 w-full rounded-xl bg-[var(--pdv-fin,#F0BB5E)] px-4 py-3.5 text-base font-bold text-[var(--pdv-fin-tx,#241705)] shadow-[0_0_30px_var(--pdv-fin-glow,rgba(240,187,94,0.25))] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-30 disabled:shadow-none disabled:hover:brightness-100"
        >
          {saving ? "Registrando…" : "Finalizar venda"}
        </button>
      </div>
      </div>
    </div>
  );
}
