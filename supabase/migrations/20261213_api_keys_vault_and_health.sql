-- ============================================================================
-- FotoClic: Central de Chaves (Cofre AES-256-GCM), Saúde dos Serviços & Incidentes
-- Agendamento nativo 2x ao dia: 12:00 BRT (15:00 UTC) e 18:00 BRT (21:00 UTC)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Cofre de Credenciais Criptografadas (Primária + Reserva / Failover)
CREATE TABLE IF NOT EXISTS public.service_credentials (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    service_code text NOT NULL,
    service_name text NOT NULL,
    key_name text NOT NULL,
    label text NOT NULL,
    role text NOT NULL DEFAULT 'primary' CHECK (role IN ('primary', 'backup')),
    environment text NOT NULL DEFAULT 'production' CHECK (environment IN ('production', 'sandbox', 'all')),
    encrypted_value text NOT NULL,
    masked_preview text NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    is_critical boolean NOT NULL DEFAULT false,
    expires_at timestamptz NULL,
    notes text NULL,
    version integer NOT NULL DEFAULT 1,
    last_tested_at timestamptz NULL,
    last_test_status text NOT NULL DEFAULT 'untested' CHECK (last_test_status IN ('healthy', 'degraded', 'failed', 'untested')),
    last_test_message text NULL,
    failover_count integer NOT NULL DEFAULT 0,
    created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_credentials_lookup
    ON public.service_credentials (key_name, is_active, role);

CREATE INDEX IF NOT EXISTS idx_service_credentials_service
    ON public.service_credentials (service_code, is_active);

-- Garante apenas 1 chave ativa por (key_name, role, environment)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_service_credential_slot
    ON public.service_credentials (key_name, role, environment)
    WHERE is_active = true;

-- 2. Histórico de Versões Criptografadas (Rollback em 1 Clique)
CREATE TABLE IF NOT EXISTS public.service_credential_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    credential_id uuid NOT NULL REFERENCES public.service_credentials(id) ON DELETE CASCADE,
    version integer NOT NULL,
    encrypted_value text NOT NULL,
    masked_preview text NOT NULL,
    changed_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    changed_by_email text NULL,
    change_reason text NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_credential_versions_cred
    ON public.service_credential_versions (credential_id, version DESC);

-- 3. Trilha de Auditoria Imutável de Acessos e Alterações
CREATE TABLE IF NOT EXISTS public.service_credential_audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    credential_id uuid NULL REFERENCES public.service_credentials(id) ON DELETE SET NULL,
    service_code text NOT NULL,
    key_name text NOT NULL,
    action text NOT NULL CHECK (action IN (
        'created',
        'updated',
        'deleted',
        'revealed',
        'rolled_back',
        'role_swapped',
        'failover_triggered',
        'tested',
        'synced_vercel'
    )),
    actor_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    actor_email text NULL,
    ip_address text NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_credential_audit_logs_created
    ON public.service_credential_audit_logs (created_at DESC);

-- 4. Histórico de Verificações de Saúde (Health Checks)
CREATE TABLE IF NOT EXISTS public.service_health_checks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL,
    trigger_type text NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'scheduled', 'telegram', 'passive_error')),
    service_code text NOT NULL,
    service_name text NOT NULL,
    status text NOT NULL CHECK (status IN ('healthy', 'degraded', 'down', 'unconfigured')),
    latency_ms integer NULL,
    message text NULL,
    ai_diagnosis text NULL,
    ai_remediation text NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    checked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_health_checks_checked
    ON public.service_health_checks (checked_at DESC);

CREATE INDEX IF NOT EXISTS idx_service_health_checks_service_time
    ON public.service_health_checks (service_code, checked_at DESC);

-- 5. Registro de Incidentes (Quedas, Auto-Failover e Recuperação)
CREATE TABLE IF NOT EXISTS public.service_incidents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    service_code text NOT NULL,
    service_name text NOT NULL,
    severity text NOT NULL DEFAULT 'critical' CHECK (severity IN ('warning', 'high', 'critical')),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    title text NOT NULL,
    error_message text NULL,
    ai_diagnosis text NULL,
    ai_remediation text NULL,
    consecutive_failures integer NOT NULL DEFAULT 1,
    notified_telegram boolean NOT NULL DEFAULT false,
    started_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_incidents_status
    ON public.service_incidents (status, started_at DESC);

-- ============================================================================
-- SEGURANÇA ZERO-TRUST (RLS)
-- Nenhuma tabela do cofre pode ser lida ou gravada diretamente pelo client/browser.
-- Apenas service_role (backend autenticado via /api/sentinel) tem acesso.
-- ============================================================================
ALTER TABLE public.service_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_credential_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_credential_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_incidents ENABLE ROW LEVEL SECURITY;

-- Remove eventuais políticas antigas
DROP POLICY IF EXISTS "service_role_only_credentials" ON public.service_credentials;
DROP POLICY IF EXISTS "service_role_only_versions" ON public.service_credential_versions;
DROP POLICY IF EXISTS "service_role_only_audit" ON public.service_credential_audit_logs;
DROP POLICY IF EXISTS "service_role_only_health" ON public.service_health_checks;
DROP POLICY IF EXISTS "service_role_only_incidents" ON public.service_incidents;

-- Restringe explicitamente para service_role
CREATE POLICY "service_role_only_credentials"
    ON public.service_credentials
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "service_role_only_versions"
    ON public.service_credential_versions
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "service_role_only_audit"
    ON public.service_credential_audit_logs
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "service_role_only_health"
    ON public.service_health_checks
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "service_role_only_incidents"
    ON public.service_incidents
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- Revoga qualquer permissão padrão de anon/authenticated nas tabelas sensíveis
REVOKE ALL ON public.service_credentials FROM anon, authenticated;
REVOKE ALL ON public.service_credential_versions FROM anon, authenticated;
REVOKE ALL ON public.service_credential_audit_logs FROM anon, authenticated;
REVOKE ALL ON public.service_health_checks FROM anon, authenticated;
REVOKE ALL ON public.service_incidents FROM anon, authenticated;
