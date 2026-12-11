-- ==============================================================================
-- FOTOCLIC: Rastreamento Profissional de Audiência & Conversão por Evento
-- ==============================================================================
-- Cria a tabela `public.event_views` e os RPCs:
--   1. `track_event_view(...)` -> registra visitas reais ignorando Admin/dono
--      e deduplicando F5 na janela de 30 minutos por visitante.
--   2. `get_admin_events_analytics(p_days)` -> retorna métricas completas de
--      todos os eventos (visitas, visitantes únicos, fotógrafo, fotos, vendas,
--      faturamento, conversão e origem do tráfego) sem trafegar capas base64.
--   3. `get_admin_events_daily_views(p_days)` -> série diária de audiência.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.event_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  visitor_id text NOT NULL,
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'direct',
  referrer text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_views_event_created
  ON public.event_views (event_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_event_views_created_at
  ON public.event_views (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_event_views_dedup
  ON public.event_views (event_id, visitor_id, created_at DESC);

ALTER TABLE public.event_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_views_select_admin_or_owner ON public.event_views;
CREATE POLICY event_views_select_admin_or_owner
ON public.event_views
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.role = 'admin'::user_role
  )
  OR EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = event_views.event_id
      AND (e.photographer_id = auth.uid() OR e.producer_id = auth.uid())
  )
);

-- 1. RPC leve e seguro para registrar visita de evento
CREATE OR REPLACE FUNCTION public.track_event_view(
  p_event_id uuid,
  p_visitor_id text,
  p_source text DEFAULT 'direct',
  p_referrer text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event record;
  v_is_admin boolean := false;
  v_clean_visitor text;
  v_clean_source text;
  v_already_tracked boolean := false;
BEGIN
  IF p_event_id IS NULL OR p_visitor_id IS NULL OR length(trim(p_visitor_id)) < 4 THEN
    RETURN false;
  END IF;

  SELECT id, photographer_id, producer_id
  INTO v_event
  FROM public.events
  WHERE id = p_event_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Ignora visitas internas do próprio fotógrafo/produtor dono do evento e de administradores
  IF v_uid IS NOT NULL THEN
    IF v_uid = v_event.photographer_id OR (v_event.producer_id IS NOT NULL AND v_uid = v_event.producer_id) THEN
      RETURN false;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = v_uid AND u.role = 'admin'::user_role
    ) INTO v_is_admin;

    IF v_is_admin THEN
      RETURN false;
    END IF;
  END IF;

  v_clean_visitor := left(trim(p_visitor_id), 120);
  v_clean_source := lower(coalesce(nullif(trim(p_source), ''), 'direct'));
  IF v_clean_source NOT IN ('direct', 'whatsapp', 'instagram', 'facebook', 'google', 'tiktok', 'twitter', 'other') THEN
    v_clean_source := 'other';
  END IF;

  -- Deduplicação anti-F5: evita duplicar a mesma pessoa no mesmo evento em 30 minutos
  SELECT EXISTS (
    SELECT 1
    FROM public.event_views ev
    WHERE ev.event_id = p_event_id
      AND ev.visitor_id = v_clean_visitor
      AND ev.created_at > (now() - interval '30 minutes')
  ) INTO v_already_tracked;

  IF v_already_tracked THEN
    RETURN false;
  END IF;

  INSERT INTO public.event_views (event_id, visitor_id, user_id, source, referrer)
  VALUES (p_event_id, v_clean_visitor, v_uid, v_clean_source, left(p_referrer, 500));

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.track_event_view(uuid, text, text, text) TO anon, authenticated;

-- 2. RPC analítico completo de todos os eventos para o Painel Admin
CREATE OR REPLACE FUNCTION public.get_admin_events_analytics(
  p_days integer DEFAULT NULL
)
RETURNS TABLE (
  event_id uuid,
  event_name text,
  event_date timestamptz,
  location text,
  created_at timestamptz,
  is_photos_private boolean,
  producer_id uuid,
  photographer_id uuid,
  photographer_name text,
  photographer_email text,
  photographer_avatar_url text,
  photographer_slug text,
  category_name text,
  total_views bigint,
  unique_visitors bigint,
  last_view_at timestamptz,
  top_source text,
  sources_breakdown jsonb,
  photos_count bigint,
  sales_count bigint,
  revenue numeric,
  conversion_rate numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '15s'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_since timestamptz := CASE WHEN p_days IS NOT NULL AND p_days > 0 THEN now() - make_interval(days => p_days) ELSE NULL END;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_uid AND u.role = 'admin'::user_role
  ) THEN
    RAISE EXCEPTION 'Acesso restrito a administradores.';
  END IF;

  RETURN QUERY
  WITH view_stats AS (
    SELECT
      ev.event_id,
      COUNT(*)::bigint AS total_views,
      COUNT(DISTINCT ev.visitor_id)::bigint AS unique_visitors,
      MAX(ev.created_at) AS last_view_at
    FROM public.event_views ev
    WHERE v_since IS NULL OR ev.created_at >= v_since
    GROUP BY ev.event_id
  ),
  source_counts AS (
    SELECT
      ev.event_id,
      ev.source,
      COUNT(*)::bigint AS cnt
    FROM public.event_views ev
    WHERE v_since IS NULL OR ev.created_at >= v_since
    GROUP BY ev.event_id, ev.source
  ),
  source_agg AS (
    SELECT
      sc.event_id,
      jsonb_object_agg(sc.source, sc.cnt) AS sources_breakdown,
      (ARRAY_AGG(sc.source ORDER BY sc.cnt DESC, sc.source ASC))[1] AS top_source
    FROM source_counts sc
    GROUP BY sc.event_id
  ),
  photo_stats AS (
    SELECT
      p.event_id,
      COUNT(*)::bigint AS photos_count
    FROM public.photos p
    WHERE p.event_id IS NOT NULL
      AND p.moderation_status = 'approved'::moderation_status_type
    GROUP BY p.event_id
  ),
  sale_stats AS (
    SELECT
      p.event_id,
      COUNT(s.id)::bigint AS sales_count,
      COALESCE(SUM(s.price), 0)::numeric AS revenue
    FROM public.sales s
    INNER JOIN public.photos p ON p.id = s.photo_id
    WHERE p.event_id IS NOT NULL
      AND (v_since IS NULL OR s.sale_date >= v_since)
    GROUP BY p.event_id
  )
  SELECT
    e.id AS event_id,
    e.name AS event_name,
    e.event_date,
    e.location,
    e.created_at,
    COALESCE(e.is_photos_private, false) AS is_photos_private,
    e.producer_id,
    e.photographer_id,
    COALESCE(u.name, 'Fotógrafo não identificado') AS photographer_name,
    COALESCE(u.email, '') AS photographer_email,
    u.avatar_url AS photographer_avatar_url,
    u.slug AS photographer_slug,
    COALESCE(c.name, 'Sem categoria') AS category_name,
    COALESCE(vs.total_views, 0)::bigint AS total_views,
    COALESCE(vs.unique_visitors, 0)::bigint AS unique_visitors,
    vs.last_view_at,
    COALESCE(sa.top_source, 'none') AS top_source,
    COALESCE(sa.sources_breakdown, '{}'::jsonb) AS sources_breakdown,
    COALESCE(ps.photos_count, 0)::bigint AS photos_count,
    COALESCE(ss.sales_count, 0)::bigint AS sales_count,
    COALESCE(ss.revenue, 0)::numeric AS revenue,
    CASE
      WHEN COALESCE(vs.unique_visitors, 0) > 0
      THEN ROUND((COALESCE(ss.sales_count, 0)::numeric / vs.unique_visitors::numeric) * 100, 2)
      ELSE 0::numeric
    END AS conversion_rate
  FROM public.events e
  LEFT JOIN public.users u ON u.id = e.photographer_id
  LEFT JOIN public.categories c ON c.id = e.category_id
  LEFT JOIN view_stats vs ON vs.event_id = e.id
  LEFT JOIN source_agg sa ON sa.event_id = e.id
  LEFT JOIN photo_stats ps ON ps.event_id = e.id
  LEFT JOIN sale_stats ss ON ss.event_id = e.id
  ORDER BY COALESCE(vs.total_views, 0) DESC, COALESCE(ss.revenue, 0) DESC, e.event_date DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_admin_events_analytics(integer) TO authenticated;

-- 3. RPC de série diária de visitas para gráfico de evolução no Admin
CREATE OR REPLACE FUNCTION public.get_admin_events_daily_views(
  p_days integer DEFAULT 14
)
RETURNS TABLE (
  view_date date,
  total_views bigint,
  unique_visitors bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '10s'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_days integer := GREATEST(1, LEAST(COALESCE(p_days, 14), 90));
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_uid AND u.role = 'admin'::user_role
  ) THEN
    RAISE EXCEPTION 'Acesso restrito a administradores.';
  END IF;

  RETURN QUERY
  WITH days AS (
    SELECT generate_series(
      (CURRENT_DATE - (v_days - 1)),
      CURRENT_DATE,
      interval '1 day'
    )::date AS d
  ),
  agg AS (
    SELECT
      (ev.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS d,
      COUNT(*)::bigint AS total_views,
      COUNT(DISTINCT ev.visitor_id)::bigint AS unique_visitors
    FROM public.event_views ev
    WHERE ev.created_at >= (CURRENT_DATE - v_days)
    GROUP BY 1
  )
  SELECT
    days.d AS view_date,
    COALESCE(agg.total_views, 0)::bigint AS total_views,
    COALESCE(agg.unique_visitors, 0)::bigint AS unique_visitors
  FROM days
  LEFT JOIN agg ON agg.d = days.d
  ORDER BY days.d ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_admin_events_daily_views(integer) TO authenticated;
