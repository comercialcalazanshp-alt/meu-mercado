import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { InterApiError, InterConfigError } from "@/lib/inter";
import { authorizeStore, syncCharge } from "@/lib/inter-charges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// O PDV chama a cada poucos segundos enquanto espera o cliente pagar.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store_id?: string; txid?: string };
  const auth = await authorizeStore(request, body.store_id);
  if (auth instanceof Response) return auth;
  if (!body.txid || !/^[A-Za-z0-9]{26,35}$/.test(body.txid)) {
    return Response.json({ error: "txid inválido" }, { status: 400 });
  }

  // a cobrança tem que ser DESSA loja
  const { data: own } = await getSupabaseAdmin()
    .from("pix_charges")
    .select("id")
    .eq("txid", body.txid)
    .eq("store_id", body.store_id!)
    .maybeSingle();
  if (!own) return Response.json({ error: "Cobrança não encontrada" }, { status: 404 });

  try {
    const charge = await syncCharge(body.txid);
    if (!charge) return Response.json({ error: "Cobrança não encontrada" }, { status: 404 });
    return Response.json({ status: charge.status, paidAmount: charge.paid_amount, paidAt: charge.paid_at });
  } catch (e) {
    if (e instanceof InterConfigError) return Response.json({ error: e.message }, { status: 503 });
    if (e instanceof InterApiError) return Response.json({ error: e.message }, { status: 502 });
    return Response.json({ error: "Não deu pra consultar o Inter agora." }, { status: 502 });
  }
}
