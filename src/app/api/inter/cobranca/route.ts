import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { InterApiError, InterConfigError, createCob } from "@/lib/inter";
import { authorizeStore } from "@/lib/inter-charges";
import { buildPixDynamicBRCode } from "@/lib/pix-brcode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPIRES_SECONDS = 600; // o QR vale 10 minutos
const MAX_AMOUNT = 10000;

// Gera a cobrança Pix (QR único) de uma venda do PDV.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store_id?: string; amount?: number };
  const auth = await authorizeStore(request, body.store_id);
  if (auth instanceof Response) return auth;

  const amount = Math.round(Number(body.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    return Response.json({ error: "Valor inválido pra cobrança Pix." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data: store } = await admin
    .from("stores")
    .select("id, name, pix_city, inter_pix_enabled, inter_pix_key")
    .eq("id", body.store_id!)
    .maybeSingle();
  if (!store?.inter_pix_enabled || !store.inter_pix_key) {
    return Response.json({ error: "O Pix automático do Inter não está ligado nas Configurações." }, { status: 409 });
  }

  const txid = randomUUID().replace(/-/g, ""); // 32 letras/números (o Inter aceita de 26 a 35)

  try {
    const cob = await createCob({
      txid,
      amount,
      key: store.inter_pix_key,
      description: `Compra em ${store.name}`,
      expiresInSeconds: EXPIRES_SECONDS,
    });

    const brcode =
      cob.pixCopiaECola ||
      (cob.location ? buildPixDynamicBRCode({ location: cob.location, merchantName: store.name, merchantCity: store.pix_city || "BRASIL" }) : null);
    if (!brcode) {
      return Response.json({ error: "O Inter criou a cobrança mas não devolveu o código do Pix." }, { status: 502 });
    }

    const { error: insertError } = await admin.from("pix_charges").insert({
      store_id: store.id,
      txid,
      amount,
      pix_copia_cola: brcode,
      expires_at: new Date(Date.now() + EXPIRES_SECONDS * 1000).toISOString(),
      created_by: auth.userId,
    });
    if (insertError) {
      return Response.json({ error: "Não deu pra registrar a cobrança: " + insertError.message }, { status: 500 });
    }

    return Response.json({ txid, brcode, amount, expiresInSeconds: EXPIRES_SECONDS });
  } catch (e) {
    if (e instanceof InterConfigError) return Response.json({ error: e.message }, { status: 503 });
    if (e instanceof InterApiError) return Response.json({ error: e.message }, { status: 502 });
    return Response.json({ error: "Não deu pra falar com o Inter agora. Use o QR manual." }, { status: 502 });
  }
}
