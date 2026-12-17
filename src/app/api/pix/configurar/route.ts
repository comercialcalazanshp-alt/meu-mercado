import { MpApiError, getAccount } from "@/lib/mercadopago";
import { authorizeStore, getStoreMpToken } from "@/lib/pix-charges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Botão "Testar conexão" das Configurações (só dono / acesso completo):
// confere se o token guardado funciona e mostra de quem é a conta.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { store_id?: string };
  const auth = await authorizeStore(request, body.store_id, { ownerOnly: true });
  if (auth instanceof Response) return auth;

  const token = await getStoreMpToken(body.store_id!);
  if (!token) return Response.json({ ok: false, message: "Ainda não tem token salvo. Cole o Access Token e clique em Salvar." });

  try {
    const account = await getAccount(token);
    if (account.limited) {
      return Response.json({ ok: true, message: "O token foi aceito, mas o Mercado Pago não deixou ler o nome da conta. Faça um Pix de teste no PDV pra confirmar." });
    }
    const who = account.nickname || account.email || (account.id ? `conta ${account.id}` : "sua conta");
    const isTest = token.startsWith("TEST-") || /^TESTUSER/i.test(String(account.nickname ?? ""));
    if (isTest) {
      return Response.json({
        ok: false,
        message: `Esse token é de TESTE (conta ${who}): os Pix não são de verdade. Copie o Access Token da aba Produção, no painel do Mercado Pago.`,
      });
    }
    return Response.json({ ok: true, message: `Conectado ao Mercado Pago: ${who}.` });
  } catch (e) {
    if (e instanceof MpApiError) return Response.json({ ok: false, message: e.message });
    return Response.json({ ok: false, message: "Não deu pra falar com o Mercado Pago agora." });
  }
}
