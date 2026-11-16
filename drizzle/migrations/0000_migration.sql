create type public.app_role as enum ('admin','user');
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  unique(user_id, role)
);
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;
create policy "Users can read own roles" on public.user_roles for select to authenticated using (user_id = auth.uid());

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

-- first user to sign up becomes admin
create or replace function public.assign_first_admin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.user_roles where role = 'admin') then
    insert into public.user_roles(user_id, role) values (new.id, 'admin');
  end if;
  return new;
end; $$;
revoke execute on function public.assign_first_admin() from public, anon, authenticated;
create trigger on_auth_user_first_admin after insert on auth.users for each row execute function public.assign_first_admin();

drop policy if exists "Authenticated can manage catalog" on public.catalog_products;
create policy "Admins can manage catalog" on public.catalog_products for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

drop policy if exists "Authenticated can manage product st rates" on public.product_tax_rates;
create policy "Admins can manage tax rates" on public.product_tax_rates for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

drop policy if exists "Authenticated can delete price table imports" on public.price_table_imports;
drop policy if exists "Authenticated can log price table imports" on public.price_table_imports;
create policy "Admins can delete price table imports" on public.price_table_imports for delete to authenticated using (public.has_role(auth.uid(),'admin'));
create policy "Admins can log price table imports" on public.price_table_imports for insert to authenticated with check (public.has_role(auth.uid(),'admin'));

drop policy if exists "Authenticated can manage factory templates" on public.factory_templates;
create policy "Admins can manage factory templates" on public.factory_templates for all to authenticated
  using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

drop policy if exists "Authenticated can update product images" on storage.objects;
drop policy if exists "Authenticated can delete product images" on storage.objects;
create policy "Admins can update product images" on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and public.has_role(auth.uid(),'admin'))
  with check (bucket_id = 'product-images' and public.has_role(auth.uid(),'admin'));
create policy "Admins can delete product images" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and public.has_role(auth.uid(),'admin'));