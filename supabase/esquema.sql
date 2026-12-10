-- Panorama · esquema para Supabase
-- Pégalo entero en Supabase → SQL Editor → Run. Se puede ejecutar varias veces sin romper nada.
--
-- Nadie lee ni escribe las tablas directamente: todo pasa por funciones.
-- Cada persona tiene un «código» aleatorio (lo genera la app) que hace de llave de su perfil.
-- La «clave del boletín» solo la conocen la GitHub Action del correo y la del recolector.

create table if not exists pan_perfiles (
  codigo         text primary key check (length(codigo) between 20 and 64),
  datos          jsonb not null default '{}'::jsonb,
  correo         text,
  correo_manana  boolean not null default false,
  creado         timestamptz not null default now(),
  actualizado    timestamptz not null default now()
);

create table if not exists pan_avisos (
  id          bigserial primary key,
  historia    text not null,
  articulo    text,
  tipo        text not null check (tipo in ('mezcla', 'no_noticia', 'medio', 'otro')),
  comentario  text check (length(comentario) <= 500),
  codigo      text,
  creado      timestamptz not null default now()
);
create index if not exists pan_avisos_creado on pan_avisos (creado desc);

create table if not exists pan_config (
  id     int primary key default 1 check (id = 1),
  clave  text not null
);

alter table pan_perfiles enable row level security;
alter table pan_avisos   enable row level security;
alter table pan_config   enable row level security;

-- Guarda (o crea) el perfil de un código
create or replace function pan_guardar_perfil(p_codigo text, p_datos jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_codigo is null or length(p_codigo) not between 20 and 64 then
    raise exception 'código no válido';
  end if;
  if pg_column_size(p_datos) > 300000 then
    raise exception 'perfil demasiado grande';
  end if;
  insert into pan_perfiles (codigo, datos) values (p_codigo, coalesce(p_datos, '{}'::jsonb))
  on conflict (codigo) do update set datos = excluded.datos, actualizado = now();
end $$;

-- Devuelve el perfil de un código (para usarlo en otro dispositivo)
create or replace function pan_leer_perfil(p_codigo text)
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object('datos', datos, 'correo', correo, 'correo_manana', correo_manana)
  from pan_perfiles where codigo = p_codigo;
$$;

-- Apunta o borra del correo de la mañana
create or replace function pan_suscribir(p_codigo text, p_correo text, p_activo boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_activo and (p_correo is null or p_correo !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$') then
    raise exception 'correo no válido';
  end if;
  insert into pan_perfiles (codigo, correo, correo_manana) values (p_codigo, lower(p_correo), p_activo)
  on conflict (codigo) do update
    set correo = coalesce(lower(excluded.correo), pan_perfiles.correo),
        correo_manana = excluded.correo_manana,
        actualizado = now();
end $$;

-- Baja desde el enlace del correo
create or replace function pan_baja(p_codigo text)
returns void language sql security definer set search_path = public as $$
  update pan_perfiles set correo_manana = false, actualizado = now() where codigo = p_codigo;
$$;

-- Aviso de un fallo (máximo 40 al día por código)
create or replace function pan_avisar(p_historia text, p_articulo text, p_tipo text, p_comentario text, p_codigo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_codigo is not null and (select count(*) from pan_avisos
       where codigo = p_codigo and creado > now() - interval '1 day') >= 40 then
    raise exception 'demasiados avisos';
  end if;
  insert into pan_avisos (historia, articulo, tipo, comentario, codigo)
  values (left(p_historia, 40), left(p_articulo, 40), p_tipo, left(p_comentario, 500), left(p_codigo, 64));
end $$;

-- Solo con la clave del boletín: suscriptores y avisos recientes
create or replace function pan_suscriptores(p_clave text)
returns table (codigo text, correo text, datos jsonb) language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pan_config c where c.clave = p_clave) then
    raise exception 'clave incorrecta';
  end if;
  return query select p.codigo, p.correo, p.datos from pan_perfiles p
    where p.correo_manana and p.correo is not null;
end $$;

create or replace function pan_avisos_recientes(p_clave text, p_horas int default 72)
returns setof pan_avisos language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pan_config c where c.clave = p_clave) then
    raise exception 'clave incorrecta';
  end if;
  return query select * from pan_avisos a where a.creado > now() - make_interval(hours => p_horas)
    order by a.creado desc limit 2000;
end $$;

-- Clave del boletín: la primera vez se genera una al azar. Para verla:
--   select clave from pan_config;
-- y guárdala como secreto PANORAMA_CLAVE en GitHub (Settings → Secrets and variables → Actions).
insert into pan_config (id, clave)
values (1, replace(gen_random_uuid()::text, '-', ''))
on conflict (id) do nothing;

revoke all on pan_perfiles, pan_avisos, pan_config from anon, authenticated;
grant execute on function pan_guardar_perfil(text, jsonb) to anon, authenticated;
grant execute on function pan_leer_perfil(text) to anon, authenticated;
grant execute on function pan_suscribir(text, text, boolean) to anon, authenticated;
grant execute on function pan_baja(text) to anon, authenticated;
grant execute on function pan_avisar(text, text, text, text, text) to anon, authenticated;
grant execute on function pan_suscriptores(text) to anon, authenticated;
grant execute on function pan_avisos_recientes(text, int) to anon, authenticated;

select clave as "clave del boletín (guárdala como PANORAMA_CLAVE en GitHub)" from pan_config;

-- Borra todo lo de un código: el perfil (votos, correo) y su rastro en los avisos
create or replace function pan_borrar_perfil(p_codigo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_codigo is null or length(p_codigo) not between 20 and 64 then
    raise exception 'código no válido';
  end if;
  delete from pan_perfiles where codigo = p_codigo;
  update pan_avisos set codigo = null where codigo = p_codigo;
end $$;
grant execute on function pan_borrar_perfil(text) to anon, authenticated;
