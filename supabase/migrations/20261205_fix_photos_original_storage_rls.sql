-- ==============================================================================
-- FOTOCLIC: Correção emergencial de RLS em storage.objects (photos-original)
-- ==============================================================================
-- Problema:
-- O bucket `photos-original` (privado) possuía políticas de INSERT, UPDATE e
-- DELETE, mas NÃO possuía política de SELECT. Ao fazer upload com `upsert: true`,
-- o PostgreSQL executa `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`, que
-- exige permissão de SELECT na linha, retornando:
-- "new row violates row-level security policy".
--
-- Solução segura:
-- Permite que o fotógrafo autenticado leia (SELECT) e atualize apenas objetos
-- dentro da sua própria pasta (`{auth.uid()}/...`) no bucket `photos-original`,
-- mantendo o bucket privado protegido contra acesso público/não-autorizado.
-- ==============================================================================

DROP POLICY IF EXISTS "Photographers can select own originals" ON storage.objects;

CREATE POLICY "Photographers can select own originals"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'photos-original'::text
  AND (
    (storage.foldername(name))[1] = (auth.uid())::text
    OR EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid() AND users.role = 'admin'::user_role
    )
  )
);

DROP POLICY IF EXISTS "Allow all update originals" ON storage.objects;

CREATE POLICY "Allow all update originals"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'photos-original'::text
  AND (
    (storage.foldername(name))[1] = (auth.uid())::text
    OR EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid() AND users.role = 'admin'::user_role
    )
  )
)
WITH CHECK (
  bucket_id = 'photos-original'::text
  AND (
    (storage.foldername(name))[1] = (auth.uid())::text
    OR EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid() AND users.role = 'admin'::user_role
    )
  )
);
