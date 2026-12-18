"use client";

import { useEffect, useRef, useState } from "react";

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

// Aparece por cima do PDV quando o Pix 1 é confirmado: visto verde desenhando,
// ondas e o valor subindo. Não captura clique nem tecla (o caixa já pode passar o
// próximo produto) e some sozinha. A venda finaliza por trás, sem esperar.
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
    const timer = setTimeout(() => doneRef.current(), 2800);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [amount]);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-24 z-[90] flex justify-center px-4" role="status" aria-live="polite">
      <style>{`
        @keyframes ppc-in{0%{opacity:0;transform:translateY(-14px) scale(.94)}100%{opacity:1;transform:none}}
        @keyframes ppc-out{0%{opacity:1}100%{opacity:0;transform:translateY(-8px)}}
        @keyframes ppc-draw{to{stroke-dashoffset:0}}
        @keyframes ppc-ring{0%{transform:scale(.7);opacity:.7}100%{transform:scale(2.3);opacity:0}}
        .ppc-card{animation:ppc-in .45s cubic-bezier(.2,.8,.2,1) both,ppc-out .4s 2.4s ease-in forwards}
        .ppc-ring{position:absolute;inset:0;border-radius:9999px;border:2px solid #34E88C;opacity:0;animation:ppc-ring 1.8s ease-out infinite}
        .ppc-c{fill:none;stroke:#34E88C;stroke-width:3;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:170;stroke-dashoffset:170}
        .ppc-c.a{animation:ppc-draw .7s .1s ease-out forwards}
        .ppc-c.b{animation:ppc-draw .45s .65s ease-out forwards}
        @media (prefers-reduced-motion: reduce){.ppc-card,.ppc-ring,.ppc-c{animation:none!important}.ppc-c{stroke-dashoffset:0}.ppc-ring{display:none}}
      `}</style>
      <div
        className="ppc-card flex items-center gap-4 rounded-2xl border border-[#34E88C]/30 bg-[#06100b]/95 px-6 py-4 shadow-2xl shadow-black/60 backdrop-blur"
      >
        <div className="relative h-14 w-14 shrink-0">
          <span className="ppc-ring" />
          <span className="ppc-ring" style={{ animationDelay: ".6s" }} />
          <span className="ppc-ring" style={{ animationDelay: "1.2s" }} />
          <svg viewBox="0 0 60 60" className="relative h-14 w-14" aria-hidden>
            <circle className="ppc-c a" cx="30" cy="30" r="26" />
            <path className="ppc-c b" d="M19 31l8 8 15-17" />
          </svg>
        </div>
        <div>
          <p className="text-sm font-semibold text-[#34E88C]">Pix recebido</p>
          <p className="text-2xl font-bold tabular-nums text-[#F5F3EF]">{BRL.format(shown)}</p>
        </div>
      </div>
    </div>
  );
}
