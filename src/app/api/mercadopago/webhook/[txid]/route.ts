import { syncCharge } from "@/lib/pix-charges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Aviso automático do Mercado Pago: "algo mudou nesse pagamento". A URL leva o
// código da cobrança (impossível de adivinhar), e o conteúdo do aviso NUNCA é
// aceito de olhos fechados: o pagamento é conferido de novo direto no
// Mercado Pago antes de marcar como pago.
export async function POST(_request: Request, ctx: { params: Promise<{ txid: string }> }) {
  const { txid } = await ctx.params;
  if (!/^[A-Za-z0-9]{26,35}$/.test(txid)) return new Response("not found", { status: 404 });
  try {
    await syncCharge(txid);
  } catch {
    return new Response("retry", { status: 500 }); // erro nosso/deles: o Mercado Pago tenta de novo
  }
  return new Response(null, { status: 200 });
}
