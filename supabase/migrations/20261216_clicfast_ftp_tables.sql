-- ============================================================================
-- FotoClic: ⚡ ClicFast — FTP Direto da Câmera Profissional para Eventos
-- Suporta 1 credencial FTP isolada por (event_id, photographer_id),
-- inclusive em eventos colaborativos com vários fotógrafos na mesma pasta.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.event_ftp_credentials (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    photographer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    ftp_username text NOT NULL UNIQUE,
    ftp_password_encrypted text NOT NULL,
    is_enabled boolean NOT NULL DEFAULT true,
    default_photo_price numeric(10, 2) NOT NULL DEFAULT 15.00,
    auto_index_faces boolean NOT NULL DEFAULT true,
    photos_received_count integer NOT NULL DEFAULT 0,
    last_upload_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uniq_event_photographer_ftp UNIQUE (event_id, photographer_id)
);

CREATE INDEX IF NOT EXISTS idx_event_ftp_credentials_username
    ON public.event_ftp_credentials (ftp_username)
    WHERE is_enabled = true;

CREATE INDEX IF NOT EXISTS idx_event_ftp_credentials_photographer
    ON public.event_ftp_credentials (photographer_id, event_id);

CREATE TABLE IF NOT EXISTS public.clicfast_upload_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    credential_id uuid NOT NULL REFERENCES public.event_ftp_credentials(id) ON DELETE CASCADE,
    event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    photographer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    file_name text NOT NULL,
    file_size_bytes bigint NULL,
    status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'published', 'failed', 'rejected')),
    photo_id uuid NULL REFERENCES public.photos(id) ON DELETE SET NULL,
    faces_indexed integer NOT NULL DEFAULT 0,
    processing_ms integer NULL,
    error_message text NULL,
    client_ip text NULL,
    received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_clicfast_upload_logs_cred_time
    ON public.clicfast_upload_logs (credential_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_clicfast_upload_logs_event_time
    ON public.clicfast_upload_logs (event_id, received_at DESC);

-- ============================================================================
-- SEGURANÇA ZERO-TRUST (RLS)
-- Acesso restrito a service_role (backend autenticado + servidor ClicFast)
-- ============================================================================
ALTER TABLE public.event_ftp_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clicfast_upload_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_only_event_ftp_credentials" ON public.event_ftp_credentials;
DROP POLICY IF EXISTS "service_role_only_clicfast_upload_logs" ON public.clicfast_upload_logs;

CREATE POLICY "service_role_only_event_ftp_credentials"
    ON public.event_ftp_credentials
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "service_role_only_clicfast_upload_logs"
    ON public.clicfast_upload_logs
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

REVOKE ALL ON public.event_ftp_credentials FROM anon, authenticated;
REVOKE ALL ON public.clicfast_upload_logs FROM anon, authenticated;
