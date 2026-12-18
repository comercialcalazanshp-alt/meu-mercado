import type { CSSProperties } from "react";

// Letra, tamanhos, forma, posição dos blocos e atalhos do PDV
// (Configurações → Personalizar o PDV). Só guardamos o que o dono mudou:
// campo ausente = como o PDV sempre foi. Todo valor tem limite mínimo e máximo.

export type PdvFont = "redonda" | "serifa" | "mono" | "legivel";
export type PdvCorners = "reto" | "suave" | "redondo";
export type TopButton = "atalhos" | "paes" | "repetir";

export type PdvAction = "help" | "search" | "din" | "pix" | "car" | "cre" | "finish" | "cancel" | "client" | "split" | "quick";

export type PdvLayout = {
  font?: PdvFont; // tipo de letra (ausente = padrão do sistema)
  fs?: number; // tamanho da letra, % (85–150)
  zoom?: number; // tamanho geral da tela do PDV, % (80–150)
  corners?: PdvCorners; // cantos (ausente = normal)
  pw?: number; // largura do painel de pagamento, px (320–520)
  pos?: "left"; // painel de pagamento na esquerda (ausente = direita)
  lo?: string[]; // ordem dos blocos do lado esquerdo
  ro?: string[]; // ordem dos blocos do painel de pagamento
  hide?: string[]; // blocos escondidos (só os que não são obrigatórios)
  hideTop?: TopButton[]; // botões do topo escondidos
  keys?: Partial<Record<PdvAction, string>>; // atalhos que o dono mudou
};

export const FONT_LABELS: Record<PdvFont, string> = {
  redonda: "Arredondada",
  serifa: "Com serifa",
  mono: "Monoespaçada",
  legivel: "Alta legibilidade",
};
export const FONT_STACKS: Record<PdvFont, string> = {
  redonda: '"Trebuchet MS", "Segoe UI", sans-serif',
  serifa: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, "Cascadia Mono", "Courier New", monospace',
  legivel: "Verdana, Tahoma, sans-serif",
};
export const CORNER_LABELS: Record<PdvCorners, string> = {
  reto: "Retos",
  suave: "Pouco arredondados",
  redondo: "Bem arredondados",
};
const CORNER_SCALE: Record<PdvCorners, number> = { reto: 0, suave: 0.5, redondo: 1.6 };

export const LIMITS = {
  fs: { min: 85, max: 150, def: 100 },
  zoom: { min: 80, max: 150, def: 100 },
  pw: { min: 320, max: 520, def: 400 },
} as const;

export type BlockDef = { id: string; label: string; required: boolean };
export const LEFT_BLOCKS: BlockDef[] = [
  { id: "busca", label: "Busca de produto", required: true },
  { id: "carrinho", label: "Carrinho", required: true },
  { id: "vendas", label: "Vendas de hoje no balcão", required: false },
];
export const RIGHT_BLOCKS: BlockDef[] = [
  { id: "desconto", label: "Desconto", required: false },
  { id: "total", label: "Total da venda", required: true },
  { id: "pagamento", label: "Forma de pagamento e detalhes", required: true },
  { id: "finalizar", label: "Botão Finalizar venda", required: true },
];
export const TOP_BUTTONS: { id: TopButton; label: string }[] = [
  { id: "atalhos", label: "Atalhos" },
  { id: "paes", label: "Pães" },
  { id: "repetir", label: "Repetir última venda" },
];

export const ACTIONS: { id: PdvAction; label: string; def: string }[] = [
  { id: "help", label: "Mostrar os atalhos", def: "F1" },
  { id: "search", label: "Ir para a busca / código de barras", def: "F2" },
  { id: "din", label: "Pagar em dinheiro", def: "F3" },
  { id: "pix", label: "Pagar no Pix", def: "F4" },
  { id: "car", label: "Pagar no cartão", def: "F5" },
  { id: "cre", label: "Pagar no crediário", def: "F6" },
  { id: "finish", label: "Finalizar venda", def: "F7" },
  { id: "cancel", label: "Cancelar venda", def: "F8" },
  { id: "client", label: "Buscar cliente do crediário", def: "F9" },
  { id: "split", label: "Dividir pagamento", def: "F10" },
  { id: "quick", label: "Cadastrar produto rápido", def: "Insert" },
];

// Atalho só pode ser F1–F12, Insert ou Alt + letra/número: letra solta atrapalharia
// o leitor de código de barras e a digitação na busca.
const KEY_RE = /^(F([1-9]|1[0-2])|Insert|Alt\+[A-Z0-9])$/;

export function normKey(raw: string): string {
  const k = raw.trim();
  let m = /^f(\d{1,2})$/i.exec(k);
  if (m) return `F${Number(m[1])}`;
  if (/^insert$/i.test(k)) return "Insert";
  m = /^alt\s*\+\s*([a-z0-9])$/i.exec(k);
  if (m) return `Alt+${m[1].toUpperCase()}`;
  return k;
}

export function isValidKey(k: string): boolean {
  return KEY_RE.test(k);
}

// Atalhos finais (padrão + os que o dono mudou). Mensagem se algo não vale.
export function resolveKeys(custom: PdvLayout["keys"]): { keys: Record<PdvAction, string>; error: string | null } {
  const keys = {} as Record<PdvAction, string>;
  let error: string | null = null;
  const seen = new Map<string, string>();
  for (const a of ACTIONS) {
    const k = normKey(custom?.[a.id] ?? a.def);
    if (!error && !isValidKey(k)) error = `"${k}" não vale como atalho em "${a.label}". Use F1 a F12, Insert ou Alt+letra.`;
    const other = seen.get(k.toUpperCase());
    if (!error && other) error = `A tecla ${k} está em "${other}" e em "${a.label}". Cada atalho precisa de uma tecla só.`;
    seen.set(k.toUpperCase(), a.label);
    keys[a.id] = k;
  }
  return { keys, error };
}

function num(x: unknown, lo: number, hi: number): number | undefined {
  if (typeof x !== "number" || !isFinite(x)) return undefined;
  return Math.min(hi, Math.max(lo, Math.round(x)));
}

function sanOrder(raw: unknown, defs: BlockDef[]): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = defs.map((d) => d.id);
  const out: string[] = [];
  for (const x of raw) if (typeof x === "string" && ids.includes(x) && !out.includes(x)) out.push(x);
  for (const id of ids) if (!out.includes(id)) out.push(id);
  return out.join(",") === ids.join(",") ? undefined : out; // igual ao padrão = não guarda
}

// Lê o que veio do banco e devolve só o que é válido.
export function sanitizeLayout(raw: Record<string, unknown>): PdvLayout {
  const out: PdvLayout = {};
  if (typeof raw.font === "string" && raw.font in FONT_STACKS) out.font = raw.font as PdvFont;
  const fs = num(raw.fs, LIMITS.fs.min, LIMITS.fs.max);
  if (fs !== undefined && fs !== LIMITS.fs.def) out.fs = fs;
  const zoom = num(raw.zoom, LIMITS.zoom.min, LIMITS.zoom.max);
  if (zoom !== undefined && zoom !== LIMITS.zoom.def) out.zoom = zoom;
  if (typeof raw.corners === "string" && raw.corners in CORNER_SCALE) out.corners = raw.corners as PdvCorners;
  const pw = num(raw.pw, LIMITS.pw.min, LIMITS.pw.max);
  if (pw !== undefined && pw !== LIMITS.pw.def) out.pw = pw;
  if (raw.pos === "left") out.pos = "left";
  const lo = sanOrder(raw.lo, LEFT_BLOCKS);
  if (lo) out.lo = lo;
  const ro = sanOrder(raw.ro, RIGHT_BLOCKS);
  if (ro) out.ro = ro;
  if (Array.isArray(raw.hide)) {
    const optional = [...LEFT_BLOCKS, ...RIGHT_BLOCKS].filter((b) => !b.required).map((b) => b.id);
    const h = raw.hide.filter((x): x is string => typeof x === "string" && optional.includes(x));
    if (h.length > 0) out.hide = Array.from(new Set(h));
  }
  if (Array.isArray(raw.hideTop)) {
    const t = raw.hideTop.filter((x): x is TopButton => x === "atalhos" || x === "paes" || x === "repetir");
    if (t.length > 0) out.hideTop = Array.from(new Set(t));
  }
  if (raw.keys && typeof raw.keys === "object" && !Array.isArray(raw.keys)) {
    const kk: Partial<Record<PdvAction, string>> = {};
    for (const a of ACTIONS) {
      const v = (raw.keys as Record<string, unknown>)[a.id];
      if (typeof v === "string") {
        const n = normKey(v);
        if (isValidKey(n) && n !== a.def) kk[a.id] = n;
      }
    }
    // atalho repetido no banco: ignora todos os personalizados (volta ao padrão) em vez de deixar o caixa com tecla dupla
    if (Object.keys(kk).length > 0 && resolveKeys(kk).error === null) out.keys = kk;
  }
  return out;
}

export type ResolvedLayout = {
  left: string[];
  right: string[];
  hidden: Set<string>;
  hideTop: Set<TopButton>;
  pos: "left" | "right";
  pw: number;
  zoom: number;
  keys: Record<PdvAction, string>;
  // ordem/esconder mexidos: só aí o PDV troca o miolo pra "flex" (padrão fica idêntico ao de sempre)
  customOrder: boolean;
};

export function resolveLayout(l: PdvLayout): ResolvedLayout {
  const left = l.lo ?? LEFT_BLOCKS.map((b) => b.id);
  const right = l.ro ?? RIGHT_BLOCKS.map((b) => b.id);
  const hidden = new Set(l.hide ?? []);
  return {
    left,
    right,
    hidden,
    hideTop: new Set(l.hideTop ?? []),
    pos: l.pos === "left" ? "left" : "right",
    pw: l.pw ?? LIMITS.pw.def,
    zoom: l.zoom ?? LIMITS.zoom.def,
    keys: resolveKeys(l.keys).keys,
    customOrder: l.lo !== undefined || l.ro !== undefined || hidden.size > 0,
  };
}

// Variáveis CSS de letra, tamanho e cantos (o Tailwind 4 lê --text-* e --radius-* das variáveis do tema,
// então trocar aqui dentro do PDV muda só o PDV).
export function layoutStyle(l: PdvLayout): Record<string, string> {
  const v: Record<string, string> = {};
  if (l.font) v.fontFamily = FONT_STACKS[l.font];
  if (l.fs) {
    const k = l.fs / 100;
    const sizes: [string, number][] = [["xs", 0.75], ["sm", 0.875], ["base", 1], ["lg", 1.125], ["xl", 1.25], ["2xl", 1.5], ["3xl", 1.875], ["4xl", 2.25], ["5xl", 3]];
    for (const [n, rem] of sizes) v[`--text-${n}`] = `${Math.round(rem * k * 10000) / 10000}rem`;
  }
  if (l.corners) {
    const k = CORNER_SCALE[l.corners];
    const radii: [string, number][] = [["sm", 0.25], ["md", 0.375], ["lg", 0.5], ["xl", 0.75], ["2xl", 1], ["3xl", 1.5]];
    for (const [n, rem] of radii) v[`--radius-${n}`] = `${Math.round(rem * k * 10000) / 10000}rem`;
  }
  return v;
}

export function layoutStyleProps(l: PdvLayout): CSSProperties {
  return layoutStyle(l) as CSSProperties;
}
