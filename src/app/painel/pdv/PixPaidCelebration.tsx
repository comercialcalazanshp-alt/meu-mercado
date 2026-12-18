"use client";

import { useEffect, useRef, useState } from "react";

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

// Aparece no centro do PDV quando o Pix é confirmado (Pix 1) ou a venda no Pix 2 é finalizada:
// visto verde desenhando, ondas e o valor subindo. Não captura clique nem tecla (o caixa já
// pode passar o próximo produto) e some sozinha. A venda finaliza por trás, sem esperar.
export default function PixPaidCelebration({ amount, onDone }: { amount: number; onDone: () => void }) {
  const [shown, setShown] = useState(0);
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const start = performance.now();
    const ms = 900;
    function step(now: number) {
      const p = Math.min(1, (now - start) / ms);
      setShown(amount * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    }
    if (reduce) raf = requestAnimationFrame(() => setShown(amount));
    else raf = requestAnimationFrame(step);
    const timer = setTimeout(() => doneRef.current(), 3200);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [amount]);

  return (
    <div className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center px-4" role="status" aria-live="polite">
      <style>{`
        @keyframes ppc-in{0%{opacity:0;transform:scale(.8)}100%{opacity:1;transform:none}}
        @keyframes ppc-out{0%{opacity:1}100%{opacity:0;transform:scale(1.04)}}
        @keyframes ppc-bg{0%{opacity:0}15%{opacity:1}85%{opacity:1}100%{opacity:0}}
        @keyframes ppc-draw{to{stroke-dashoffset:0}}
        @keyframes ppc-ring{0%{transform:scale(.8);opacity:.7}100%{transform:scale(2);opacity:0}}
        .ppc-bg{animation:ppc-bg 3.2s ease-in-out both}
        .ppc-card{animation:ppc-in .5s cubic-bezier(.2,.8,.2,1) both,ppc-out .4s 2.8s ease-in forwards}
        .ppc-ring{position:absolute;inset:0;border-radius:9999px;border:3px solid var(--pdv-ok,#34E88C);opacity:0;animation:ppc-ring 1.8s ease-out infinite}
        .ppc-c{fill:none;stroke:var(--pdv-ok,#34E88C);stroke-width:3;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:170;stroke-dashoffset:170}
        .ppc-c.a{animation:ppc-draw .7s .1s ease-out forwards}
        .ppc-c.b{animation:ppc-draw .45s .65s ease-out forwards}
        @media (prefers-reduced-motion: reduce){.ppc-bg,.ppc-card,.ppc-ring,.ppc-c{animation:none!important}.ppc-c{stroke-dashoffset:0}.ppc-ring{display:none}}
      `}</style>
      <div aria-hidden className="ppc-bg absolute inset-0 bg-black/55 backdrop-blur-[2px]" />
      <div className="ppc-card relative flex flex-col items-center gap-5 rounded-[2rem] border border-[var(--pdv-ok,#34E88C)]/30 bg-[#06100b]/95 px-10 py-9 shadow-2xl shadow-black/70 sm:px-20 sm:py-12">
        <div className="relative h-36 w-36 shrink-0 sm:h-48 sm:w-48">
          <span className="ppc-ring" />
          <span className="ppc-ring" style={{ animationDelay: ".6s" }} />
          <span className="ppc-ring" style={{ animationDelay: "1.2s" }} />
          <svg viewBox="0 0 60 60" className="relative h-full w-full" aria-hidden>
            <circle className="ppc-c a" cx="30" cy="30" r="26" />
            <path className="ppc-c b" d="M19 31l8 8 15-17" />
          </svg>
        </div>
        <div className="text-center">
          <p className="text-2xl font-semibold tracking-wide text-[var(--pdv-ok,#34E88C)] sm:text-3xl">Pix recebido</p>
          <p className="mt-1 text-5xl font-bold tabular-nums text-[var(--pdv-tx,#F5F3EF)] sm:text-7xl">{BRL.format(shown)}</p>
        </div>
      </div>
    </div>
  );
}
