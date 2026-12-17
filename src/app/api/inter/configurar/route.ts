import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { InterApiError, InterConfigError, getWebhook, interMissingConfig, interWebhookSecret, setWebhook, testConnection } from "@/lib/inter";
import { authorizeStore } from "@/lib/inter-charges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Botões da tela de Configurações (só dono / acesso completo):
//   "testar"  → confere se o Inter aceita Client ID, Secret e certificado
//   "webhook" → cadastra no Inter o endereço que recebe o aviso "Pix recebido"
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store_id?: string; action?: string };
  const auth = await authorizeStore(request, body.store_id, { ownerOnly: true });
  if (auth instanceof Response) return auth;

  const missing = interMissingConfig();
  if (missing.length > 0) {
    return Response.json(
      { ok: false, message: `Ainda faltam configurações na Vercel: ${missing.join(", ")}.` },
      { status: 200 },
    );
  }

  try {
    if (body.action === "testar") {
      await testConnection();
      return Response.json({ ok: true, message: "Conexão com o Inter funcionando." });
    }

    if (body.action === "webhook") {
      const secret = interWebhookSecret();
      if (!secret) {
        return Response.json({ ok: false, message: "Falta a configuração INTER_WEBHOOK_SECRET na Vercel." });
      }
      const { data: store } = await getSupabaseAdmin().from("stores").select("inter_pix_key").eq("id", body.store_id!).maybeSingle();
      if (!store?.inter_pix_key) {
        return Response.json({ ok: false, message: "Escolha a chave Pix do Inter antes de ativar o aviso." });
      }
      const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
      if (!host) return Response.json({ ok: false, message: "Não deu pra descobrir o endereço do site." });
      const proto = host.startsWith("localhost") ? "http" : "https";
      if (proto !== "https") {
        return Response.json({ ok: false, message: "O aviso automático só pode ser cadastrado pelo site publicado (https)." });
      }
      const url = `${proto}://${host}/api/inter/webhook/${secret}`;
      await setWebhook(store.inter_pix_key, url);
      const check = await getWebhook(store.inter_pix_key);
      const ok = !!check?.webhookUrl;
      return Response.json({
        ok,
        message: ok ? "Aviso automático ativado no Inter." : "O Inter aceitou, mas não confirmou o cadastro. Tente de novo.",
      });
    }

    return Response.json({ ok: false, message: "Ação desconhecida." }, { status: 400 });
  } catch (e) {
    if (e instanceof InterConfigError || e instanceof InterApiError) {
      return Response.json({ ok: false, message: e.message });
    }
    return Response.json({ ok: false, message: "Não deu pra falar com o Inter agora." });
  }
}
