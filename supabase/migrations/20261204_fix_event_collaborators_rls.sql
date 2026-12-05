-- ==============================================================================
-- FOTOCLIC: Correção de RLS e RPC seguro para aceite/recusa de convites de equipe
-- ==============================================================================
-- Problema resolvido:
-- Quando um produtor convida um fotógrafo antes do cadastro, `photographer_id`
-- inicia como NULL. A política anterior `event_collaborators_update` exigia
-- `auth.uid() = photographer_id`, bloqueando silenciosamente o vínculo do
-- fotógrafo e a atualização de status para 'accepted' ou 'declined'.
-- ==============================================================================

-- 1. Atualiza política de UPDATE para permitir vínculo por e-mail autenticado
DROP POLICY IF EXISTS event_collaborators_update ON public.event_collaborators;

CREATE POLICY event_collaborators_update
ON public.event_collaborators
FOR UPDATE
TO authenticated
USING (
  auth.uid() = producer_id
  OR auth.uid() = photographer_id
  OR lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  OR EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid() AND users.role = 'admin'::user_role
  )
)
WITH CHECK (
  auth.uid() = producer_id
  OR auth.uid() = photographer_id
  OR lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  OR EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid() AND users.role = 'admin'::user_role
  )
);

-- 2. RPC seguro para o fotógrafo aceitar ou recusar convite sem alterar comissão/evento
CREATE OR REPLACE FUNCTION public.respond_collaborator_invite(
  p_collaborator_id uuid,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_invite record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  IF p_status NOT IN ('accepted', 'declined') THEN
    RAISE EXCEPTION 'Status de convite inválido.';
  END IF;

  SELECT lower(email) INTO v_email FROM auth.users WHERE id = v_uid;

  SELECT * INTO v_invite
  FROM public.event_collaborators
  WHERE id = p_collaborator_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Convite não encontrado.';
  END IF;

  IF v_invite.photographer_id IS DISTINCT FROM v_uid
     AND lower(coalesce(v_invite.invited_email, '')) IS DISTINCT FROM coalesce(v_email, '') THEN
    RAISE EXCEPTION 'Sem permissão para responder a este convite.';
  END IF;

  UPDATE public.event_collaborators
  SET
    photographer_id = v_uid,
    status = p_status,
    accepted_at = CASE WHEN p_status = 'accepted' THEN now() ELSE NULL END
  WHERE id = p_collaborator_id;

  RETURN jsonb_build_object(
    'id', p_collaborator_id,
    'photographer_id', v_uid,
    'status', p_status
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.respond_collaborator_invite(uuid, text) TO authenticated;

-- 3. Vincula photographer_id em convites existentes cujo e-mail já possui conta em public.users
UPDATE public.event_collaborators ec
SET photographer_id = u.id
FROM public.users u
WHERE ec.photographer_id IS NULL
  AND lower(ec.invited_email) = lower(u.email);
