import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { MpApiError, createPixPayment } from "@/lib/mercadopago";
import { authorizeStore, getStoreMpToken } from "@/lib/pix-charges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPIRES_MINUTES = 30; // o Mercado Pago não aceita Pix com menos de 30 min de validade
const MAX_AMOUNT = 10000;

// Gera a cobrança Pix (QR único) de uma venda do PDV.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store_id?: string; amount?: number };
  const auth = await authorizeStore(request, body.store_id);
  if (auth instanceof Response) return auth;

  const amount = Math.round(Number(body.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 0.01 || amount > MAX_AMOUNT) {
    return Response.json({ error: "Valor inválido pra cobrança Pix." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  const { data: store } = await admin.from("stores").select("id, name, mp_pix_enabled").eq("id", body.store_id!).maybeSingle();
  if (!store?.mp_pix_enabled) {
    return Response.json({ error: "O Pix automático do Mercado Pago não está ligado nas Configurações." }, { status: 409 });
  }
  const token = await getStoreMpToken(store.id);
  if (!token) {
    return Response.json({ error: "Falta colar o token do Mercado Pago nas Configurações." }, { status: 409 });
  }

  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  const txid = randomUUID().replace(/-/g, "");
  const expiresAt = new Date(Date.now() + EXPIRES_MINUTES * 60 * 1000);

  try {
    const payment = await createPixPayment(token, {
      txid,
      amount,
      description: `Compra em ${store.name}`,
      notificationUrl: `https://${host}/api/mercadopago/webhook/${txid}`,
      expiresAt,
    });
    const brcode = payment.point_of_interaction?.transaction_data?.qr_code;
    if (!payment.id || !brcode) {
      return Response.json({ error: "O Mercado Pago criou a cobrança mas não devolveu o código do Pix." }, { status: 502 });
    }

    const { error: insertError } = await admin.from("pix_charges").insert({
      store_id: store.id,
      txid,
      amount,
      provider: "mercadopago",
      provider_id: String(payment.id),
      pix_copia_cola: brcode,
      expires_at: expiresAt.toISOString(),
      created_by: auth.userId,
    });
    if (insertError) {
      return Response.json({ error: "Não deu pra registrar a cobrança: " + insertError.message }, { status: 500 });
    }

    return Response.json({ txid, brcode, amount, expiresInSeconds: EXPIRES_MINUTES * 60 });
  } catch (e) {
    if (e instanceof MpApiError) return Response.json({ error: e.message }, { status: 502 });
    return Response.json({ error: "Não deu pra falar com o Mercado Pago agora. Use o QR manual." }, { status: 502 });
  }
}
