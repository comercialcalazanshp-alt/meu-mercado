import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getOrder } from "@/lib/mercadopago";

export type PixCharge = {
  id: string;
  store_id: string;
  txid: string;
  amount: number;
  status: "pendente" | "pago" | "cancelado" | "expirado";
  pix_copia_cola: string | null;
  provider_id: string | null;
  end_to_end_id: string | null;
  paid_amount: number | null;
  paid_at: string | null;
  expires_at: string;
};

// Quem está chamando precisa estar logado e ser da equipe da loja (caixa
// também vale — é quem usa o PDV) ou, com `ownerOnly`, dono/completo.
// Devolve o id do usuário, ou uma Response de erro pronta.
export async function authorizeStore(
  request: Request,
  storeId: string | undefined,
  options: { ownerOnly?: boolean } = {},
): Promise<{ userId: string } | Response> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader) return Response.json({ error: "Não autenticado" }, { status: 401 });
  if (!storeId) return Response.json({ error: "store_id é obrigatório" }, { status: 400 });

  const scoped = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  // Uma consulta só: o banco confere a assinatura do login e diz se a loja é sua.
  // O id do usuário vem do próprio token (só serve pra registrar quem criou).
  const { data: ids, error: idsError } = await scoped.rpc(options.ownerOnly ? "my_store_ids" : "my_pdv_store_ids");
  if (idsError || !Array.isArray(ids) || !ids.includes(storeId)) {
    return Response.json({ error: "Essa loja não é sua" }, { status: 403 });
  }
  let userId = "";
  try {
    const payload = authHeader.replace(/^Bearer\s+/i, "").split(".")[1];
    userId = String(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).sub ?? "");
  } catch {
    // sem id: segue, o login já foi validado pelo banco
  }
  return { userId };
}

// Token do Mercado Pago da loja (só o servidor consegue ler).
export async function getStoreMpToken(storeId: string): Promise<string | null> {
  const { data } = await getSupabaseAdmin().from("store_secrets").select("mp_access_token").eq("store_id", storeId).maybeSingle();
  return data?.mp_access_token ?? null;
}

// Pergunta ao Mercado Pago (que é a fonte da verdade) e atualiza o banco.
// Usada tanto pelo aviso automático (webhook) quanto pela conferência do PDV:
// o que o aviso "diz" nunca é aceito — sempre se confere o pagamento de novo.
export async function syncCharge(txid: string): Promise<PixCharge | null> {
  const admin = getSupabaseAdmin();
  const { data: charge } = await admin.from("pix_charges").select("*").eq("txid", txid).maybeSingle();
  if (!charge) return null;
  if (charge.status !== "pendente" || !charge.provider_id) return charge as PixCharge;

  const token = await getStoreMpToken(charge.store_id);
  if (!token) return charge as PixCharge;

  const order = await getOrder(token, charge.provider_id);
  // tem que ser o pedido DESSA cobrança
  if (order.external_reference !== charge.txid || String(order.id) !== String(charge.provider_id)) {
    return charge as PixCharge;
  }

  if (order.status === "processed" && (order.status_detail === "accredited" || order.status_detail === "partially_refunded")) {
    const received = Number(order.total_amount ?? 0);
    if (received + 0.001 >= Number(charge.amount)) {
      const { data } = await admin
        .from("pix_charges")
        .update({ status: "pago", paid_amount: Math.round(received * 100) / 100, paid_at: new Date().toISOString() })
        .eq("id", charge.id)
        .eq("status", "pendente")
        .select("*")
        .maybeSingle();
      if (data) return data as PixCharge;
      const { data: again } = await admin.from("pix_charges").select("*").eq("id", charge.id).single();
      return again as PixCharge;
    }
    return charge as PixCharge; // valor menor que o da venda: segue pendente, o caixa decide
  }

  const cancelled = ["canceled", "failed", "refunded", "charged_back"].includes(order.status);
  const venceu = new Date(charge.expires_at).getTime() + 30_000 < Date.now();
  if (cancelled || venceu) {
    const { data } = await admin
      .from("pix_charges")
      .update({ status: cancelled ? "cancelado" : "expirado" })
      .eq("id", charge.id)
      .eq("status", "pendente")
      .select("*")
      .maybeSingle();
    if (data) return data as PixCharge;
  }
  return charge as PixCharge;
}
