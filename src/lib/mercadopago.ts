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

export type MpPayment = {
  id: number;
  status: string; // pending | approved | cancelled | rejected | expired | in_process ...
  status_detail?: string;
  transaction_amount?: number;
  external_reference?: string;
  date_of_expiration?: string | null;
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string } };
};

// Formato que o MP pede: 2026-12-17T15:30:00.000-03:00
function toMpDate(date: Date) {
  const local = new Date(date.getTime() - 3 * 3600 * 1000);
  return local.toISOString().replace("Z", "-03:00");
}

export async function createPixPayment(
  token: string,
  params: { txid: string; amount: number; description: string; notificationUrl: string; expiresAt: Date },
) {
  const json = (await call(
    token,
    "POST",
    "/v1/payments",
    {
      transaction_amount: params.amount,
      description: params.description.slice(0, 200),
      payment_method_id: "pix",
      external_reference: params.txid,
      notification_url: params.notificationUrl,
      date_of_expiration: toMpDate(params.expiresAt),
      payer: { email: "cliente@example.com" },
    },
    params.txid, // a mesma cobrança nunca é criada duas vezes
  )) as MpPayment;
  return json;
}

export async function getPayment(token: string, paymentId: string | number) {
  return (await call(token, "GET", `/v1/payments/${encodeURIComponent(String(paymentId))}`)) as MpPayment;
}

export async function cancelPayment(token: string, paymentId: string | number) {
  await call(token, "PUT", `/v1/payments/${encodeURIComponent(String(paymentId))}`, { status: "cancelled" });
}

// confirma que o token funciona e mostra de quem é a conta
export async function getAccount(token: string) {
  const json = (await call(token, "GET", "/users/me")) as { id?: number; nickname?: string; email?: string; site_id?: string };
  return json;
}
