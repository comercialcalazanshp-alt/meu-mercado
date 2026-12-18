"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { StoreContext, type Store } from "@/lib/store-context";
import { sanitizeTheme, themeStyle } from "@/lib/pdv-theme";

type OrderNotification = {
  id: string;
  customerName: string;
  total: number;
};

const SOUND_MUTED_KEY = "mm_order_sound_muted";

function formatCurrency(value: number) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    [880, 1108].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.15;
      gain.gain.setValueAtTime(0.15, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.35);
    });
  } catch {
    // navegador sem suporte a Web Audio — só perde o som, o toast continua aparecendo
  }
}

const CAIXA_ALLOWED_PATHS = new Set(["/painel/pdv", "/painel/caixa"]);
const ENTREGADOR_ALLOWED_PATHS = new Set(["/painel/entregas"]);
// Módulos operacionais (venda, estoque, atendimento) não fazem sentido no
// painel do Hub — cada afiliado tem o dele, próprio, gerando os dados dele.
// O Hub só orquestra o marketplace (Início, Dashboard, Afiliados etc).
const HUB_HIDDEN_PATHS = new Set([
  "/painel/alertas",
  "/painel/pdv",
  "/painel/caixa",
  "/painel/produtos",
  "/painel/kits",
  "/painel/assinaturas",
  "/painel/receitas",
  "/painel/banners",
  "/painel/ofertas",
  "/painel/raspadinha",
  "/painel/cupons",
  "/painel/cashback",
  "/painel/mensagens",
  "/painel/cartaz",
  "/painel/avaliacoes",
  "/painel/reclamacoes",
  "/painel/bairros",
  "/painel/clientes",
  "/painel/fiado",
  "/painel/campanhas",
  "/painel/pedidos",
  "/painel/entregas",
  "/painel/catalogo",
  "/painel/relatorios",
  "/painel/trafego",
]);

const NAV_ITEMS = [
  { href: "/painel", label: "Início" },
  { href: "/painel/assistente", label: "Assistente" },
  { href: "/painel/dashboard", label: "Dashboard" },
  { href: "/painel/alertas", label: "Alertas" },
  { href: "/painel/pdv", label: "PDV" },
  { href: "/painel/caixa", label: "Caixa" },
  { href: "/painel/produtos", label: "Produtos" },
  { href: "/painel/kits", label: "Kits" },
  { href: "/painel/assinaturas", label: "Assinaturas" },
  { href: "/painel/receitas", label: "Receitas" },
  { href: "/painel/banners", label: "Banners" },
  { href: "/painel/ofertas", label: "Ofertas" },
  { href: "/painel/raspadinha", label: "Raspadinha" },
  { href: "/painel/cupons", label: "Cupons" },
  { href: "/painel/bairros", label: "Frete" },
  { href: "/painel/clientes", label: "Clientes" },
  { href: "/painel/despesas", label: "Despesas" },
  { href: "/painel/cashback", label: "Cashback" },
  { href: "/painel/mensagens", label: "Mensagens" },
  { href: "/painel/campanhas", label: "Campanhas" },
  { href: "/painel/pedidos", label: "Pedidos" },
  { href: "/painel/entregas", label: "Entregas" },
  { href: "/painel/afiliados", label: "Afiliados" },
  { href: "/painel/financas", label: "Finanças" },
  { href: "/painel/moderacao", label: "Moderação" },
  { href: "/painel/reputacao", label: "Reputação" },
  { href: "/painel/relatorios", label: "Relatórios" },
  { href: "/painel/avaliacoes", label: "Avaliações" },
  { href: "/painel/reclamacoes", label: "Reclamações" },
  { href: "/painel/trafego", label: "Tráfego" },
  { href: "/painel/cartaz", label: "Cartaz" },
  { href: "/painel/catalogo", label: "Catálogo PDF" },
  { href: "/painel/parceria", label: "Parceria" },
  { href: "/painel/ajuda", label: "Ajuda" },
  { href: "/painel/equipe", label: "Equipe" },
  { href: "/painel/configuracoes", label: "⚙️ Configurações" },
];

// Deixa a cor de destaque (Configurações → Aparência) disponível como
// variável CSS pra qualquer classe Tailwind arbitrária tipo
// `text-[var(--mm-accent)]` — usado no PDV, que já usa muita classe
// arbitrária com a cor fixa antiga (#5CACFF) em vez de computar a cor em
// JS como o Dashboard/Clientes fazem.
function accentStyle(store: Store | null): CSSProperties {
  const accent = store?.accent_color && /^#[0-9a-fA-F]{6}$/.test(store.accent_color) ? store.accent_color : "#5CACFF";
  return { "--mm-accent": accent } as CSSProperties;
}

// Moldura da tela do PDV (faixa de cima e fundo): segue as cores personalizadas
// (Configurações → Cores do PDV) quando o liga/desliga está ligado; senão fica como sempre foi.
function pdvPageStyle(store: Store | null): CSSProperties {
  const base = accentStyle(store);
  if (!store?.pdv_theme_enabled) return base;
  return { ...base, ...themeStyle(sanitizeTheme(store.pdv_theme), store.accent_color) };
}

export default function PainelLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [store, setStore] = useState<Store | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "sem-loja">("loading");
  const [role, setRole] = useState<"completo" | "caixa" | "entregador">("completo");
  // Só quem já é Hub (existe uma linha em affiliate_settings) vê o item
  // "Afiliados" no menu — uma loja comum não gerencia parceiros. Virar Hub
  // pela primeira vez é feito por trás (setup direto), não por um botão
  // self-service no menu de qualquer loja.
  const [isHub, setIsHub] = useState(false);
  // Item "Parceria" (pagar mensalidade, comprar pacote de IA) só aparece
  // pra quem de fato é afiliado ativo de algum Hub.
  const [isAffiliate, setIsAffiliate] = useState(false);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<OrderNotification[]>([]);
  const [soundMuted, setSoundMuted] = useState(false);
  const [pushStatus, setPushStatus] = useState<"unsupported" | "off" | "on" | "denied">("off");
  const [pushLoading, setPushLoading] = useState(false);
  const [unseenOrders, setUnseenOrders] = useState(0);

  useEffect(() => {
    const supabase = getSupabase();
    let active = true;

    async function load() {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        router.replace("/entrar");
        return;
      }

      const { data: storeRows } = await supabase.rpc("get_my_store");
      const storeRow = storeRows?.[0] ?? null;

      if (!active) return;

      if (!storeRow) {
        setStatus("sem-loja");
        return;
      }

      setStore(storeRow);

      // Busca isHub ANTES de marcar status "ready" — senão o efeito que
      // redireciona pra fora de /painel/afiliados e /painel/financas
      // dispara com isHub ainda no valor padrão (false) e manda embora até
      // quem é Hub de verdade, antes da consulta acima terminar.
      const { data: hubRow } = await supabase
        .from("affiliate_settings")
        .select("id")
        .eq("hub_store_id", storeRow.id)
        .maybeSingle();
      if (active) setIsHub(!!hubRow);

      const { data: affiliateRow } = await supabase
        .from("affiliate_partnerships")
        .select("id")
        .eq("module_store_id", storeRow.id)
        .eq("active", true)
        .maybeSingle();
      if (active) setIsAffiliate(!!affiliateRow);

      setStatus("ready");

      const { data: roleData } = await supabase.rpc("get_my_role", { p_store_id: storeRow.id });
      if (active && (roleData === "caixa" || roleData === "entregador")) setRole(roleData);

      // Só o entregador precisa marcar a inscrição de push com o próprio
      // member_id — pra loja receber alerta de gestão (estoque, pedido
      // parado) só o dono, e entrega demorando os dois. Sem isso a
      // inscrição de push do entregador ficaria indistinguível da do dono.
      if (active && roleData === "entregador") {
        const { data: memberRow } = await supabase
          .from("store_members")
          .select("id")
          .eq("store_id", storeRow.id)
          .maybeSingle();
        if (active && memberRow) setMemberId(memberRow.id);
      }
    }

    load();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        router.replace("/entrar");
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setSoundMuted(localStorage.getItem(SOUND_MUTED_KEY) === "1");
  }, []);

  useEffect(() => {
    if (status !== "ready") return;
    if (role === "caixa" && !CAIXA_ALLOWED_PATHS.has(pathname)) {
      router.replace("/painel/pdv");
    } else if (role === "entregador" && !ENTREGADOR_ALLOWED_PATHS.has(pathname)) {
      router.replace("/painel/entregas");
    } else if (role === "completo" && isHub && HUB_HIDDEN_PATHS.has(pathname)) {
      router.replace("/painel");
    } else if (
      role === "completo" &&
      !isHub &&
      (pathname === "/painel/financas" ||
        pathname === "/painel/afiliados" ||
        pathname === "/painel/moderacao" ||
        pathname === "/painel/reputacao")
    ) {
      router.replace("/painel");
    } else if (role === "completo" && !isAffiliate && pathname === "/painel/parceria") {
      router.replace("/painel");
    } else if (role === "completo" && !isHub && pathname === "/painel") {
      // "Início" é a visão do marketplace (soma comissão de cada afiliado) —
      // só faz sentido pra quem é Hub de verdade. Loja comum (ou afiliada)
      // já tem o Dashboard pra isso, cai direto nele.
      router.replace("/painel/dashboard");
    }
  }, [status, role, isHub, isAffiliate, pathname, router]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    // Registra o service worker sempre, mesmo sem notificação — sem ele
    // ativo o Chrome/Android não oferece "Instalar app" (um dos requisitos
    // do PWA), independente do dono nunca ter mexido em push.
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setPushStatus("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setPushStatus("denied");
      return;
    }
    navigator.serviceWorker.getRegistration().then(async (reg) => {
      const sub = await reg?.pushManager.getSubscription();
      setPushStatus(sub ? "on" : "off");
    });
  }, []);

  async function handleEnablePush() {
    if (!store) return;
    setPushLoading(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushStatus(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!vapidPublicKey) {
        setPushStatus("off");
        return;
      }
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      const json = sub.toJSON();
      await getSupabase().from("push_subscriptions").upsert(
        {
          store_id: store.id,
          member_id: memberId,
          endpoint: json.endpoint!,
          p256dh: json.keys!.p256dh,
          auth: json.keys!.auth,
        },
        { onConflict: "endpoint" },
      );
      setPushStatus("on");
    } finally {
      setPushLoading(false);
    }
  }

  useEffect(() => {
    if (!store) return;
    const supabase = getSupabase();

    async function refreshUnseenCount() {
      const { count } = await supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("store_id", store!.id)
        .is("seen_at", null);
      setUnseenOrders(count ?? 0);
    }

    refreshUnseenCount();

    const channel = supabase
      .channel(`orders-realtime-${store.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "orders", filter: `store_id=eq.${store.id}` },
        (payload) => {
          const order = payload.new as { id: string; customer_name: string; total: number };
          setNotifications((prev) => [
            { id: order.id, customerName: order.customer_name, total: order.total },
            ...prev,
          ]);
          if (localStorage.getItem(SOUND_MUTED_KEY) !== "1") playNewOrderChime();
          setTimeout(() => {
            setNotifications((prev) => prev.filter((n) => n.id !== order.id));
          }, 10000);
          refreshUnseenCount();
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "orders", filter: `store_id=eq.${store.id}` },
        () => refreshUnseenCount(),
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [store]);

  function toggleSound() {
    const next = !soundMuted;
    setSoundMuted(next);
    localStorage.setItem(SOUND_MUTED_KEY, next ? "1" : "0");
  }

  function dismissNotification(id: string) {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }

  async function handleSignOut() {
    await getSupabase().auth.signOut();
    router.replace("/entrar");
  }

  if (status === "loading") {
    return (
      <div className="flex flex-1 items-center justify-center bg-black">
        <p className="text-sm text-white/40">Carregando…</p>
      </div>
    );
  }

  if (status === "sem-loja") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-black px-6 text-center">
        <p className="text-sm text-white/50">
          Não encontramos uma loja associada a essa conta.
        </p>
        <button
          onClick={handleSignOut}
          className="rounded-lg bg-[#F0BB5E] px-4 py-2 text-sm font-semibold text-black"
        >
          Sair
        </button>
      </div>
    );
  }

  const isPdv = pathname === "/painel/pdv";

  if (isPdv) {
    return (
      <div className="flex flex-1 flex-col bg-[var(--pdv-bg,#000)]" style={pdvPageStyle(store)}>
        <div className="flex items-center justify-between border-b border-white/[0.08] bg-[var(--pdv-bg,#000)] px-4 py-2">
          <a
            href={role === "caixa" ? "/painel/caixa" : "/painel"}
            className="text-sm font-medium text-white/50 hover:text-white/80"
          >
            {role === "caixa" ? "Abrir/fechar caixa" : "← Voltar ao painel"}
          </a>
          <div className="flex items-center gap-2">
            {store!.logo_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={store!.logo_url} alt="" className="h-6 w-6 rounded object-contain" />
            )}
            <p className="truncate text-sm font-semibold text-white">{store!.name}</p>
          </div>
        </div>
        <main className="flex-1 px-4 py-4 md:px-6 md:py-6">
          <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
        </main>
        {notifications.length > 0 && (
          <div className="fixed bottom-4 right-4 z-50 flex w-72 flex-col gap-2">
            {notifications.map((n) => (
              <a
                key={n.id}
                href="/painel/pedidos"
                className="flex items-start justify-between gap-2 rounded-xl border border-[#F0BB5E]/30 bg-zinc-900/95 p-3 shadow-lg backdrop-blur"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">🛎️ Novo pedido!</p>
                  <p className="truncate text-sm text-white/60">
                    {n.customerName} · {formatCurrency(n.total)}
                  </p>
                </div>
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    dismissNotification(n.id);
                  }}
                  className="shrink-0 text-white/40 hover:text-white/70"
                >
                  ✕
                </button>
              </a>
            ))}
          </div>
        )}
      </div>
    );
  }

  const isEntregas = pathname === "/painel/entregas";

  if (isEntregas) {
    return (
      <div className="flex flex-1 flex-col bg-black" style={accentStyle(store)}>
        <div className="flex items-center justify-between border-b border-white/[0.08] bg-black px-4 py-2">
          <p className="truncate text-sm font-semibold text-white">{store!.name}</p>
          <div className="flex items-center gap-1">
            {pushStatus === "off" && (
              <button
                onClick={handleEnablePush}
                disabled={pushLoading}
                title="Ativar notificação de entrega demorando mesmo com o painel fechado"
                className="rounded-lg p-1.5 text-white/40 hover:bg-white/[0.06] hover:text-white/70 disabled:opacity-50"
              >
                📲
              </button>
            )}
            {pushStatus === "on" && (
              <span title="Notificação ativada nesse aparelho" className="rounded-lg p-1.5 text-emerald-400">
                ✅
              </span>
            )}
            <button
              onClick={handleSignOut}
              className="text-sm font-medium text-white/50 hover:text-white/80"
            >
              Sair
            </button>
          </div>
        </div>
        <main className="flex-1 px-4 py-4 md:px-6 md:py-6">
          <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
        </main>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col bg-black md:flex-row" style={accentStyle(store)}>
      <aside className="flex shrink-0 flex-col border-b border-white/[0.08] bg-black px-4 py-4 md:w-56 md:border-b-0 md:border-r md:px-3 md:py-6">
        <div className="mb-4 flex items-start justify-between gap-2 px-2">
          <div className="flex min-w-0 items-center gap-2">
            {store!.logo_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={store!.logo_url} alt="" className="h-8 w-8 shrink-0 rounded-lg object-contain" />
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">
                {store!.name}
              </p>
              <p className="truncate text-xs text-white/40">/{store!.slug}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {pushStatus === "off" && (
              <button
                onClick={handleEnablePush}
                disabled={pushLoading}
                title="Ativar notificação de pedido novo mesmo com o painel fechado"
                className="rounded-lg p-1.5 text-white/40 hover:bg-white/[0.06] hover:text-white/70 disabled:opacity-50"
              >
                📲
              </button>
            )}
            {pushStatus === "on" && (
              <span
                title="Notificação de pedido novo ativada nesse aparelho"
                className="rounded-lg p-1.5 text-emerald-400"
              >
                ✅
              </span>
            )}
            {pushStatus === "denied" && (
              <span
                title="Notificação bloqueada nas configurações do navegador — precisa liberar lá pra ativar"
                className="rounded-lg p-1.5 text-white/20"
              >
                🔕
              </span>
            )}
            <button
              onClick={toggleSound}
              title={soundMuted ? "Ativar som de pedido novo" : "Silenciar som de pedido novo"}
              className="rounded-lg p-1.5 text-white/40 hover:bg-white/[0.06] hover:text-white/70"
            >
              {soundMuted ? "🔕" : "🔔"}
            </button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
          {(role === "caixa"
            ? NAV_ITEMS.filter((item) => CAIXA_ALLOWED_PATHS.has(item.href))
            : role === "entregador"
              ? NAV_ITEMS.filter((item) => ENTREGADOR_ALLOWED_PATHS.has(item.href))
              : isHub
                ? NAV_ITEMS.filter((item) => !HUB_HIDDEN_PATHS.has(item.href))
                : NAV_ITEMS.filter(
                    (item) =>
                      item.href !== "/painel" &&
                      item.href !== "/painel/afiliados" &&
                      item.href !== "/painel/financas" &&
                      item.href !== "/painel/moderacao" &&
                      item.href !== "/painel/reputacao",
                  )
          )
            .filter((item) => item.href !== "/painel/parceria" || isAffiliate)
            .map((item) => {
            const isActive = pathname === item.href;
            return (
              <a
                key={item.href}
                href={item.href}
                className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${
                  isActive
                    ? "bg-[#F0BB5E]/15 text-[#F0BB5E] border border-[#F0BB5E]/30"
                    : "text-white/60 hover:bg-white/[0.06] hover:text-white/90 border border-transparent"
                }`}
              >
                {item.label}
                {item.href === "/painel/pedidos" && unseenOrders > 0 && (
                  <span className="ml-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {unseenOrders}
                  </span>
                )}
              </a>
            );
          })}
        </nav>
        <button
          onClick={handleSignOut}
          className="mt-auto hidden rounded-lg px-3 py-2 text-left text-sm font-medium text-white/40 hover:bg-white/[0.06] hover:text-white/70 md:block"
        >
          Sair
        </button>
      </aside>
      <main className="flex-1 bg-black px-4 py-6 md:px-8 md:py-8">
        <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
      </main>

      {notifications.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex w-72 flex-col gap-2">
          {notifications.map((n) => (
            <a
              key={n.id}
              href="/painel/pedidos"
              className="flex items-start justify-between gap-2 rounded-xl border border-[#F0BB5E]/30 bg-zinc-900/95 p-3 shadow-lg backdrop-blur"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  🛎️ Novo pedido!
                </p>
                <p className="truncate text-sm text-white/60">
                  {n.customerName} · {formatCurrency(n.total)}
                </p>
              </div>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  dismissNotification(n.id);
                }}
                className="shrink-0 text-white/40 hover:text-white/70"
              >
                ✕
              </button>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
