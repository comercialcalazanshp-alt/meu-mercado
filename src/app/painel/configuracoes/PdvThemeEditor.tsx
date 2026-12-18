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

// Tempo pra olhar o PDV com as cores novas antes de confirmar (depois disso, volta ao anterior)
const TEST_SECONDS = 90;

type Snapshot = { theme: PdvTheme; enabled: boolean };
type Pending = { prev: Snapshot; until: number };

function undoKey(storeId: string) {
  return `mm_pdv_theme_undo_${storeId}`;
}

function sameTheme(a: PdvTheme, b: PdvTheme) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Miniatura do PDV com as cores escolhidas (usa as mesmas variáveis do PDV de verdade)
function PdvThemePreview({ theme, accent }: { theme: PdvTheme; accent: string }) {
  const c = effectiveColors(theme, accent);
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
      aria-label="Prévia do PDV com as cores escolhidas"
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[200px] flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-extrabold">
              PDV <span className="font-normal text-white/35">— venda no balcão</span>
            </p>
            <span className="rounded-md border border-[var(--mm-accent)]/50 bg-[var(--mm-accent)]/15 px-2 py-0.5 text-[var(--mm-accent)]">Pães</span>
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
          <p className="mt-2 text-right font-medium text-[var(--pdv-bad,#FF5C68)]">Cancelar venda</p>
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
          <p className="mt-2 rounded-xl bg-[var(--pdv-fin,#F0BB5E)] px-3 py-2.5 text-center text-sm font-bold text-[var(--pdv-fin-tx,#241705)]">Finalizar venda</p>
        </div>
      </div>
    </div>
  );
}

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
    setMsg({ ok: true, text: auto ? "O tempo acabou e o PDV voltou às cores anteriores." : "Desfeito. O PDV voltou às cores anteriores." });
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
  const dirty = !sameTheme(draft.theme, saved.theme) || draft.enabled !== saved.enabled;
  const eff = effectiveColors(draft.theme, accent);

  function setColor(key: ColorKey | PayKey, value: string | null) {
    setRiskArmed(false);
    setMsg(null);
    setDraft((d) => {
      const theme = { ...d.theme };
      if (value === null) delete (theme as Record<string, unknown>)[key];
      else (theme as Record<string, unknown>)[key] = value.toLowerCase();
      return { ...d, theme };
    });
  }

  async function handleApply() {
    if (busy || pending) return;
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

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">🎨 Cores do PDV</h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Mude as cores do caixa. Cor que você não mexer continua como sempre foi. O PDV pega as cores novas quando for aberto ou recarregado (Ctrl+F5).
      </p>

      {pending && (
        <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          <p>
            Cores aplicadas no PDV, em teste.{" "}
            {secondsLeft > 0
              ? `Abra o PDV (ou recarregue com Ctrl+F5) e veja. Se não confirmar em ${secondsLeft} s, volta ao anterior.`
              : "O tempo acabou sem confirmação."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                clearPending();
                setMsg({ ok: true, text: "Confirmado. As novas cores ficaram." });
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
        Usar as cores personalizadas no PDV (desligado = visual de sempre)
      </label>

      <div className="mt-3 flex flex-wrap gap-2">
        {THEME_PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() => {
              setMsg(null);
              setRiskArmed(false);
              setDraft((d) => ({ enabled: p.name === "Padrão de hoje" ? d.enabled : true, theme: { ...p.theme, ...(d.theme.payOwn ? { payOwn: true, payDin: d.theme.payDin, payPix: d.theme.payPix, payCar: d.theme.payCar, payCre: d.theme.payCre } : {}) } }));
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
        <input
          type="checkbox"
          checked={draft.theme.payOwn === true}
          onChange={(e) => {
            setMsg(null);
            setDraft((d) => {
              const theme = { ...d.theme };
              if (e.target.checked) theme.payOwn = true;
              else delete theme.payOwn;
              return { ...d, theme };
            });
          }}
        />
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

      <p className="mt-4 text-xs font-medium text-slate-500 dark:text-slate-400">Prévia (mostra suas escolhas, ligado ou não)</p>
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
          {resetArmed ? "Clique de novo para confirmar" : "Voltar ao padrão"}
        </button>
        {!dirty && !pending && <span className="text-xs text-slate-400">Nada novo pra aplicar.</span>}
        {msg && <span className={`text-sm ${msg.ok ? "text-green-600" : "text-red-600"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
