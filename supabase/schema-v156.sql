-- v156 — Pix automático no PDV (Inter): cobrança por venda + confirmação sozinha.
--
-- stores.inter_pix_enabled : liga/desliga (desligado por padrão — o fluxo
--                            manual de hoje continua igual enquanto estiver off).
-- stores.inter_pix_key     : chave Pix da conta do Inter usada nas cobranças
--                            (é só a chave pública, igual às outras chaves Pix).
-- pix_charges              : uma linha por cobrança gerada. Quem escreve é só o
--                            servidor (service role); a equipe da loja apenas lê.

alter table public.stores
  add column if not exists inter_pix_enabled boolean not null default false,
  add column if not exists inter_pix_key text;

create table if not exists public.pix_charges (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  txid text not null unique,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pendente' check (status in ('pendente', 'pago', 'cancelado', 'expirado')),
  provider text not null default 'inter',
  pix_copia_cola text,
  end_to_end_id text,
  paid_amount numeric(12,2),
  paid_at timestamptz,
  expires_at timestamptz not null,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists pix_charges_store_created_idx on public.pix_charges (store_id, created_at desc);

alter table public.pix_charges enable row level security;

drop policy if exists "equipe da loja le as cobrancas pix" on public.pix_charges;
create policy "equipe da loja le as cobrancas pix" on public.pix_charges
  for select to authenticated
  using (store_id in (select public.my_pdv_store_ids()));

-- sem policy de insert/update/delete: só o servidor escreve
revoke insert, update, delete on public.pix_charges from anon, authenticated;
revoke all on public.pix_charges from anon;
