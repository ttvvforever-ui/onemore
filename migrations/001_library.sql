create table subjects (
  id text primary key,
  owner text not null check (char_length(owner) between 1 and 500),
  stage text not null check (stage in ('production', 'preview')),
  name text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index subjects_owner_stage_name_idx on subjects (owner, stage, name);

create table items (
  id text primary key,
  owner text not null check (char_length(owner) between 1 and 500),
  stage text not null check (stage in ('production', 'preview')),
  subject_id text not null references subjects (id),
  title text not null check (char_length(title) between 1 and 120),
  kind text not null check (kind in ('note', 'link')),
  body text not null default '' check (char_length(body) <= 20000),
  tags jsonb not null default '[]'::jsonb check (jsonb_typeof(tags) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index items_owner_stage_updated_idx on items (owner, stage, updated_at desc);
create index items_subject_idx on items (subject_id);
