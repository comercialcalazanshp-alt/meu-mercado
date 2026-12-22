import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Cliente sempre sem login, para o que a loja online mostra a qualquer visitante. Se o navegador
// tiver o login de um dono de outra loja, o getSupabase() normal iria com essa conta e não veria
// os produtos desta (ver schema-v162).
let client: SupabaseClient | undefined;

export function getPublicSupabase() {
  if (!client) {
    client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "meu-mercado-publico" },
    });
  }
  return client;
}
