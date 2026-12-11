-- ==============================================================================
-- FOTOCLIC: Analytics de Eventos & Audiência para o Painel do Fotógrafo
-- ==============================================================================
-- RPCs seguros (filtrados por auth.uid(), com suporte a impersonation para Admin):
--   1. `get_photographer_events_analytics(p_days, p_photographer_id)`
--      Retorna todos os eventos do fotógrafo (próprios + equipe aceita) com:
--      visitas totais, visitantes únicos, origem do tráfego, fotos aprovadas,
--      vendas, valor bruto, taxas (plataforma + gateway), valor líquido e conversão.
--   2. `get_photographer_events_daily_views(p_days, p_photographer_id)`
--      Retorna a evolução diária de visitas apenas nos eventos do fotógrafo.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.get_photographer_events_analytics(
  p_days integer DEFAULT NULL,
  p_photographer_id uuid DEFAULT NULL
)
RETURNS TABLE (
  event_id uuid,
  event_name text,
  event_date timestamptz,
  location text,
  created_at timestamptz,
  is_photos_private boolean,
  is_team_event boolean,
  category_name text,
  total_views bigint,
  unique_visitors bigint,
  last_view_at timestamptz,
  top_source text,
  sources_breakdown jsonb,
  photos_count bigint,
  sales_count bigint,
  gross_revenue numeric,
  total_fees numeric,
  net_revenue numeric,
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
  v_is_admin boolean := false;
  v_target_id uuid;
  v_since timestamptz := CASE WHEN p_days IS NOT NULL AND p_days > 0 THEN now() - make_interval(days => p_days) ELSE NULL END;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_uid AND u.role = 'admin'::user_role
  ) INTO v_is_admin;

  IF p_photographer_id IS NOT NULL AND v_is_admin THEN
    v_target_id := p_photographer_id;
  ELSE
    v_target_id := v_uid;
  END IF;

  RETURN QUERY
  WITH my_events AS (
    SELECT e.id, e.name, e.event_date, e.location, e.created_at,
           COALESCE(e.is_photos_private, false) AS is_photos_private,
           e.category_id,
           false AS is_team_event
    FROM public.events e
    WHERE e.photographer_id = v_target_id
    UNION
    SELECT e.id, e.name, e.event_date, e.location, e.created_at,
           COALESCE(e.is_photos_private, false) AS is_photos_private,
           e.category_id,
           true AS is_team_event
    FROM public.events e
    INNER JOIN public.event_collaborators ec ON ec.event_id = e.id
    WHERE ec.photographer_id = v_target_id
      AND ec.status = 'accepted'
      AND e.photographer_id IS DISTINCT FROM v_target_id
  ),
  view_stats AS (
    SELECT
      ev.event_id,
      COUNT(*)::bigint AS total_views,
      COUNT(DISTINCT ev.visitor_id)::bigint AS unique_visitors,
      MAX(ev.created_at) AS last_view_at
    FROM public.event_views ev
    INNER JOIN my_events me ON me.id = ev.event_id
    WHERE v_since IS NULL OR ev.created_at >= v_since
    GROUP BY ev.event_id
  ),
  source_counts AS (
    SELECT
      ev.event_id,
      ev.source,
      COUNT(*)::bigint AS cnt
    FROM public.event_views ev
    INNER JOIN my_events me ON me.id = ev.event_id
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
    INNER JOIN my_events me ON me.id = p.event_id
    WHERE p.photographer_id = v_target_id
      AND p.moderation_status = 'approved'::moderation_status_type
    GROUP BY p.event_id
  ),
  sale_stats AS (
    SELECT
      p.event_id,
      COUNT(s.id)::bigint AS sales_count,
      COALESCE(SUM(s.price), 0)::numeric AS gross_revenue,
      COALESCE(SUM(
        LEAST(
          s.price,
          COALESCE(s.commission, s.price * COALESCE(s.commission_rate, 0.06)) + ((s.price * 0.0099) + 0.49)
        )
      ), 0)::numeric AS total_fees,
      COALESCE(SUM(
        GREATEST(
          0,
          s.price - COALESCE(s.commission, s.price * COALESCE(s.commission_rate, 0.06)) - ((s.price * 0.0099) + 0.49)
        )
      ), 0)::numeric AS net_revenue
    FROM public.sales s
    INNER JOIN public.photos p ON p.id = s.photo_id
    INNER JOIN my_events me ON me.id = p.event_id
    WHERE s.photographer_id = v_target_id
      AND (v_since IS NULL OR s.sale_date >= v_since)
    GROUP BY p.event_id
  )
  SELECT
    me.id AS event_id,
    me.name AS event_name,
    me.event_date,
    me.location,
    me.created_at,
    me.is_photos_private,
    me.is_team_event,
    COALESCE(c.name, 'Sem categoria') AS category_name,
    COALESCE(vs.total_views, 0)::bigint AS total_views,
    COALESCE(vs.unique_visitors, 0)::bigint AS unique_visitors,
    vs.last_view_at,
    COALESCE(sa.top_source, 'none') AS top_source,
    COALESCE(sa.sources_breakdown, '{}'::jsonb) AS sources_breakdown,
    COALESCE(ps.photos_count, 0)::bigint AS photos_count,
    COALESCE(ss.sales_count, 0)::bigint AS sales_count,
    ROUND(COALESCE(ss.gross_revenue, 0), 2) AS gross_revenue,
    ROUND(COALESCE(ss.total_fees, 0), 2) AS total_fees,
    ROUND(COALESCE(ss.net_revenue, 0), 2) AS net_revenue,
    CASE
      WHEN COALESCE(vs.unique_visitors, 0) > 0
      THEN ROUND((COALESCE(ss.sales_count, 0)::numeric / vs.unique_visitors::numeric) * 100, 2)
      ELSE 0::numeric
    END AS conversion_rate
  FROM my_events me
  LEFT JOIN public.categories c ON c.id = me.category_id
  LEFT JOIN view_stats vs ON vs.event_id = me.id
  LEFT JOIN source_agg sa ON sa.event_id = me.id
  LEFT JOIN photo_stats ps ON ps.event_id = me.id
  LEFT JOIN sale_stats ss ON ss.event_id = me.id
  ORDER BY COALESCE(vs.total_views, 0) DESC, COALESCE(ss.net_revenue, 0) DESC, me.event_date DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_photographer_events_analytics(integer, uuid) TO authenticated;

-- Série diária de visitas apenas para os eventos do fotógrafo
CREATE OR REPLACE FUNCTION public.get_photographer_events_daily_views(
  p_days integer DEFAULT 14,
  p_photographer_id uuid DEFAULT NULL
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
  v_is_admin boolean := false;
  v_target_id uuid;
  v_days integer := GREATEST(1, LEAST(COALESCE(p_days, 14), 90));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_uid AND u.role = 'admin'::user_role
  ) INTO v_is_admin;

  IF p_photographer_id IS NOT NULL AND v_is_admin THEN
    v_target_id := p_photographer_id;
  ELSE
    v_target_id := v_uid;
  END IF;

  RETURN QUERY
  WITH my_event_ids AS (
    SELECT e.id FROM public.events e WHERE e.photographer_id = v_target_id
    UNION
    SELECT ec.event_id AS id
    FROM public.event_collaborators ec
    WHERE ec.photographer_id = v_target_id AND ec.status = 'accepted'
  ),
  days AS (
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
    INNER JOIN my_event_ids mei ON mei.id = ev.event_id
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

GRANT EXECUTE ON FUNCTION public.get_photographer_events_daily_views(integer, uuid) TO authenticated;
