import { timingSafeEqual } from "node:crypto";
import { interWebhookSecret } from "@/lib/inter";
import { syncCharge } from "@/lib/inter-charges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function secretMatches(given: string) {
  const expected = interWebhookSecret();
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Aviso automático do Inter: "chegou um Pix". O Inter chama
//   <url cadastrada>/pix
// com a lista de Pix recebidos. A URL cadastrada leva um segredo no meio, e o
// que o aviso diz NUNCA é aceito de olhos fechados: cada txid é conferido de
// novo direto no Inter antes de marcar como pago.
export async function POST(request: Request, ctx: { params: Promise<{ secret: string; rest?: string[] }> }) {
  const { secret } = await ctx.params;
  if (!secretMatches(secret)) return new Response("not found", { status: 404 });

  const payload = (await request.json().catch(() => null)) as unknown;
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { pix?: unknown }).pix)
      ? ((payload as { pix: unknown[] }).pix as unknown[])
      : [];

  const txids = new Set<string>();
  for (const item of list) {
    const txid = item && typeof item === "object" ? (item as { txid?: unknown }).txid : null;
    if (typeof txid === "string" && /^[A-Za-z0-9]{26,35}$/.test(txid)) txids.add(txid);
  }

  let failed = false;
  for (const txid of txids) {
    try {
      await syncCharge(txid); // txid desconhecido (Pix fora do PDV) é ignorado
    } catch {
      failed = true; // erro nosso/do Inter: responde 500 pra o Inter tentar de novo
    }
  }
  return failed ? new Response("retry", { status: 500 }) : new Response(null, { status: 200 });
}
