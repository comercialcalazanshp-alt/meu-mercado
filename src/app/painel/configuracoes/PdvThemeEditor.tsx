"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { getSupabase } from "@/lib/supabase";
import { useStore } from "@/lib/store-context";
import {
  COLOR_LABELS,
  PAY_LABELS,
  THEME_PRESETS,
  contrastIssues,
  effectiveColors,
  sanitizeTheme,
  themeStyle,
  type ColorKey,
  type PayKey,
  type PdvTheme,
} from "@/lib/pdv-theme";
import {
  ACTIONS,
  CORNER_LABELS,
  FONT_LABELS,
  LEFT_BLOCKS,
  LIMITS,
  RIGHT_BLOCKS,
  TOP_BUTTONS,
  resolveKeys,
  resolveLayout,
  type BlockDef,
  type PdvAction,
  type PdvCorners,
  type PdvFont,
  type TopButton,
} from "@/lib/pdv-layout";

// Tempo pra olhar o PDV com as mudanças antes de confirmar (depois disso, volta ao anterior)
const TEST_SECONDS = 90;

type Snapshot = { theme: PdvTheme; enabled: boolean };
type Pending = { prev: Snapshot; until: number };

// Campos que NÃO são cores: um tema pronto de cores não pode apagar isso.
const KEEP_ON_PRESET = ["font", "fs", "zoom", "corners", "pw", "pos", "lo", "ro", "hide", "hideTop", "keys", "payOwn", "payDin", "payPix", "payCar", "payCre"] as const;

function undoKey(storeId: string) {
  return `mm_pdv_theme_undo_${storeId}`;
}

function sameTheme(a: PdvTheme, b: PdvTheme) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Miniatura do PDV com as escolhas (usa as mesmas variáveis do PDV de verdade)
function PdvThemePreview({ theme, accent }: { theme: PdvTheme; accent: string }) {
  const c = effectiveColors(theme, accent);
  const lay = resolveLayout(theme);
  const style = { "--mm-accent": c.ac, ...themeStyle(theme, accent) } as CSSProperties;
  const pays: { label: string; color: string; selected: boolean }[] = [
    { label: "Dinheiro", color: c.payDin, selected: false },
    { label: "Pix", color: c.payPix, selected: true },
    { label: "Cartão", color: c.payCar, selected: false },
    { label: "Crediário", color: c.payCre, selected: false },
  ];
  return (
    <div
      style={style}
      className="rounded-xl bg-[var(--pdv-bg,#000)] p-3 text-xs text-[var(--pdv-tx,#F5F3EF)]"
      aria-label="Prévia do PDV com as escolhas"
    >
      <div className={`flex flex-wrap items-start gap-3 ${lay.pos === "left" ? "flex-row-reverse" : ""}`}>
        <div className="min-w-[200px] flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-extrabold">
              PDV <span className="font-normal text-white/35">— venda no balcão</span>
            </p>
            <div className="flex gap-1">
              {!lay.hideTop.has("atalhos") && (
                <span className="rounded-md border border-white/[0.09] px-2 py-0.5 text-white/55">
                  Atalhos <kbd className="font-mono text-[10px]">{lay.keys.help}</kbd>
                </span>
              )}
              {!lay.hideTop.has("paes") && (
                <span className="rounded-md border border-[var(--mm-accent)]/50 bg-[var(--mm-accent)]/15 px-2 py-0.5 text-[var(--mm-accent)]">Pães</span>
              )}
            </div>
          </div>
          <p className="mt-2 rounded-lg border border-[var(--pdv-warn,#F0BB5E)]/25 bg-[var(--pdv-warn,#F0BB5E)]/10 px-2 py-1.5 text-[var(--pdv-warn,#F0BB5E)]">
            Só tem 3 em estoque
          </p>
          <div className="mt-2 rounded-lg border border-white/[0.09] bg-white/[0.035] px-2.5 py-2 text-white/40">Buscar por nome ou código de barras…</div>
          {[
            ["REFRESCO MARATA MORANGO", "2 × R$ 0,99", "R$ 1,98"],
            ["PÁPRICA PICANTE CASEIRA 30G", "1 × R$ 2,49", "R$ 2,49"],
          ].map(([name, qty, total]) => (
            <div key={name} className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-white/[0.09] bg-white/[0.035] px-2.5 py-2">
              <div className="min-w-0">
                <p className="truncate font-medium">{name}</p>
                <p className="text-white/40">{qty}</p>
              </div>
              <span className="relative inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--mm-accent)] px-1 font-bold text-[var(--pdv-ac-tx,#0A0A0C)]">
                {qty.slice(0, 1)}
              </span>
              <p className="font-semibold">{total}</p>
            </div>
          ))}
          <p className="mt-2 text-right font-medium text-[var(--pdv-bad,#FF5C68)]">
            Cancelar venda <kbd className="font-mono text-[10px] text-white/40">{lay.keys.cancel}</kbd>
          </p>
        </div>
        <div className="w-full rounded-xl border border-white/[0.09] bg-white/[0.035] p-3 sm:w-[210px]">
          <p className="text-white/40">Total</p>
          <p className="text-2xl font-bold">R$ 4,47</p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {pays.map((p) => {
              const col = c.payOwn ? p.color : c.ac;
              return (
                <span
                  key={p.label}
                  style={p.selected ? { borderColor: `color-mix(in srgb, ${col} 35%, transparent)`, backgroundColor: `color-mix(in srgb, ${col} 12%, transparent)`, color: col } : c.payOwn ? { color: p.color } : undefined}
                  className={`rounded-lg border px-2 py-1.5 text-center font-medium ${p.selected ? "" : "border-white/10 bg-white/[0.02] text-white/55"}`}
                >
                  {p.label}
                </span>
              );
            })}
          </div>
          <p className="mt-2 rounded-lg bg-[var(--pdv-ok,#34E88C)]/10 px-2 py-1.5 text-[var(--pdv-ok,#34E88C)]">Venda registrada! R$ 4,47</p>
          <p className="mt-2 rounded-xl bg-[var(--pdv-fin,#F0BB5E)] px-3 py-2.5 text-center text-sm font-bold text-[var(--pdv-fin-tx,#241705)]">
            Finalizar venda <kbd className="font-mono text-[10px] font-normal">{lay.keys.finish}</kbd>
          </p>
        </div>
      </div>
    </div>
  );
}

const inputCls = "mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800";
const subTitle = "mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400";

export default function PdvThemeEditor() {
  const store = useStore();
  const [loaded, setLoaded] = useState(false);
  const [accent, setAccent] = useState("#5cacff");
  const [draft, setDraft] = useState<Snapshot>({ theme: {}, enabled: false });
  const [saved, setSaved] = useState<Snapshot>({ theme: {}, enabled: false });
  const [pending, setPending] = useState<Pending | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [riskArmed, setRiskArmed] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSupabase()
      .from("stores")
      .select("pdv_theme, pdv_theme_enabled, accent_color")
      .eq("id", store.id)
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const snap: Snapshot = { theme: sanitizeTheme(data.pdv_theme), enabled: data.pdv_theme_enabled === true };
        setAccent(typeof data.accent_color === "string" ? data.accent_color : "#5cacff");
        setDraft(snap);
        setSaved(snap);
        setLoaded(true);
        // se a pessoa aplicou e saiu da tela sem confirmar, a pergunta continua aqui
        try {
          const raw = localStorage.getItem(undoKey(store.id));
          if (raw) {
            const p = JSON.parse(raw) as { prev?: { theme?: unknown; enabled?: unknown }; until?: unknown };
            if (p && typeof p.until === "number" && p.prev) {
              setPending({ prev: { theme: sanitizeTheme(p.prev.theme), enabled: p.prev.enabled === true }, until: p.until });
            }
          }
        } catch {
          /* sem pergunta pendente */
        }
      });
    return () => {
      cancelled = true;
    };
  }, [store.id]);

  async function persist(snap: Snapshot) {
    const { error } = await getSupabase()
      .from("stores")
      .update({ pdv_theme: Object.keys(snap.theme).length > 0 ? snap.theme : null, pdv_theme_enabled: snap.enabled })
      .eq("id", store.id);
    return error;
  }

  function clearPending() {
    setPending(null);
    try {
      localStorage.removeItem(undoKey(store.id));
    } catch {
      /* ok */
    }
  }

  async function undo(auto: boolean) {
    if (!pending) return;
    setBusy(true);
    const error = await persist(pending.prev);
    setBusy(false);
    if (error) {
      setMsg({ ok: false, text: "Não deu pra voltar ao anterior. Tente de novo." });
      return;
    }
    setDraft(pending.prev);
    setSaved(pending.prev);
    clearPending();
    setMsg({ ok: true, text: auto ? "O tempo acabou e o PDV voltou ao anterior." : "Desfeito. O PDV voltou ao anterior." });
  }

  // contagem regressiva: acabou o tempo sem confirmar → volta ao anterior (se a tela continuar aberta)
  useEffect(() => {
    if (!pending) return;
    const tick = () => {
      const left = Math.ceil((pending.until - Date.now()) / 1000);
      setSecondsLeft(Math.max(0, left));
      if (left <= 0) {
        clearInterval(timer);
        void undo(true);
      }
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  const issues = useMemo(() => contrastIssues(draft.theme, accent), [draft.theme, accent]);
  const keyCheck = useMemo(() => resolveKeys(draft.theme.keys), [draft.theme.keys]);
  const lay = useMemo(() => resolveLayout(draft.theme), [draft.theme]);
  const dirty = !sameTheme(draft.theme, saved.theme) || draft.enabled !== saved.enabled;
  const eff = effectiveColors(draft.theme, accent);

  // muda um ou mais campos do tema; valor undefined = volta ao padrão daquele campo
  function patch(changes: Record<string, unknown>) {
    setRiskArmed(false);
    setMsg(null);
    setDraft((d) => {
      const theme = { ...d.theme } as Record<string, unknown>;
      for (const [k, v] of Object.entries(changes)) {
        if (v === undefined) delete theme[k];
        else theme[k] = v;
      }
      return { ...d, theme: theme as PdvTheme };
    });
  }

  function setColor(key: ColorKey | PayKey, value: string | null) {
    patch({ [key]: value === null ? undefined : value.toLowerCase() });
  }

  function clearFields(fields: readonly string[]) {
    patch(Object.fromEntries(fields.map((f) => [f, undefined])));
  }

  function moveBlock(side: "lo" | "ro", defs: BlockDef[], current: string[], index: number, dir: -1 | 1) {
    const j = index + dir;
    if (j < 0 || j >= current.length) return;
    const next = [...current];
    [next[index], next[j]] = [next[j], next[index]];
    patch({ [side]: next.join(",") === defs.map((d) => d.id).join(",") ? undefined : next });
  }

  function toggleHidden(id: string, hidden: boolean) {
    const set = new Set(lay.hidden);
    if (hidden) set.add(id);
    else set.delete(id);
    patch({ hide: set.size > 0 ? Array.from(set) : undefined });
  }

  function toggleTop(id: TopButton, visible: boolean) {
    const set = new Set(lay.hideTop);
    if (visible) set.delete(id);
    else set.add(id);
    patch({ hideTop: set.size > 0 ? Array.from(set) : undefined });
  }

  function setKey(action: PdvAction, value: string) {
    const def = ACTIONS.find((a) => a.id === action)?.def;
    const keys = { ...(draft.theme.keys ?? {}) } as Record<string, string>;
    if (value.trim() === "" || value.trim().toUpperCase() === def?.toUpperCase()) delete keys[action];
    else keys[action] = value.trim();
    patch({ keys: Object.keys(keys).length > 0 ? keys : undefined });
  }

  async function handleApply() {
    if (busy || pending) return;
    if (keyCheck.error) {
      setMsg({ ok: false, text: `Não dá pra aplicar: ${keyCheck.error}` });
      return;
    }
    if (issues.length > 0 && !riskArmed) {
      setRiskArmed(true);
      setMsg({ ok: false, text: `Pouco contraste em: ${issues.join(", ")}. Vai ficar difícil de ler no caixa. Clique em Aplicar de novo se quiser mesmo assim.` });
      return;
    }
    setBusy(true);
    const prev = saved;
    const error = await persist(draft);
    setBusy(false);
    if (error) {
      setMsg({ ok: false, text: "Não deu pra salvar. Tente de novo." });
      return;
    }
    setRiskArmed(false);
    setSaved(draft);
    const p: Pending = { prev, until: Date.now() + TEST_SECONDS * 1000 };
    setPending(p);
    try {
      localStorage.setItem(undoKey(store.id), JSON.stringify(p));
    } catch {
      /* ok */
    }
    setMsg(null);
  }

  async function handleReset() {
    if (!resetArmed) {
      setResetArmed(true);
      setTimeout(() => setResetArmed(false), 4000);
      return;
    }
    setResetArmed(false);
    setBusy(true);
    const clean: Snapshot = { theme: {}, enabled: false };
    const error = await persist(clean);
    setBusy(false);
    if (error) {
      setMsg({ ok: false, text: "Não deu pra voltar ao padrão. Tente de novo." });
      return;
    }
    setDraft(clean);
    setSaved(clean);
    clearPending();
    setMsg({ ok: true, text: "Pronto: o PDV voltou ao visual de sempre." });
  }

  if (!loaded) return null;

  const renderBlocks = (side: "lo" | "ro", defs: BlockDef[], order: string[]) => (
    <ul className="mt-2 max-w-md space-y-1.5">
      {order.map((id, i) => {
        const def = defs.find((d) => d.id === id);
        if (!def) return null;
        const hidden = lay.hidden.has(id);
        return (
          <li key={id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm dark:border-slate-700">
            <input
              type="checkbox"
              checked={!hidden}
              disabled={def.required}
              onChange={(e) => toggleHidden(id, !e.target.checked)}
              aria-label={`Mostrar ${def.label}`}
            />
            <span className={`flex-1 ${hidden ? "text-slate-400 line-through" : "text-slate-700 dark:text-slate-200"}`}>{def.label}</span>
            {def.required && <span className="text-[11px] text-slate-400">obrigatório</span>}
            <button
              type="button"
              onClick={() => moveBlock(side, defs, order, i, -1)}
              disabled={i === 0}
              aria-label={`Subir ${def.label}`}
              className="rounded border border-slate-300 px-2 text-xs disabled:opacity-30 dark:border-slate-600"
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => moveBlock(side, defs, order, i, 1)}
              disabled={i === order.length - 1}
              aria-label={`Descer ${def.label}`}
              className="rounded border border-slate-300 px-2 text-xs disabled:opacity-30 dark:border-slate-600"
            >
              ↓
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">🎨 Personalizar o PDV</h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Mude cores, letra, tamanhos, posição dos blocos e atalhos do caixa. O que você não mexer continua como sempre foi. O PDV pega as mudanças quando for aberto ou recarregado (Ctrl+F5).
      </p>

      {pending && (
        <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          <p>
            Mudanças aplicadas no PDV, em teste.{" "}
            {secondsLeft > 0
              ? `Abra o PDV (ou recarregue com Ctrl+F5) e veja. Se não confirmar em ${secondsLeft} s, volta ao anterior.`
              : "O tempo acabou sem confirmação."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                clearPending();
                setMsg({ ok: true, text: "Confirmado. As mudanças ficaram." });
              }}
              className="rounded-lg bg-blue-900 px-3 py-1.5 text-sm font-semibold text-amber-300 dark:bg-blue-800"
            >
              Está bom, manter
            </button>
            <button
              type="button"
              onClick={() => void undo(false)}
              disabled={busy}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium dark:border-slate-600"
            >
              Voltar ao anterior
            </button>
          </div>
        </div>
      )}

      <label className="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => {
            setMsg(null);
            setDraft((d) => ({ ...d, enabled: e.target.checked }));
          }}
        />
        Usar a personalização no PDV (desligado = visual de sempre)
      </label>

      {/* ---------- CORES ---------- */}
      <p className={subTitle}>Cores</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {THEME_PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() => {
              setMsg(null);
              setRiskArmed(false);
              setDraft((d) => {
                const keep: Record<string, unknown> = {};
                for (const k of KEEP_ON_PRESET) if (d.theme[k] !== undefined) keep[k] = d.theme[k];
                return { enabled: p.name === "Padrão de hoje" ? d.enabled : true, theme: { ...keep, ...p.theme } as PdvTheme };
              });
            }}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {p.name}
          </button>
        ))}
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {COLOR_LABELS.map(({ key, label, hint }) => {
          const custom = draft.theme[key] !== undefined;
          return (
            <div key={key}>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">{label}</label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  type="color"
                  value={eff[key]}
                  onChange={(e) => setColor(key, e.target.value)}
                  className="h-9 w-14 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 dark:border-slate-700"
                  aria-label={label}
                />
                {custom ? (
                  <button type="button" onClick={() => setColor(key, null)} className="text-xs text-slate-500 underline dark:text-slate-400">
                    voltar ao padrão
                  </button>
                ) : (
                  <span className="text-xs text-slate-400">padrão</span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p>
            </div>
          );
        })}
      </div>

      <label className="mt-4 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={draft.theme.payOwn === true} onChange={(e) => patch({ payOwn: e.target.checked ? true : undefined })} />
        Uma cor para cada forma de pagamento
      </label>
      {draft.theme.payOwn === true && (
        <div className="mt-2 flex flex-wrap gap-4">
          {PAY_LABELS.map(({ key, label }) => (
            <div key={key}>
              <label className="block text-xs text-slate-500 dark:text-slate-400">{label}</label>
              <input
                type="color"
                value={eff[key]}
                onChange={(e) => setColor(key, e.target.value)}
                className="mt-1 h-9 w-14 cursor-pointer rounded border border-slate-300 bg-transparent p-0.5 dark:border-slate-700"
                aria-label={label}
              />
            </div>
          ))}
        </div>
      )}

      {/* ---------- LETRA E TAMANHOS ---------- */}
      <p className={subTitle}>Letra e tamanhos</p>
      <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400">Tipo de letra</label>
          <select value={draft.theme.font ?? ""} onChange={(e) => patch({ font: e.target.value === "" ? undefined : (e.target.value as PdvFont) })} className={inputCls}>
            <option value="">Padrão do sistema</option>
            {(Object.keys(FONT_LABELS) as PdvFont[]).map((f) => (
              <option key={f} value={f}>
                {FONT_LABELS[f]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400">Cantos</label>
          <select value={draft.theme.corners ?? ""} onChange={(e) => patch({ corners: e.target.value === "" ? undefined : (e.target.value as PdvCorners) })} className={inputCls}>
            <option value="">Normais (como hoje)</option>
            {(Object.keys(CORNER_LABELS) as PdvCorners[]).map((c) => (
              <option key={c} value={c}>
                {CORNER_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400">Tamanho da letra: {draft.theme.fs ?? LIMITS.fs.def}%</label>
          <input
            type="range"
            min={LIMITS.fs.min}
            max={LIMITS.fs.max}
            step={5}
            value={draft.theme.fs ?? LIMITS.fs.def}
            onChange={(e) => patch({ fs: Number(e.target.value) === LIMITS.fs.def ? undefined : Number(e.target.value) })}
            className="mt-2 w-full"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400">Tamanho geral da tela do PDV: {draft.theme.zoom ?? LIMITS.zoom.def}%</label>
          <input
            type="range"
            min={LIMITS.zoom.min}
            max={LIMITS.zoom.max}
            step={5}
            value={draft.theme.zoom ?? LIMITS.zoom.def}
            onChange={(e) => patch({ zoom: Number(e.target.value) === LIMITS.zoom.def ? undefined : Number(e.target.value) })}
            className="mt-2 w-full"
          />
          <p className="text-[11px] text-slate-400">Aumenta tudo junto (letras, botões, espaços). Bom para tablet ou dedo.</p>
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400">Largura do painel de pagamento: {draft.theme.pw ?? LIMITS.pw.def} px</label>
          <input
            type="range"
            min={LIMITS.pw.min}
            max={LIMITS.pw.max}
            step={10}
            value={draft.theme.pw ?? LIMITS.pw.def}
            onChange={(e) => patch({ pw: Number(e.target.value) === LIMITS.pw.def ? undefined : Number(e.target.value) })}
            className="mt-2 w-full"
          />
        </div>
      </div>
      <button type="button" onClick={() => clearFields(["font", "corners", "fs", "zoom", "pw"])} className="mt-2 text-xs text-slate-500 underline dark:text-slate-400">
        voltar letra e tamanhos ao padrão
      </button>

      {/* ---------- POSIÇÃO E BLOCOS ---------- */}
      <p className={subTitle}>Posição e blocos</p>
      <div className="mt-2">
        <label className="block text-xs text-slate-500 dark:text-slate-400">Painel de pagamento</label>
        <select value={draft.theme.pos ?? ""} onChange={(e) => patch({ pos: e.target.value === "left" ? "left" : undefined })} className={inputCls}>
          <option value="">Na direita (como hoje)</option>
          <option value="left">Na esquerda</option>
        </select>
      </div>
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Botões do topo (desmarque para esconder)</p>
      <div className="mt-1 flex flex-wrap gap-4">
        {TOP_BUTTONS.map((t) => (
          <label key={t.id} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input type="checkbox" checked={!lay.hideTop.has(t.id)} onChange={(e) => toggleTop(t.id, e.target.checked)} />
            {t.label}
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Lado esquerdo: ordem dos blocos (os de cima aparecem primeiro)</p>
      {renderBlocks("lo", LEFT_BLOCKS, lay.left)}
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Painel de pagamento: ordem dos blocos</p>
      {renderBlocks("ro", RIGHT_BLOCKS, lay.right)}
      <p className="mt-1 text-[11px] text-slate-400">Os blocos obrigatórios não podem ser escondidos, pra ninguém ficar sem o botão de finalizar a venda.</p>
      <button type="button" onClick={() => clearFields(["pos", "lo", "ro", "hide", "hideTop"])} className="mt-2 text-xs text-slate-500 underline dark:text-slate-400">
        voltar posição e blocos ao padrão
      </button>

      {/* ---------- ATALHOS ---------- */}
      <p className={subTitle}>Atalhos do teclado</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Pode usar F1 a F12, Insert ou Alt + letra/número (por exemplo Alt+P). Letra solta não vale, pra não atrapalhar o leitor de código de barras.
      </p>
      <div className="mt-2 grid max-w-xl grid-cols-[1fr_110px] items-center gap-x-3 gap-y-1.5 text-sm">
        {ACTIONS.map((a) => (
          <div key={a.id} className="contents">
            <span className="text-slate-700 dark:text-slate-300">{a.label}</span>
            <input
              value={draft.theme.keys?.[a.id] ?? a.def}
              onChange={(e) => setKey(a.id, e.target.value)}
              className={`rounded-lg border px-2 py-1 text-center text-sm dark:bg-slate-800 ${
                draft.theme.keys?.[a.id] !== undefined ? "border-amber-400" : "border-slate-300 dark:border-slate-700"
              }`}
              aria-label={`Atalho: ${a.label}`}
            />
          </div>
        ))}
      </div>
      <p className={`mt-2 text-xs ${keyCheck.error ? "text-red-600" : "text-green-600"}`}>{keyCheck.error ?? "Atalhos válidos."}</p>
      <button type="button" onClick={() => clearFields(["keys"])} className="mt-1 text-xs text-slate-500 underline dark:text-slate-400">
        voltar atalhos ao padrão
      </button>

      {/* ---------- PRÉVIA ---------- */}
      <p className="mt-5 text-xs font-medium text-slate-500 dark:text-slate-400">Prévia (mostra suas escolhas, ligado ou não)</p>
      <div className="mt-1">
        <PdvThemePreview theme={draft.theme} accent={accent} />
      </div>

      <p className={`mt-2 text-xs ${issues.length > 0 ? "text-red-600" : "text-green-600"}`}>
        {issues.length > 0 ? `Pouco contraste em: ${issues.join(", ")}. Vai ficar difícil de ler.` : "Cores bem legíveis."}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleApply}
          disabled={busy || pending !== null || !dirty}
          className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-50 dark:bg-blue-800"
        >
          {busy ? "Salvando…" : "Aplicar no PDV"}
        </button>
        <button
          type="button"
          onClick={handleReset}
          disabled={busy}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
        >
          {resetArmed ? "Clique de novo para confirmar" : "Voltar tudo ao padrão"}
        </button>
        {!dirty && !pending && <span className="text-xs text-slate-400">Nada novo pra aplicar.</span>}
        {msg && <span className={`text-sm ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
