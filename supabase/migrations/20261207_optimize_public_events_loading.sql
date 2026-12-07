-- ==============================================================================
-- FOTOCLIC: Otimização de Eventos Públicos e Contagem de Fotos (Fix Timeout Home)
-- ==============================================================================
-- Problema diagnosticado:
-- 1. `get_event_photo_counts` fazia Sequential Scan nas 18.315+ fotos (~1,2s-3,3s).
-- 2. `getAllPublicEvents(12)` na Home buscava até 250 eventos (~10,6 MB de capas
--    em base64), estourando o `statement_timeout = 3s` do papel `anon` sob carga
--    simultânea e fazendo a Home exibir "Nenhum evento disponível no momento".
--
-- Solução:
-- 1. Índice parcial em `photos (event_id)` para fotos aprovadas (Index-Only Scan).
-- 2. RPC `get_public_events_with_photos(p_limit)` que filtra eventos com foto
--    aprovada e fotógrafo ativo diretamente no banco, devolvendo apenas `p_limit`
--    registros (na Home: 12 eventos em vez de 113+, reduzindo ~90% do payload).
-- ==============================================================================

-- 1. Índice parcial para contagem/existência ultrarrápida de fotos aprovadas por evento
CREATE INDEX IF NOT EXISTS idx_photos_event_approved
ON public.photos (event_id)
WHERE moderation_status = 'approved'::moderation_status_type AND event_id IS NOT NULL;

-- 2. Atualiza estatísticas da tabela photos para o planejador usar o novo índice
ANALYZE public.photos;

-- 3. RPC otimizado para listagem de eventos públicos com fotos aprovadas
CREATE OR REPLACE FUNCTION public.get_public_events_with_photos(
  p_limit integer DEFAULT 250
)
RETURNS TABLE (
  id uuid,
  name text,
  event_date timestamptz,
  location text,
  cover_photo_url text,
  photographer_id uuid,
  category_id uuid,
  is_featured boolean,
  is_photos_private boolean,
  created_at timestamptz,
  photographer_name text,
  photographer_avatar_url text,
  photographer_is_active boolean,
  photographer_slug text,
  photo_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '10s'
AS $$
  SELECT
    e.id,
    e.name,
    e.event_date,
    e.location,
    e.cover_photo_url,
    e.photographer_id,
    e.category_id,
    e.is_featured,
    e.is_photos_private,
    e.created_at,
    u.name AS photographer_name,
    u.avatar_url AS photographer_avatar_url,
    u.is_active AS photographer_is_active,
    u.slug AS photographer_slug,
    pc.cnt AS photo_count
  FROM public.events e
  INNER JOIN (
    SELECT p.event_id, COUNT(*)::bigint AS cnt
    FROM public.photos p
    WHERE p.event_id IS NOT NULL
      AND p.moderation_status = 'approved'::moderation_status_type
    GROUP BY p.event_id
  ) pc ON pc.event_id = e.id
  LEFT JOIN public.users u ON u.id = e.photographer_id
  WHERE u.id IS NULL OR u.is_active IS DISTINCT FROM false
  ORDER BY e.event_date DESC, e.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 250), 250));
$$;

GRANT EXECUTE ON FUNCTION public.get_public_events_with_photos(integer) TO anon, authenticated;
