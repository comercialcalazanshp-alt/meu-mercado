import "server-only";
import http from "node:http";
import https from "node:https";

// Cliente da API Pix do Banco Inter (cobrança imediata + webhook).
// Documentação: https://developers.inter.co/references/pix
//
// Variáveis de ambiente (ficam só na Vercel / .env.local — nunca no código):
//   INTER_CLIENT_ID, INTER_CLIENT_SECRET   (tela de Aplicações do Inter Empresas)
//   INTER_CERT_B64, INTER_KEY_B64          (arquivos .crt e .key em base64)
//   INTER_WEBHOOK_SECRET                   (texto aleatório que vai na URL do aviso)
//   INTER_SCOPES (opcional)                (padrão: cob.write cob.read webhook.write webhook.read)
//   INTER_CONTA_CORRENTE (opcional)        (só se a aplicação tiver mais de uma conta)
//   INTER_API_BASE (opcional)              (padrão: produção; sandbox: https://cdpj-sandbox.partners.uatinter.co)

const DEFAULT_BASE = "https://cdpj.partners.bancointer.com.br";

export class InterConfigError extends Error {}
export class InterApiError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

function base() {
  return (process.env.INTER_API_BASE || DEFAULT_BASE).replace(/\/+$/, "");
}

function decodePem(b64: string | undefined, rawFallback: string | undefined) {
  if (b64) return Buffer.from(b64, "base64").toString("utf8");
  if (rawFallback) return rawFallback.replace(/\\n/g, "\n");
  return undefined;
}

export function interMissingConfig(): string[] {
  const missing: string[] = [];
  if (!process.env.INTER_CLIENT_ID) missing.push("INTER_CLIENT_ID");
  if (!process.env.INTER_CLIENT_SECRET) missing.push("INTER_CLIENT_SECRET");
  const isHttps = base().startsWith("https:");
  if (isHttps && !decodePem(process.env.INTER_CERT_B64, process.env.INTER_CERT)) missing.push("INTER_CERT_B64");
  if (isHttps && !decodePem(process.env.INTER_KEY_B64, process.env.INTER_KEY)) missing.push("INTER_KEY_B64");
  return missing;
}

export function interWebhookSecret() {
  return process.env.INTER_WEBHOOK_SECRET || "";
}

function requireConfig() {
  const missing = interMissingConfig();
  if (missing.length > 0) {
    throw new InterConfigError(`Faltam configurações do Inter na Vercel: ${missing.join(", ")}.`);
  }
}

type RawResponse = { status: number; text: string };

function rawRequest(method: string, path: string, headers: Record<string, string>, body?: string): Promise<RawResponse> {
  const url = new URL(base() + path);
  const isHttps = url.protocol === "https:";
  const options: https.RequestOptions = {
    method,
    hostname: url.hostname,
    port: url.port || (isHttps ? 443 : 80),
    path: url.pathname + url.search,
    headers: body !== undefined ? { ...headers, "Content-Length": Buffer.byteLength(body).toString() } : headers,
    timeout: 15000,
  };
  if (isHttps) {
    options.cert = decodePem(process.env.INTER_CERT_B64, process.env.INTER_CERT);
    options.key = decodePem(process.env.INTER_KEY_B64, process.env.INTER_KEY);
  }
  return new Promise((resolve, reject) => {
    const req = (isHttps ? https : http).request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("O Inter demorou demais pra responder.")));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

let cachedToken: { token: string; expiresAt: number; scopes: string } | null = null;

async function getToken(): Promise<string> {
  requireConfig();
  const scopes = process.env.INTER_SCOPES || "cob.write cob.read webhook.write webhook.read";
  // o token vale 1 hora; reaproveita (o limite é de 5 pedidos de token por minuto)
  if (cachedToken && cachedToken.scopes === scopes && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.token;
  }
  const form = new URLSearchParams({
    client_id: process.env.INTER_CLIENT_ID!,
    client_secret: process.env.INTER_CLIENT_SECRET!,
    grant_type: "client_credentials",
    scope: scopes,
  }).toString();
  const res = await rawRequest("POST", "/oauth/v2/token", { "Content-Type": "application/x-www-form-urlencoded" }, form);
  const json = parseJson(res.text) as { access_token?: string; expires_in?: number } | string | null;
  if (res.status !== 200 || !json || typeof json === "string" || !json.access_token) {
    throw new InterApiError(
      "O Inter não liberou o acesso (token). Confira Client ID, Client Secret, certificado e as permissões da aplicação.",
      res.status,
      json,
    );
  }
  cachedToken = { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000, scopes };
  return json.access_token;
}

async function api(method: string, path: string, jsonBody?: unknown): Promise<{ status: number; json: unknown }> {
  const token = await getToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (process.env.INTER_CONTA_CORRENTE) headers["x-conta-corrente"] = process.env.INTER_CONTA_CORRENTE;
  let body: string | undefined;
  if (jsonBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(jsonBody);
  }
  let res = await rawRequest(method, path, headers, body);
  if (res.status === 401) {
    // token pode ter sido invalidado — tenta uma vez com token novo
    cachedToken = null;
    headers.Authorization = `Bearer ${await getToken()}`;
    res = await rawRequest(method, path, headers, body);
  }
  return { status: res.status, json: parseJson(res.text) };
}

export type InterCob = {
  txid: string;
  status: string; // ATIVA | CONCLUIDA | REMOVIDA_PELO_USUARIO_RECEBEDOR | REMOVIDA_PELO_PSP
  location?: string;
  pixCopiaECola?: string;
  valor?: { original?: string };
  pix?: { endToEndId: string; valor: string; horario: string }[];
};

function describeError(json: unknown) {
  if (json && typeof json === "object") {
    const j = json as { detail?: string; title?: string; violacoes?: { razao?: string }[] };
    return j.violacoes?.[0]?.razao || j.detail || j.title || JSON.stringify(json).slice(0, 200);
  }
  return typeof json === "string" ? json.slice(0, 200) : "sem detalhe";
}

// Cria a cobrança imediata (QR único) — txid de 26 a 35 letras/números.
export async function createCob(params: { txid: string; amount: number; key: string; description?: string; expiresInSeconds?: number }) {
  const { status, json } = await api("PUT", `/pix/v2/cob/${params.txid}`, {
    calendario: { expiracao: params.expiresInSeconds ?? 600 },
    valor: { original: params.amount.toFixed(2) },
    chave: params.key,
    ...(params.description ? { solicitacaoPagador: params.description.slice(0, 140) } : {}),
  });
  if (status !== 201 && status !== 200) {
    throw new InterApiError(`O Inter recusou criar a cobrança: ${describeError(json)}`, status, json);
  }
  return json as InterCob;
}

export async function getCob(txid: string) {
  const { status, json } = await api("GET", `/pix/v2/cob/${txid}`);
  if (status !== 200) {
    throw new InterApiError(`Não deu pra consultar a cobrança no Inter: ${describeError(json)}`, status, json);
  }
  return json as InterCob;
}

export async function setWebhook(key: string, url: string) {
  const { status, json } = await api("PUT", `/pix/v2/webhook/${encodeURIComponent(key)}`, { webhookUrl: url });
  if (status !== 204 && status !== 200) {
    throw new InterApiError(`O Inter recusou cadastrar o aviso automático: ${describeError(json)}`, status, json);
  }
}

export async function getWebhook(key: string) {
  const { status, json } = await api("GET", `/pix/v2/webhook/${encodeURIComponent(key)}`);
  if (status === 404) return null;
  if (status !== 200) {
    throw new InterApiError(`Não deu pra consultar o aviso automático: ${describeError(json)}`, status, json);
  }
  return json as { webhookUrl?: string };
}

// Só confirma a conexão (token + certificado) sem criar nada.
export async function testConnection() {
  await getToken();
}
