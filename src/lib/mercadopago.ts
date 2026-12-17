import "server-only";

// Cliente mínimo da API do Mercado Pago pra cobrar Pix no balcão.
// Docs: https://www.mercadopago.com.br/developers (Pagamentos → Pix)
// O token de acesso é DA LOJA (fica no cofre store_secrets), não do sistema.
// MP_API_BASE só existe pra teste local contra um servidor de mentira.

function base() {
  return (process.env.MP_API_BASE || "https://api.mercadopago.com").replace(/\/+$/, "");
}

export class MpApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function describeError(json: unknown): string {
  if (json && typeof json === "object") {
    const j = json as { message?: string; error?: string; cause?: { description?: string }[] };
    return j.cause?.[0]?.description || j.message || j.error || JSON.stringify(json).slice(0, 200);
  }
  return typeof json === "string" ? json.slice(0, 200) : "sem detalhe";
}

async function call(token: string, method: string, path: string, body?: unknown, idempotencyKey?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["X-Idempotency-Key"] = idempotencyKey;
  let res: Response;
  try {
    res = await fetch(base() + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
  } catch {
    throw new MpApiError("Não deu pra falar com o Mercado Pago agora.", 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (res.status === 401) {
    throw new MpApiError("O Mercado Pago não aceitou o token. Copie de novo o Access Token de produção.", 401);
  }
  if (!res.ok) throw new MpApiError(describeError(json), res.status);
  return json;
}

// Pedido (order) do Mercado Pago. Pago = status "processed" + status_detail "accredited".
export type MpOrder = {
  id: string;
  status: string; // created | action_required | processing | processed | canceled | failed | refunded | charged_back
  status_detail?: string;
  total_amount?: string;
  external_reference?: string;
  transactions?: {
    payments?: { id?: string; status?: string; status_detail?: string; amount?: string; payment_method?: { qr_code?: string } }[];
  };
};

// Cria um pedido de Pix (API de Orders — a de Pagamentos está sendo descontinuada).
// Validade do Pix: no mínimo 30 minutos, em formato ISO 8601 (PT30M).
export async function createPixOrder(
  token: string,
  params: { txid: string; amount: number; expiresInMinutes: number },
) {
  const value = params.amount.toFixed(2);
  return (await call(
    token,
    "POST",
    "/v1/orders",
    {
      type: "online",
      total_amount: value,
      external_reference: params.txid,
      processing_mode: "automatic",
      transactions: {
        payments: [
          {
            amount: value,
            payment_method: { id: "pix", type: "bank_transfer" },
            expiration_time: `PT${params.expiresInMinutes}M`,
          },
        ],
      },
      payer: { email: "cliente@example.com" },
    },
    params.txid, // o mesmo pedido nunca é criado duas vezes
  )) as MpOrder;
}

export async function getOrder(token: string, orderId: string) {
  return (await call(token, "GET", `/v1/orders/${encodeURIComponent(orderId)}`)) as MpOrder;
}

export async function cancelOrder(token: string, orderId: string) {
  await call(token, "POST", `/v1/orders/${encodeURIComponent(orderId)}/cancel`);
}

// Confirma que o token funciona. Tenta ler os dados da conta; se o Mercado Pago
// recusar só essa leitura (403), confere o token numa consulta simples que
// qualquer token válido consegue fazer. Assim dá pra separar "token ruim" de
// "conta/permissão com problema".
export async function getAccount(token: string): Promise<{ id?: number; nickname?: string; email?: string; limited?: boolean }> {
  try {
    return (await call(token, "GET", "/users/me")) as { id?: number; nickname?: string; email?: string };
  } catch (e) {
    if (e instanceof MpApiError && e.status === 403) {
      await call(token, "GET", "/v1/payment_methods");
      return { limited: true };
    }
    throw e;
  }
}
