-- Meu Mercado — v166.
-- App separado "Rotina da casa" (pasta Desktop\rotina-casa): o casal preenche horário, tarefa e
-- responsável de cada dia da semana. Não tem nada a ver com as vendas. Entra com um código próprio
-- (diferente do app de despesas) e tudo passa pelas funções abaixo; as tabelas não têm acesso direto.
-- Os nomes das pessoas ficam só no banco, na linha criada à parte (não vão para este arquivo).

create table if not exists public.rotina_config (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  pessoa1 text not null,
  pessoa2 text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.rotina_blocos (
  id uuid primary key,
  casa uuid not null references public.rotina_config(id) on delete cascade,
  dia smallint not null check (dia between 0 and 6),          -- 0 = domingo
  inicio smallint not null check (inicio between 0 and 1439), -- minutos do dia
  fim smallint not null check (fim between 1 and 1440),
  quem smallint not null check (quem between 0 and 2),        -- 0 pessoa1, 1 pessoa2, 2 os dois
  tarefa text not null check (length(tarefa) between 1 and 80),
  updated_at timestamptz not null default now(),
  check (fim > inicio)
);

create index if not exists idx_rotina_blocos_casa on public.rotina_blocos(casa);

alter table public.rotina_config enable row level security;
alter table public.rotina_blocos enable row level security;
revoke all on public.rotina_config, public.rotina_blocos from anon, authenticated;

create or replace function public.rotina_casa(p_codigo text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_casa uuid;
begin
  select id into v_casa from public.rotina_config
    where codigo = upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
  if v_casa is null then
    raise exception 'CODIGO';
  end if;
  return v_casa;
end;
$$;

create or replace function public.rotina_ler(p_codigo text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_casa uuid := public.rotina_casa(p_codigo);
begin
  return (
    select jsonb_build_object(
      'pessoas', jsonb_build_array(c.pessoa1, c.pessoa2),
      'blocos', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', b.id, 'dia', b.dia, 'inicio', b.inicio, 'fim', b.fim, 'quem', b.quem, 'tarefa', b.tarefa
        ) order by b.dia, b.inicio, b.quem, b.id), '[]'::jsonb)
        from public.rotina_blocos b where b.casa = c.id
      )
    )
    from public.rotina_config c where c.id = v_casa
  );
end;
$$;

-- grava e apaga de uma vez só (ou tudo, ou nada)
create or replace function public.rotina_salvar(p_codigo text, p_blocos jsonb default '[]'::jsonb, p_apagar uuid[] default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_casa uuid := public.rotina_casa(p_codigo);
begin
  if jsonb_typeof(coalesce(p_blocos, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_blocos, '[]'::jsonb)) > 300 then
    raise exception 'Muita coisa de uma vez';
  end if;

  -- os dois mexendo ao mesmo tempo: um espera o outro
  perform pg_advisory_xact_lock(hashtextextended(v_casa::text, 0));

  delete from public.rotina_blocos where casa = v_casa and id = any(coalesce(p_apagar, '{}'));

  insert into public.rotina_blocos (id, casa, dia, inicio, fim, quem, tarefa)
  select (x->>'id')::uuid, v_casa, (x->>'dia')::smallint, (x->>'inicio')::smallint, (x->>'fim')::smallint,
         (x->>'quem')::smallint, left(trim(x->>'tarefa'), 80)
  from jsonb_array_elements(coalesce(p_blocos, '[]'::jsonb)) x
  on conflict (id) do update
    set dia = excluded.dia, inicio = excluded.inicio, fim = excluded.fim, quem = excluded.quem,
        tarefa = excluded.tarefa, updated_at = now()
    where rotina_blocos.casa = v_casa;

  if (select count(*) from public.rotina_blocos where casa = v_casa) > 1000 then
    raise exception 'A rotina ficou grande demais. Apague o que não usa.';
  end if;
end;
$$;

revoke all on function public.rotina_casa(text) from public, anon, authenticated;
revoke all on function public.rotina_ler(text) from public;
revoke all on function public.rotina_salvar(text, jsonb, uuid[]) from public;
grant execute on function public.rotina_ler(text) to anon, authenticated;
grant execute on function public.rotina_salvar(text, jsonb, uuid[]) to anon, authenticated;
