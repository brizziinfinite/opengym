/* Levanta — nutrition layer: tables and views in the instance's own Postgres.
 *
 * The food diary lives here, next to users/wa_messages, never in the upstream openGym state
 * files: those are synced whole by the web client and an upstream change to their shape must
 * not be able to touch a meal. Every per-user table points at users(id) with ON DELETE CASCADE,
 * so "APAGAR" on WhatsApp and "Apagar minha conta" in the app take the diary with them (LGPD).
 *
 * Bodyweight and workouts are NOT copied here: they already live in the user's state file
 * (S.bodyweight, S.workouts) and the tools read them from there. One source per fact.
 *
 * Idempotent: runs at every boot with "if not exists" / "or replace". */

export const SCHEMA = `
-- ============ Base de alimentos (TACO 4ª ed., NEPA/UNICAMP) ============
create table if not exists taco_foods (
  id         int primary key,                 -- id da TACO (1..597)
  nome       text not null,
  nome_norm  text not null,                   -- minúsculo, sem acento: o que a busca compara
  base       text,                            -- "Arroz"
  qualif     text,                            -- "integral"
  categoria  text,
  preparo    text,                            -- cru | cozido | frito | grelhado | assado | refogado | torrado
  kcal_100 numeric, prot_100 numeric, carb_100 numeric,
  gord_100 numeric, fibra_100 numeric, sodio_100 numeric,
  micros     jsonb not null default '{}'::jsonb,   -- demais nutrientes; "tr" lista os campos com traço
  fonte      text not null default 'taco-4ed'
);

-- Medidas caseiras da POF 2008-09 (IBGE). A POF tem códigos próprios, sem equivalência oficial
-- com a TACO: o vínculo fica em taco_pof_map, feito pelo script de carga (por nome) e corrigível
-- à mão (manual = true nunca é sobrescrito).
create table if not exists pof_measures (
  id          bigserial primary key,
  pof_food_id int not null,
  pof_nome    text not null,
  preparo     text,                           -- "NAO SE APLICA", "CROZIDO(A)", "FRITO(A)"…
  medida      text not null,                  -- "CONCHA", "COLHER DE SOPA"
  descricao   text,                           -- "Feijão branco cozido - concha média cheia"
  gramas      numeric not null check (gramas > 0),
  unique (pof_food_id, preparo, medida)
);
create table if not exists taco_pof_map (
  taco_food_id int not null references taco_foods(id) on delete cascade,
  pof_food_id  int not null,
  score        numeric,
  manual       boolean not null default false,
  primary key (taco_food_id, pof_food_id)
);

create table if not exists foods_custom (     -- industrializados, marcas, suplementos, receitas
  id         bigserial primary key,
  user_id    text not null references users(id) on delete cascade,
  nome       text not null,
  nome_norm  text not null,
  marca      text,
  barcode    text,
  porcao_g   numeric,                         -- 1 "porção" / "scoop" / "unidade" em gramas
  kcal_100 numeric, prot_100 numeric, carb_100 numeric, gord_100 numeric,
  fonte      text,                            -- 'rotulo' | 'off' | 'manual'
  created_at timestamptz not null default now()
);
create unique index if not exists foods_custom_barcode on foods_custom (user_id, barcode) where barcode is not null;

-- ============ Diário ============
create table if not exists meals (
  id         bigserial primary key,
  user_id    text not null references users(id) on delete cascade,
  data       date not null,
  slot       text not null check (slot in ('cafe','almoco','lanche','jantar','ceia')),
  origem     text not null,                   -- 'whatsapp_texto' | 'whatsapp_audio' | 'whatsapp_foto' | 'mcp' | 'app'
  created_at timestamptz not null default now()
);
create index if not exists meals_user_data on meals (user_id, data);

create table if not exists meal_items (
  id             bigserial primary key,
  meal_id        bigint not null references meals(id) on delete cascade,
  taco_food_id   int references taco_foods(id),
  food_custom_id bigint references foods_custom(id) on delete set null,
  descricao_raw  text not null,               -- o que a pessoa disse: "duas conchas de feijão"
  medida_usada   text,                        -- "concha"
  qtd_medida     numeric,                     -- 2
  qtd_g          numeric not null check (qtd_g > 0),
  confianca      numeric not null check (confianca between 0 and 1),
  -- kcal/macros congelados no momento do registro: recarregar a TACO ou corrigir um alimento
  -- próprio nunca muda o histórico. É daqui que os totais saem.
  snapshot       jsonb not null
);
create index if not exists meal_items_meal on meal_items (meal_id);

-- ============ Entrada bruta (auditoria + reprocessamento) ============
create table if not exists intake_raw (
  id          bigserial primary key,
  user_id     text not null references users(id) on delete cascade,
  canal       text not null,                  -- 'whatsapp' | 'mcp'
  tipo        text not null,                  -- 'audio' | 'imagem' | 'texto'
  texto       text,                           -- mensagem ou legenda
  transcricao text,                           -- áudio transcrito (mídia em si não é guardada)
  parsed      jsonb,                          -- saída do parser antes de virar refeição
  meal_ids    bigint[],
  status      text not null default 'pendente' check (status in ('pendente','confirmado','descartado','erro','nao_alimentar')),
  erro        text,
  created_at  timestamptz not null default now()
);
create index if not exists intake_raw_user on intake_raw (user_id, created_at desc);

-- ============ Metas ============
create table if not exists targets (
  id         bigserial primary key,
  user_id    text not null references users(id) on delete cascade,
  vigente_de date not null,
  kcal numeric, prot_g numeric, carb_g numeric, gord_g numeric,
  metodo     text not null default 'manual',  -- 'mifflin' | 'tdee_adaptativo' | 'manual'
  unique (user_id, vigente_de)
);

-- ============ Views que as tools leem ============
create or replace view v_dia as
with tot as (
  select m.user_id, m.data,
         count(distinct m.id)                                    as refeicoes,
         round(sum((i.snapshot->>'kcal')::numeric))               as kcal,
         round(sum((i.snapshot->>'prot')::numeric), 1)            as prot_g,
         round(sum((i.snapshot->>'carb')::numeric), 1)            as carb_g,
         round(sum((i.snapshot->>'gord')::numeric), 1)            as gord_g,
         round(sum(coalesce((i.snapshot->>'fibra')::numeric, 0)), 1) as fibra_g
  from meals m join meal_items i on i.meal_id = m.id
  group by m.user_id, m.data
)
select t.*, g.kcal as meta_kcal, g.prot_g as meta_prot_g, g.carb_g as meta_carb_g, g.gord_g as meta_gord_g,
       t.kcal - g.kcal as delta_kcal, t.prot_g - g.prot_g as delta_prot_g
from tot t
left join lateral (
  select * from targets g where g.user_id = t.user_id and g.vigente_de <= t.data order by g.vigente_de desc limit 1
) g on true;

-- Semana ISO (segunda a domingo) do lado da comida. O treino e o peso vêm do arquivo de estado
-- do usuário e são juntados pela tool consultar_semana.
create or replace view v_semana as
select user_id, date_trunc('week', data)::date as semana,
       count(*)                     as dias_registrados,
       round(avg(kcal))             as media_kcal,
       round(avg(prot_g), 1)        as media_prot_g,
       round(avg(meta_kcal))        as meta_kcal,
       round(avg(meta_prot_g), 1)   as meta_prot_g
from v_dia
group by user_id, date_trunc('week', data);
`;
