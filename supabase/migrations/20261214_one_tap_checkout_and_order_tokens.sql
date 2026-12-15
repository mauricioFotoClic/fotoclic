-- ============================================================================
-- FotoClic: One-Tap Event Checkout (Opção 3)
-- 1) Colunas de acesso seguro sem senha (/pedido/:token) em abacate_pay_billings
-- 2) Upgrade da RPC get_photographer_abandoned_carts com detecção de Lead Quente (PIX Pendente)
-- ============================================================================

ALTER TABLE public.abacate_pay_billings
  ADD COLUMN IF NOT EXISTS access_token text,
  ADD COLUMN IF NOT EXISTS access_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS customer_phone text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_abacate_pay_billings_access_token
  ON public.abacate_pay_billings (access_token)
  WHERE access_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_abacate_pay_billings_pending_pix
  ON public.abacate_pay_billings (user_id, status, payment_method, created_at DESC);

-- Atualiza RPC de carrinhos abandonados preservando 100% dos campos existentes
-- e adicionando flag is_pix_pending para destacar leads quentes que geraram PIX e não pagaram.
CREATE OR REPLACE FUNCTION public.get_photographer_abandoned_carts(p_photographer_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  result json;
begin
  select coalesce(json_agg(row_data ORDER BY (row_data->>'is_pix_pending')::boolean DESC, (row_data->>'updated_at') DESC), '[]'::json)
  into result
  from (
    select json_build_object(
      'user_id', c.user_id,
      'items', c.items,
      'updated_at', c.updated_at,
      'userName', u.name,
      'userEmail', u.email,
      'userPhone', u.phone,
      'is_pix_pending', exists (
        select 1
        from public.abacate_pay_billings b
        where (b.user_id = c.user_id OR lower(b.customer_email) = lower(u.email))
          and upper(coalesce(b.status, '')) = 'PENDING'
          and upper(coalesce(b.payment_method, 'PIX')) = 'PIX'
          and coalesce(b.created_at, now()) >= now() - interval '72 hours'
      )
    ) as row_data
    from public.carts c
    join public.users u on u.id = c.user_id
    where c.items is not null
      and jsonb_typeof(c.items) = 'array'
      and jsonb_array_length(c.items) > 0
      and exists (
        select 1
        from jsonb_array_elements_text(c.items) as item_id
        join public.photos p on p.id::text = item_id
        where p.photographer_id = p_photographer_id
      )
  ) sub;

  return result;
end;
$function$;
