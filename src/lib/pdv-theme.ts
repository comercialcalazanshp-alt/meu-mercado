import type { CSSProperties } from "react";
import { sanitizeLayout, layoutStyle, type PdvLayout } from "./pdv-layout";

// Cores do PDV que o dono pode mudar (Configurações → Cores do PDV).
// Só guardamos o que ele mudou: campo ausente = cor padrão de sempre.
// Cores + (letra, tamanhos, posição e atalhos, em pdv-layout.ts): tudo no mesmo JSON da loja.
export type PdvTheme = PdvColors & PdvLayout;

export type PdvColors = {
  bg?: string; // fundo
  tx?: string; // texto
  ac?: string; // destaque e seleção (padrão: cor de destaque da loja)
  ok?: string; // sucesso (verde)
  fin?: string; // botões de ação, como Finalizar venda (amarelo)
  warn?: string; // avisos (amarelo)
  bad?: string; // cancelar e erros (vermelho)
  payOwn?: boolean; // cor própria por forma de pagamento
  payDin?: string;
  payPix?: string;
  payCar?: string;
  payCre?: string;
};

export type ColorKey = "bg" | "tx" | "ac" | "ok" | "fin" | "warn" | "bad";
export type PayKey = "payDin" | "payPix" | "payCar" | "payCre";

// Cores de hoje (o que o PDV usa sem nenhuma personalização).
export const THEME_DEFAULTS: Record<Exclude<ColorKey, "ac">, string> & Record<PayKey, string> = {
  bg: "#000000",
  tx: "#f5f3ef",
  ok: "#34e88c",
  fin: "#f0bb5e",
  warn: "#f0bb5e",
  bad: "#ff5c68",
  payDin: "#34e88c",
  payPix: "#32bcad",
  payCar: "#5cacff",
  payCre: "#f0bb5e",
};

export const COLOR_LABELS: { key: ColorKey; label: string; hint: string }[] = [
  { key: "bg", label: "Fundo", hint: "Cor de trás de tudo" },
  { key: "tx", label: "Texto", hint: "Letras e bordas suaves" },
  { key: "ac", label: "Destaque e seleção", hint: "Item escolhido, contador de itens" },
  { key: "ok", label: "Sucesso", hint: "Venda registrada, valores positivos" },
  { key: "fin", label: "Botão finalizar", hint: "Finalizar venda e botões de salvar" },
  { key: "warn", label: "Avisos", hint: "Estoque baixo, preço alterado" },
  { key: "bad", label: "Cancelar e erros", hint: "Cancelar venda e mensagens de erro" },
];

export const PAY_LABELS: { key: PayKey; label: string }[] = [
  { key: "payDin", label: "Dinheiro" },
  { key: "payPix", label: "Pix" },
  { key: "payCar", label: "Cartão" },
  { key: "payCre", label: "Crediário" },
];

export const THEME_PRESETS: { name: string; theme: PdvTheme }[] = [
  { name: "Padrão de hoje", theme: {} },
  {
    name: "Azul do mercado",
    theme: { bg: "#050b1f", tx: "#f5f3ef", ac: "#4775f5", ok: "#34e88c", fin: "#4775f5", warn: "#f59e0b", bad: "#ff5c68" },
  },
  {
    name: "Claro",
    theme: { bg: "#f3f4f6", tx: "#15151a", ac: "#1e3a8a", ok: "#15803d", fin: "#1e3a8a", warn: "#b45309", bad: "#c81e1e" },
  },
  {
    name: "Alto contraste",
    theme: { bg: "#000000", tx: "#ffffff", ac: "#ffd400", ok: "#22ff99", fin: "#ffd400", warn: "#ffd400", bad: "#ff6b6b" },
  },
];

const HEX = /^#[0-9a-fA-F]{6}$/;
const COLOR_FIELDS: (keyof PdvTheme)[] = ["bg", "tx", "ac", "ok", "fin", "warn", "bad", "payDin", "payPix", "payCar", "payCre"];

// Lê qualquer coisa que veio do banco e devolve só o que é válido.
// Cor inválida some (volta ao padrão) — o PDV nunca quebra por dado ruim.
export function sanitizeTheme(raw: unknown): PdvTheme {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const out: PdvTheme = {};
  for (const k of COLOR_FIELDS) {
    const v = o[k];
    if (typeof v === "string" && HEX.test(v)) (out as Record<string, unknown>)[k] = v.toLowerCase();
  }
  if (o.payOwn === true) out.payOwn = true;
  return { ...out, ...sanitizeLayout(o) };
}

function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string) {
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// Texto escuro ou claro, conforme a cor de fundo do botão.
function onColor(hex: string, darkFallback: string) {
  return lum(hex) > 0.4 ? darkFallback : "#ffffff";
}

export type EffectiveColors = {
  bg: string;
  tx: string;
  ac: string;
  ok: string;
  fin: string;
  warn: string;
  bad: string;
  payOwn: boolean;
  payDin: string;
  payPix: string;
  payCar: string;
  payCre: string;
};

// Cores finais (as escolhidas + o padrão no que não foi mudado).
export function effectiveColors(theme: PdvTheme, storeAccent: string): EffectiveColors {
  const ac = theme.ac ?? (HEX.test(storeAccent) ? storeAccent.toLowerCase() : "#5cacff");
  return {
    bg: theme.bg ?? THEME_DEFAULTS.bg,
    tx: theme.tx ?? THEME_DEFAULTS.tx,
    ac,
    ok: theme.ok ?? THEME_DEFAULTS.ok,
    fin: theme.fin ?? THEME_DEFAULTS.fin,
    warn: theme.warn ?? THEME_DEFAULTS.warn,
    bad: theme.bad ?? THEME_DEFAULTS.bad,
    payOwn: theme.payOwn === true,
    payDin: theme.payDin ?? THEME_DEFAULTS.payDin,
    payPix: theme.payPix ?? THEME_DEFAULTS.payPix,
    payCar: theme.payCar ?? THEME_DEFAULTS.payCar,
    payCre: theme.payCre ?? THEME_DEFAULTS.payCre,
  };
}

// Pontos de pouco contraste (letra ilegível, botão invisível…).
export function contrastIssues(theme: PdvTheme, storeAccent: string): string[] {
  const c = effectiveColors(theme, storeAccent);
  const out: string[] = [];
  if (contrastRatio(c.tx, c.bg) < 4.5) out.push("o texto");
  if (contrastRatio(c.ac, c.bg) < 3) out.push("o destaque");
  if (contrastRatio(c.ok, c.bg) < 3) out.push("o sucesso");
  if (contrastRatio(c.fin, c.bg) < 3) out.push("o botão finalizar");
  if (contrastRatio(c.warn, c.bg) < 3) out.push("os avisos");
  if (contrastRatio(c.bad, c.bg) < 3) out.push("o cancelar e erros");
  return out;
}

// Variáveis CSS que o PDV (e a prévia) usam. Cada cor do PDV é escrita como
// var(--pdv-xxx, <cor de hoje>): sem tema ligado nada muda.
export function themeStyle(theme: PdvTheme, storeAccent: string): CSSProperties {
  const c = effectiveColors(theme, storeAccent);
  const vars: Record<string, string> = {};
  if (theme.bg) {
    vars["--pdv-bg"] = c.bg;
    // fundo das listas suspensas: um pouco mais claro (ou escuro) que o fundo
    vars["--pdv-pop"] = `color-mix(in srgb, ${c.bg} 92%, ${c.tx})`;
  }
  if (theme.tx) {
    vars["--pdv-tx"] = c.tx;
    // o PDV usa "white/NN" do Tailwind pra letras e bordas suaves: segue a cor do texto
    vars["--color-white"] = c.tx;
  }
  if (theme.ac) {
    vars["--mm-accent"] = c.ac;
    vars["--pdv-ac-tx"] = onColor(c.ac, "#0a0a0c");
  }
  if (theme.ok) {
    vars["--pdv-ok"] = c.ok;
    vars["--pdv-glow-ok"] = `color-mix(in srgb, ${c.ok} 16%, transparent)`;
    vars["--pdv-glow-ok3"] = `color-mix(in srgb, ${c.ok} 30%, transparent)`;
  }
  if (theme.fin) {
    vars["--pdv-fin"] = c.fin;
    vars["--pdv-fin-tx"] = onColor(c.fin, "#241705");
    vars["--pdv-fin-glow"] = `color-mix(in srgb, ${c.fin} 25%, transparent)`;
  }
  if (theme.warn) {
    vars["--pdv-warn"] = c.warn;
    vars["--pdv-glow-warn"] = `color-mix(in srgb, ${c.warn} 12%, transparent)`;
  }
  if (theme.bad) vars["--pdv-bad"] = c.bad;
  if (c.payOwn) {
    vars["--pdv-pay-din"] = c.payDin;
    vars["--pdv-pay-pix"] = c.payPix;
    vars["--pdv-pay-car"] = c.payCar;
    vars["--pdv-pay-cre"] = c.payCre;
  }
  Object.assign(vars, layoutStyle(theme));
  return vars as CSSProperties;
}
