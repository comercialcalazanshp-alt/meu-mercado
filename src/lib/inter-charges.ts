import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getCob } from "@/lib/inter";

export type PixCharge = {
  id: string;
  store_id: string;
  txid: string;
  amount: number;
  status: "pendente" | "pago" | "cancelado" | "expirado";
  pix_copia_cola: string | null;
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
  const { data: userData, error: userError } = await scoped.auth.getUser();
  if (userError || !userData.user) return Response.json({ error: "Sessão inválida" }, { status: 401 });

  const { data: ids, error: idsError } = await scoped.rpc(options.ownerOnly ? "my_store_ids" : "my_pdv_store_ids");
  if (idsError || !Array.isArray(ids) || !ids.includes(storeId)) {
    return Response.json({ error: "Essa loja não é sua" }, { status: 403 });
  }
  return { userId: userData.user.id };
}

// Pergunta ao Inter (que é a fonte da verdade) e atualiza o banco. Usada
// tanto pelo aviso automático (webhook) quanto pela conferência do PDV.
export async function syncCharge(txid: string): Promise<PixCharge | null> {
  const admin = getSupabaseAdmin();
  const { data: charge } = await admin.from("pix_charges").select("*").eq("txid", txid).maybeSingle();
  if (!charge) return null;
  if (charge.status !== "pendente") return charge as PixCharge;

  const cob = await getCob(txid);

  if (cob.status === "CONCLUIDA") {
    const pagos = cob.pix ?? [];
    const received = pagos.length > 0 ? pagos.reduce((sum, p) => sum + Number(p.valor), 0) : Number(cob.valor?.original ?? charge.amount);
    if (received + 0.001 >= Number(charge.amount)) {
      const { data } = await admin
        .from("pix_charges")
        .update({
          status: "pago",
          end_to_end_id: pagos[0]?.endToEndId ?? null,
          paid_amount: Math.round(received * 100) / 100,
          paid_at: pagos[0]?.horario ?? new Date().toISOString(),
        })
        .eq("id", charge.id)
        .eq("status", "pendente")
        .select("*")
        .maybeSingle();
      if (data) return data as PixCharge;
      const { data: again } = await admin.from("pix_charges").select("*").eq("id", charge.id).single();
      return again as PixCharge;
    }
    return charge as PixCharge; // pago a menos: segue pendente, o caixa decide
  }

  const removida = cob.status.startsWith("REMOVIDA");
  const venceu = new Date(charge.expires_at).getTime() + 30_000 < Date.now();
  if (removida || venceu) {
    const { data } = await admin
      .from("pix_charges")
      .update({ status: removida ? "cancelado" : "expirado" })
      .eq("id", charge.id)
      .eq("status", "pendente")
      .select("*")
      .maybeSingle();
    if (data) return data as PixCharge;
  }
  return charge as PixCharge;
}
