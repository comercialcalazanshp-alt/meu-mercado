"use client";

import { useEffect, useRef, useState } from "react";

export type IdleStyle = "a" | "b" | "c" | "todos";

type Props = {
  enabled: boolean;
  minutes: number;
  style: IdleStyle;
  // true quando tem venda em andamento, Pix esperando, janela aberta etc. — a tela de descanso nunca aparece por cima
  blocked: boolean;
  name: string;
  brandColor: string;
  accentColor: string;
  onWake: () => void;
};

const TP = Math.PI * 2;
const DEFAULT_BLUE = "71,117,245";
const DEFAULT_AMBER = "245,158,11";

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// O azul-marinho do cadastro é escuro demais pra brilhar em fundo preto:
// mantém o mesmo tom (matiz) e clareia, assim continua sendo "o azul do mercado".
function glowFromBrand(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return DEFAULT_BLUE;
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.08) return DEFAULT_BLUE; // cinza/preto/branco: sem matiz pra aproveitar
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const l = 0.62;
  const s = 0.9;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `${Math.round((r1 + m) * 255)},${Math.round((g1 + m) * 255)},${Math.round((b1 + m) * 255)}`;
}

function amberFromAccent(hex: string): string {
  const rgb = hexToRgb(hex);
  return rgb ? rgb.join(",") : DEFAULT_AMBER;
}

const BLIPS: [number, number][] = [
  [0.7, 60],
  [2.2, 110],
  [3.6, 85],
  [5.1, 140],
  [4.3, 45],
];

function Overlay({ style, name, blue, amber, onWake }: { style: "a" | "b" | "c"; name: string; blue: string; amber: string; onWake: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W = 0;
    let H = 0;
    let particles: { x: number; y: number; vx: number; vy: number; a: boolean }[] = [];
    let stars: { x: number; y: number; p: number }[] = [];
    let mouseX = -1;
    let mouseY = -1;
    let raf = 0;

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      W = window.innerWidth;
      H = window.innerHeight;
      canvas!.width = W * dpr;
      canvas!.height = H * dpr;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(130, (W * H) / 14000));
      particles = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.4,
        vy: (Math.random() - 0.5) * 0.4,
        a: i % 5 === 0,
      }));
      stars = Array.from({ length: 110 }, () => ({ x: Math.random() * W, y: Math.random() * H * 0.55, p: Math.random() * TP }));
    }
    resize();
    window.addEventListener("resize", resize);
    const onMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
    };
    window.addEventListener("mousemove", onMove);

    function drawA() {
      const link = Math.min(150, Math.max(110, W / 10));
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!reduceMotion) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < 0 || p.x > W) p.vx = -p.vx;
          if (p.y < 0 || p.y > H) p.vy = -p.vy;
        }
        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d < link) {
            ctx!.strokeStyle = `rgba(${blue},${(1 - d / link) * 0.38})`;
            ctx!.lineWidth = 0.8;
            ctx!.beginPath();
            ctx!.moveTo(p.x, p.y);
            ctx!.lineTo(q.x, q.y);
            ctx!.stroke();
          }
        }
        if (mouseX >= 0) {
          const ed = Math.hypot(p.x - mouseX, p.y - mouseY);
          if (ed < 170) {
            ctx!.strokeStyle = `rgba(${amber},${(1 - ed / 170) * 0.6})`;
            ctx!.beginPath();
            ctx!.moveTo(p.x, p.y);
            ctx!.lineTo(mouseX, mouseY);
            ctx!.stroke();
          }
        }
        ctx!.fillStyle = `rgba(${p.a ? amber : blue},0.95)`;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, p.a ? 2.8 : 2, 0, TP);
        ctx!.fill();
      }
    }

    function drawB(t: number) {
      const cx = W / 2;
      const cy = H / 2;
      const R = Math.min(W, H) * 0.46;
      ctx!.lineWidth = 1;
      for (let k = 1; k <= 3; k++) {
        ctx!.strokeStyle = `rgba(${blue},0.16)`;
        ctx!.beginPath();
        ctx!.arc(cx, cy, (R * k) / 3, 0, TP);
        ctx!.stroke();
      }
      for (let m = 0; m < 72; m++) {
        const a = (m / 72) * TP;
        const l = m % 6 === 0 ? 11 : 5;
        ctx!.strokeStyle = `rgba(${blue},0.34)`;
        ctx!.beginPath();
        ctx!.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx!.lineTo(cx + Math.cos(a) * (R - l), cy + Math.sin(a) * (R - l));
        ctx!.stroke();
      }
      for (let n = 0; n < 3; n++) {
        const ph = (t / 2600 + n / 3) % 1;
        ctx!.strokeStyle = `rgba(${blue},${(1 - ph) * 0.55})`;
        ctx!.lineWidth = 1.5;
        ctx!.beginPath();
        ctx!.arc(cx, cy, ph * R, 0, TP);
        ctx!.stroke();
      }
      const sweep = (t / 1800) % TP;
      ctx!.lineWidth = 2.5;
      for (let s = 0; s < 44; s++) {
        const aa = sweep - s * 0.022;
        ctx!.strokeStyle = `rgba(${blue},${0.45 * (1 - s / 44)})`;
        ctx!.beginPath();
        ctx!.moveTo(cx, cy);
        ctx!.lineTo(cx + Math.cos(aa) * R, cy + Math.sin(aa) * R);
        ctx!.stroke();
      }
      for (const [ang, dist] of BLIPS) {
        const df = (((sweep - ang) % TP) + TP) % TP;
        const al = Math.max(0, 1 - df / 3);
        if (al > 0) {
          ctx!.fillStyle = `rgba(${amber},${al})`;
          ctx!.beginPath();
          ctx!.arc(cx + Math.cos(ang) * (dist * R) / 150, cy + Math.sin(ang) * (dist * R) / 150, 3.5, 0, TP);
          ctx!.fill();
        }
      }
    }

    function drawC(t: number) {
      const hy = H * 0.56;
      for (const st of stars) {
        ctx!.fillStyle = `rgba(245,243,239,${0.25 + 0.35 * Math.sin(t / 900 + st.p)})`;
        ctx!.fillRect(st.x, st.y, 1.6, 1.6);
      }
      const gr = ctx!.createLinearGradient(0, hy - 80, 0, hy);
      gr.addColorStop(0, `rgba(${amber},0)`);
      gr.addColorStop(1, `rgba(${amber},0.22)`);
      ctx!.fillStyle = gr;
      ctx!.fillRect(0, hy - 80, W, 80);
      ctx!.strokeStyle = `rgba(${amber},0.85)`;
      ctx!.lineWidth = 1.4;
      ctx!.beginPath();
      ctx!.moveTo(0, hy);
      ctx!.lineTo(W, hy);
      ctx!.stroke();
      ctx!.lineWidth = 1;
      for (let i = -14; i <= 14; i++) {
        ctx!.strokeStyle = `rgba(${blue},0.4)`;
        ctx!.beginPath();
        ctx!.moveTo(W / 2 + i * W * 0.012, hy);
        ctx!.lineTo(W / 2 + i * W * 0.15, H);
        ctx!.stroke();
      }
      for (let k = 0; k < 14; k++) {
        const z = (k + ((t / 1500) % 1)) / 14;
        const y = hy + (H - hy) * Math.pow(z, 2.1);
        ctx!.strokeStyle = `rgba(${blue},${0.1 + z * 0.55})`;
        ctx!.beginPath();
        ctx!.moveTo(0, y);
        ctx!.lineTo(W, y);
        ctx!.stroke();
      }
    }

    function frame(t: number) {
      ctx!.clearRect(0, 0, W, H);
      if (style === "a") drawA();
      else if (style === "b") drawB(t);
      else drawC(t);
      if (!reduceMotion) raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("mousemove", onMove);
    };
  }, [style, blue, amber]);

  const nameTop = style === "c" ? "20%" : "40%";
  return (
    <div
      onClick={onWake}
      className="fixed inset-0 z-[100] select-none overflow-hidden"
      style={{ background: "#02040b", color: "#F5F3EF", cursor: "none" }}
      role="presentation"
    >
      <style>{`
        @keyframes idl-glow{0%,100%{text-shadow:0 0 14px rgba(${blue},.45),0 0 2px rgba(255,255,255,.5)}50%{text-shadow:0 0 34px rgba(${blue},.9),0 0 2px rgba(255,255,255,.8)}}
        @keyframes idl-sweep{0%{background-position:200% 0}100%{background-position:-200% 0}}
        @keyframes idl-blink{0%,100%{opacity:1}50%{opacity:.25}}
        @media (prefers-reduced-motion: reduce){.idl-anim{animation:none!important}}
      `}</style>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {[
        "left-5 top-5 border-r-0 border-b-0",
        "right-5 top-5 border-l-0 border-b-0",
        "left-5 bottom-5 border-r-0 border-t-0",
        "right-5 bottom-5 border-l-0 border-t-0",
      ].map((pos) => (
        <div key={pos} className={`absolute h-6 w-6 border ${pos}`} style={{ borderColor: `rgba(${blue},.55)` }} />
      ))}
      <div className="absolute left-0 right-0 text-center" style={{ top: nameTop }}>
        <div
          className="idl-anim px-6 font-medium uppercase"
          style={{
            fontSize: "clamp(28px, 4.6vw, 72px)",
            letterSpacing: "0.2em",
            animation: "idl-glow 4s ease-in-out infinite",
          }}
        >
          {name}
        </div>
        <div
          className="idl-anim mx-auto mt-4 h-px w-[min(320px,60vw)]"
          style={{
            background: `linear-gradient(90deg,transparent,rgb(${blue}),transparent)`,
            backgroundSize: "200% 100%",
            animation: "idl-sweep 3s linear infinite",
          }}
        />
        <div className="mt-4 font-mono text-xs tracking-[0.3em]" style={{ color: `rgb(${blue})`, filter: "brightness(1.4)" }}>
          <span className="idl-anim" style={{ animation: "idl-blink 1.6s infinite" }}>
            ●
          </span>{" "}
          CAIXA LIVRE
        </div>
      </div>
      <div className="absolute bottom-8 left-0 right-0 text-center">
        <div className="font-mono text-3xl tracking-[0.15em] tabular-nums sm:text-4xl">{now.toLocaleTimeString("pt-BR")}</div>
        <div className="mt-1 text-xs tracking-widest" style={{ color: "#7d86a0" }}>
          {now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }).toUpperCase()}
        </div>
        <div className="mt-3 text-[10px] tracking-widest" style={{ color: "#4f566b" }}>
          TOQUE OU TECLE PARA VOLTAR AO CAIXA
        </div>
      </div>
    </div>
  );
}

export default function PdvIdleScreen({ enabled, minutes, style, blocked, name, brandColor, accentColor, onWake }: Props) {
  const [idle, setIdle] = useState(false);
  const [shown, setShown] = useState<"a" | "b" | "c">("a");
  const rotateRef = useRef(0);
  const idleRef = useRef(false);
  const onWakeRef = useRef(onWake);
  useEffect(() => {
    onWakeRef.current = onWake;
  }, [onWake]);

  const active = enabled && !blocked;

  useEffect(() => {
    idleRef.current = idle;
  }, [idle]);

  useEffect(() => {
    if (!active) {
      // setIdle(false) em effect é intencional: venda/Pix em andamento derruba a tela na hora
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIdle(false);
      return;
    }
    const delay = Math.max(1, minutes) * 60_000;
    let timer: ReturnType<typeof setTimeout>;

    function arm() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        let next: "a" | "b" | "c";
        if (style === "todos") {
          const order = ["a", "b", "c"] as const;
          next = order[rotateRef.current % 3];
          rotateRef.current += 1;
        } else {
          next = style;
        }
        setShown(next);
        setIdle(true);
        // cursor já no campo de busca: o leitor de código de barras digita tudo de uma vez,
        // e o código inteiro tem que cair no campo (a tela some e o produto entra no carrinho)
        onWakeRef.current();
      }, delay);
    }

    function activity(e: Event) {
      if (e.type === "mousemove" && (e as MouseEvent).movementX === 0 && (e as MouseEvent).movementY === 0) return;
      if (idleRef.current) {
        setIdle(false);
        // sem preventDefault: se foi o leitor de código de barras, a tecla segue pro campo de busca
        setTimeout(() => onWakeRef.current(), 0);
      }
      arm();
    }

    // "input"/"paste": leitor de código de barras que escreve direto no campo, sem evento de tecla
    const events = ["mousemove", "mousedown", "keydown", "touchstart", "wheel", "input", "paste"] as const;
    for (const ev of events) window.addEventListener(ev, activity, { passive: true });
    arm();
    return () => {
      clearTimeout(timer);
      for (const ev of events) window.removeEventListener(ev, activity);
    };
  }, [active, minutes, style]);

  if (!active || !idle) return null;
  return (
    <Overlay
      style={shown}
      name={name}
      blue={glowFromBrand(brandColor)}
      amber={amberFromAccent(accentColor)}
      onWake={() => {
        setIdle(false);
        onWakeRef.current();
      }}
    />
  );
}
