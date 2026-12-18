"use client";

import { createContext, useContext } from "react";

export type Store = {
  id: string;
  slug: string;
  name: string;
  whatsapp: string | null;
  cnpj: string | null;
  receipt_paper_mm: number;
  active: boolean;
  owner_id: string;
  pix_key_1: string | null;
  pix_key_1_label: string | null;
  pix_key_2: string | null;
  pix_key_2_label: string | null;
  pix_receiver_name: string | null;
  pix_city: string | null;
  finance_split_enabled: boolean;
  finance_split_giro_percent: number;
  finance_split_prolabore_percent: number;
  finance_split_investimento_percent: number;
  finance_split_impostos_percent: number;
  credit_term_days: number;
  brand_color: string;
  accent_color: string;
  logo_url: string | null;
  // Pix automático do Mercado Pago (QR único por venda + confirmação sozinha)
  mp_pix_enabled: boolean;
  mp_token_set: boolean;
  mp_pix_auto_finalize: boolean;
  pdv_pix_animation_enabled: boolean;
  // Cores personalizadas do PDV (Configurações → Cores do PDV)
  pdv_theme: unknown | null;
  pdv_theme_enabled: boolean;
  // Tela de descanso do PDV (aparece depois de um tempo sem mexer no caixa)
  pdv_idle_enabled: boolean;
  pdv_idle_minutes: number;
  pdv_idle_style: "a" | "b" | "c" | "todos";
  // O PIN em si fica num cofre no banco; aqui só se sabe se a loja tem um.
  settings_pin_set: boolean;
};

export const StoreContext = createContext<Store | null>(null);

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) {
    throw new Error("useStore() só pode ser usado dentro do painel (StoreContext ausente).");
  }
  return store;
}
