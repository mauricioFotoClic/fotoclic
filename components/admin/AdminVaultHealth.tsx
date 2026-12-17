import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../../services/supabaseClient';
import { useToast } from '../../contexts/ToastContext';

interface CatalogKeyDef {
    key_name: string;
    label: string;
    required?: boolean;
    secret?: boolean;
    readOnly?: boolean;
    defaultValue?: string;
}

interface CatalogServiceDef {
    service_code: string;
    service_name: string;
    category: string;
    critical: boolean;
    consoleUrl: string;
    description: string;
    bootstrapOnly?: boolean;
    keys: CatalogKeyDef[];
}

interface CredentialVersion {
    id: string;
    credential_id: string;
    version: number;
    masked_preview: string;
    changed_by_email?: string | null;
    change_reason?: string | null;
    created_at: string;
}

interface VaultCredential {
    id: string;
    service_code: string;
    service_name: string;
    key_name: string;
    label: string;
    role: 'primary' | 'backup';
    environment: 'production' | 'sandbox' | 'all';
    masked_preview: string;
    is_active: boolean;
    is_critical: boolean;
    expires_at?: string | null;
    notes?: string | null;
    version: number;
    last_tested_at?: string | null;
    last_test_status: 'healthy' | 'degraded' | 'failed' | 'untested';
    last_test_message?: string | null;
    failover_count: number;
    created_at: string;
    updated_at: string;
    versions?: CredentialVersion[];
}

interface HealthCheckRow {
    id?: string;
    service_code: string;
    service_name: string;
    status: 'healthy' | 'degraded' | 'down' | 'unconfigured';
    latency_ms?: number | null;
    message?: string | null;
    ai_diagnosis?: string | null;
    ai_remediation?: string | null;
    metadata?: Record<string, any>;
    checked_at?: string;
}

interface ServiceIncident {
    id: string;
    service_code: string;
    service_name: string;
    severity: string;
    status: 'open' | 'resolved';
    title: string;
    error_message?: string | null;
    ai_diagnosis?: string | null;
    ai_remediation?: string | null;
    consecutive_failures: number;
    started_at: string;
    resolved_at?: string | null;
}

interface AuditLogRow {
    id: string;
    service_code: string;
    key_name: string;
    action: string;
    actor_email?: string | null;
    ip_address?: string | null;
    details?: Record<string, any>;
    created_at: string;
}

interface VercelAuditProject {
    id: string;
    name: string;
    framework?: string;
    totalEnvCount?: number;
    envTargets?: Record<string, string[]>;
    missingCritical?: string[];
    error?: string;
}

interface VercelDrift {
    key_name: string;
    presentIn: string[];
    missingIn: string[];
    severity: 'critical' | 'warning';
}

type InnerTab = 'health' | 'vault' | 'vercel' | 'incidents';

const formatDateTimeBR = (iso?: string | null) => {
    if (!iso) return '—';
    try {
        return new Date(iso).toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return iso;
    }
};

const getDaysUntil = (iso?: string | null): number | null => {
    if (!iso) return null;
    const diff = new Date(iso).getTime() - Date.now();
    return Math.ceil(diff / (24 * 60 * 60 * 1000));
};

const ACTION_LABELS: Record<string, { label: string; color: string }> = {
    created: { label: 'Criada', color: 'bg-emerald-100 text-emerald-800' },
    updated: { label: 'Editada', color: 'bg-sky-100 text-sky-800' },
    deleted: { label: 'Excluída', color: 'bg-red-100 text-red-800' },
    revealed: { label: 'Revelada', color: 'bg-amber-100 text-amber-800' },
    rolled_back: { label: 'Rollback', color: 'bg-orange-100 text-orange-800' },
    role_swapped: { label: 'Troca Primária/Reserva', color: 'bg-slate-200 text-slate-800' },
    failover_triggered: { label: 'Auto-Failover', color: 'bg-red-600 text-white' },
    tested: { label: 'Testada', color: 'bg-neutral-100 text-neutral-700' },
    synced_vercel: { label: 'Sync Vercel', color: 'bg-emerald-100 text-emerald-900' },
};

const STATUS_BADGE: Record<string, { label: string; dot: string; pill: string }> = {
    healthy: { label: 'Operacional', dot: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    degraded: { label: 'Degradado', dot: 'bg-amber-500', pill: 'bg-amber-50 text-amber-800 border-amber-200' },
    down: { label: 'Fora do Ar', dot: 'bg-red-500', pill: 'bg-red-50 text-red-700 border-red-200' },
    failed: { label: 'Falhou', dot: 'bg-red-500', pill: 'bg-red-50 text-red-700 border-red-200' },
    unconfigured: { label: 'Não Configurado', dot: 'bg-neutral-400', pill: 'bg-neutral-100 text-neutral-600 border-neutral-200' },
    untested: { label: 'Não Testada', dot: 'bg-neutral-400', pill: 'bg-neutral-100 text-neutral-600 border-neutral-200' },
};

const AdminVaultHealth: React.FC = () => {
    const { showToast } = useToast();

    const [activeTab, setActiveTab] = useState<InnerTab>('health');
    const [loading, setLoading] = useState(true);
    const [checkingAll, setCheckingAll] = useState(false);

    const [catalog, setCatalog] = useState<CatalogServiceDef[]>([]);
    const [credentials, setCredentials] = useState<VaultCredential[]>([]);
    const [envPresence, setEnvPresence] = useState<Record<string, { presentInEnv: boolean; maskedEnv: string | null }>>({});
    const [latestHealthByService, setLatestHealthByService] = useState<Record<string, HealthCheckRow>>({});
    const [incidents, setIncidents] = useState<ServiceIncident[]>([]);
    const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
    const [securityMeta, setSecurityMeta] = useState<{ usingDedicatedMasterKey: boolean; cronScheduleLabel: string }>({
        usingDedicatedMasterKey: false,
        cronScheduleLabel: '2x ao dia — 12:00 e 18:00 (Horário de Brasília)',
    });

    // Filtros do Cofre
    const [searchQuery, setSearchQuery] = useState('');
    const [serviceFilter, setServiceFilter] = useState<string>('all');

    // Vercel Audit
    const [vercelLoading, setVercelLoading] = useState(false);
    const [vercelConfigured, setVercelConfigured] = useState<boolean | null>(null);
    const [vercelMessage, setVercelMessage] = useState<string>('');
    const [vercelProjects, setVercelProjects] = useState<VercelAuditProject[]>([]);
    const [vercelDrifts, setVercelDrifts] = useState<VercelDrift[]>([]);

    // Modal Criar / Editar Chave
    const [formOpen, setFormOpen] = useState(false);
    const [editingCred, setEditingCred] = useState<VaultCredential | null>(null);
    const [formServiceCode, setFormServiceCode] = useState('aws_s3');
    const [formCustomServiceName, setFormCustomServiceName] = useState('');
    const [formKeyName, setFormKeyName] = useState('AWS_ACCESS_KEY_ID');
    const [formLabel, setFormLabel] = useState('');
    const [formRole, setFormRole] = useState<'primary' | 'backup'>('primary');
    const [formEnvironment, setFormEnvironment] = useState<'production' | 'sandbox' | 'all'>('production');
    const [formValue, setFormValue] = useState('');
    const [formShowValue, setFormShowValue] = useState(false);
    const [formExpiresAt, setFormExpiresAt] = useState('');
    const [formNotes, setFormNotes] = useState('');
    const [formChangeReason, setFormChangeReason] = useState('');
    const [formAdminPassword, setFormAdminPassword] = useState('');
    const [formSyncVercel, setFormSyncVercel] = useState(false);
    const [formAllowUnhealthy, setFormAllowUnhealthy] = useState(false);
    const [dryRunLoading, setDryRunLoading] = useState(false);
    const [dryRunResult, setDryRunResult] = useState<HealthCheckRow | null>(null);
    const [savingForm, setSavingForm] = useState(false);

    // Modal de Senha Admin (Revelar / Excluir / Trocar Papel / Sync Vercel)
    const [pwdModal, setPwdModal] = useState<{
        mode: 'reveal' | 'delete' | 'swap' | 'vercelSync' | 'rollback';
        cred: VaultCredential;
        version?: CredentialVersion;
    } | null>(null);
    const [pwdInput, setPwdInput] = useState('');
    const [pwdBusy, setPwdBusy] = useState(false);
    const [revealedSecret, setRevealedSecret] = useState<{ keyName: string; value: string; secondsLeft: number } | null>(null);

    // Modal de Histórico / Versões
    const [historyCred, setHistoryCred] = useState<VaultCredential | null>(null);
    const [testingCredId, setTestingCredId] = useState<string | null>(null);

    const callVaultApi = useCallback(async (action: string, body: Record<string, any> = {}) => {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        if (!token) throw new Error('Sessão expirada. Faça login novamente.');

        const res = await fetch(`/api/sentinel?action=${encodeURIComponent(action)}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ action, ...body }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err: any = new Error(data.error || `Erro HTTP ${res.status}`);
            err.data = data;
            err.status = res.status;
            throw err;
        }
        return data;
    }, []);

    const fetchOverview = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        try {
            const data = await callVaultApi('vaultOverview');
            setCatalog(data.catalog || []);
            setCredentials(data.credentials || []);
            setEnvPresence(data.envPresence || {});
            setLatestHealthByService(data.latestHealthByService || {});
            setIncidents(data.incidents || []);
            setAuditLogs(data.auditLogs || []);
            if (data.securityMeta) setSecurityMeta(data.securityMeta);
        } catch (err: any) {
            showToast(err.message || 'Falha ao carregar Central de Chaves & Saúde.', 'error');
        } finally {
            if (!silent) setLoading(false);
        }
    }, [callVaultApi, showToast]);

    useEffect(() => {
        fetchOverview();
    }, [fetchOverview]);

    // Auto-ocultar segredo revelado após 30 segundos
    useEffect(() => {
        if (!revealedSecret) return;
        if (revealedSecret.secondsLeft <= 0) {
            setRevealedSecret(null);
            return;
        }
        const timer = setTimeout(() => {
            setRevealedSecret((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
        }, 1000);
        return () => clearTimeout(timer);
    }, [revealedSecret]);

    const handleRunAllHealthChecks = async (notifyTelegram = false) => {
        setCheckingAll(true);
        try {
            const data = await callVaultApi('healthCheckAll', { notifyTelegram });
            const report = data.report;
            if (report?.results) {
                const map: Record<string, HealthCheckRow> = {};
                for (const r of report.results) {
                    map[r.service_code] = { ...r, checked_at: report.checkedAt };
                }
                setLatestHealthByService(map);
            }
            await fetchOverview(true);
            const { healthy, total, down } = report?.summary || {};
            if (down > 0) {
                showToast(`Verificação concluída: ${down} serviço(s) com falha! Verifique o diagnóstico.`, 'error');
            } else {
                showToast(
                    notifyTelegram
                        ? `Tudo verificado (${healthy}/${total} saudáveis) e relatório processado para o Telegram!`
                        : `Verificação concluída: ${healthy}/${total} serviços operacionais.`,
                    'success'
                );
            }
        } catch (err: any) {
            showToast(err.message || 'Erro ao executar verificação de saúde.', 'error');
        } finally {
            setCheckingAll(false);
        }
    };

    const handleRunVercelAudit = async () => {
        setVercelLoading(true);
        try {
            const data = await callVaultApi('vercelAudit');
            setVercelConfigured(Boolean(data.configured));
            setVercelMessage(data.message || '');
            setVercelProjects(data.projects || []);
            setVercelDrifts(data.drifts || []);
            if (data.configured) {
                showToast(`Auditoria Vercel concluída (${(data.projects || []).length} projeto(s)).`, 'success');
            }
        } catch (err: any) {
            showToast(err.message || 'Erro ao consultar Vercel API.', 'error');
        } finally {
            setVercelLoading(false);
        }
    };

    useEffect(() => {
        if (activeTab === 'vercel' && vercelConfigured === null && !vercelLoading) {
            handleRunVercelAudit();
        }
    }, [activeTab]);

    const openCreateModal = (preset?: { serviceCode?: string; keyName?: string; label?: string; role?: 'primary' | 'backup' }) => {
        setEditingCred(null);
        const svcCode = preset?.serviceCode || 'aws_s3';
        const svcDef = catalog.find((s) => s.service_code === svcCode);
        const defaultKey = preset?.keyName || svcDef?.keys?.find((k) => !k.readOnly)?.key_name || '';
        const keyDef = svcDef?.keys?.find((k) => k.key_name === defaultKey);

        setFormServiceCode(svcCode);
        setFormCustomServiceName('');
        setFormKeyName(defaultKey);
        setFormLabel(preset?.label || keyDef?.label || defaultKey);
        setFormRole(preset?.role || 'primary');
        setFormEnvironment('production');
        setFormValue('');
        setFormShowValue(false);
        setFormExpiresAt('');
        setFormNotes('');
        setFormChangeReason('');
        setFormAdminPassword('');
        setFormSyncVercel(false);
        setFormAllowUnhealthy(false);
        setDryRunResult(null);
        setFormOpen(true);
    };

    const openEditModal = (cred: VaultCredential) => {
        setEditingCred(cred);
        setFormServiceCode(cred.service_code);
        setFormCustomServiceName(cred.service_name);
        setFormKeyName(cred.key_name);
        setFormLabel(cred.label);
        setFormRole(cred.role);
        setFormEnvironment(cred.environment);
        setFormValue('');
        setFormShowValue(false);
        setFormExpiresAt(cred.expires_at ? cred.expires_at.slice(0, 10) : '');
        setFormNotes(cred.notes || '');
        setFormChangeReason('Rotação/atualização de credencial');
        setFormAdminPassword('');
        setFormSyncVercel(false);
        setFormAllowUnhealthy(false);
        setDryRunResult(null);
        setFormOpen(true);
    };

    const handleDryRunTest = async () => {
        if (!formKeyName.trim() || !formValue.trim()) {
            showToast('Informe o nome e o valor da chave para executar o Dry-Run.', 'error');
            return;
        }
        setDryRunLoading(true);
        setDryRunResult(null);
        try {
            const data = await callVaultApi('vaultTestKey', {
                serviceCode: formServiceCode,
                keyName: formKeyName.trim().toUpperCase(),
                value: formValue.trim(),
            });
            setDryRunResult(data.testResult);
            if (data.testResult?.status === 'healthy') {
                showToast('Dry-Run aprovado! Credencial autenticada ao vivo.', 'success');
            } else {
                showToast(`Dry-Run retornou alerta: ${data.testResult?.message}`, 'error');
            }
        } catch (err: any) {
            showToast(err.message || 'Falha ao executar Dry-Run.', 'error');
        } finally {
            setDryRunLoading(false);
        }
    };

    const handleSaveForm = async (e: React.FormEvent) => {
        e.preventDefault();
        setSavingForm(true);
        try {
            if (editingCred) {
                if (!formAdminPassword.trim()) {
                    showToast('Informe sua senha de administrador para confirmar a edição.', 'error');
                    setSavingForm(false);
                    return;
                }
                await callVaultApi('vaultUpdate', {
                    credentialId: editingCred.id,
                    adminPassword: formAdminPassword,
                    label: formLabel,
                    value: formValue.trim() || undefined,
                    expiresAt: formExpiresAt ? new Date(`${formExpiresAt}T23:59:59Z`).toISOString() : null,
                    notes: formNotes || null,
                    changeReason: formChangeReason || 'Atualização via Admin',
                    runDryRun: Boolean(formValue.trim()),
                    allowUnhealthySave: formAllowUnhealthy,
                    syncToVercel: formSyncVercel,
                });
                showToast(`Chave ${editingCred.key_name} atualizada com sucesso e ativa imediatamente!`, 'success');
            } else {
                if (!formKeyName.trim() || !formValue.trim()) {
                    showToast('Preencha o nome e o valor da chave.', 'error');
                    setSavingForm(false);
                    return;
                }
                const svcDef = catalog.find((s) => s.service_code === formServiceCode);
                await callVaultApi('vaultCreate', {
                    serviceCode: formServiceCode,
                    serviceName: formServiceCode === 'custom' ? (formCustomServiceName.trim() || 'Serviço Customizado') : svcDef?.service_name,
                    keyName: formKeyName.trim().toUpperCase(),
                    label: formLabel.trim() || formKeyName.trim().toUpperCase(),
                    role: formRole,
                    environment: formEnvironment,
                    value: formValue.trim(),
                    expiresAt: formExpiresAt ? new Date(`${formExpiresAt}T23:59:59Z`).toISOString() : null,
                    notes: formNotes || null,
                    runDryRun: true,
                    allowUnhealthySave: formAllowUnhealthy,
                    syncToVercel: formSyncVercel,
                });
                showToast(`Chave ${formKeyName.toUpperCase()} criptografada e ativada no Cofre!`, 'success');
            }
            setFormOpen(false);
            await fetchOverview(true);
        } catch (err: any) {
            if (err?.data?.dryRunFailed && err?.data?.testResult) {
                setDryRunResult(err.data.testResult);
            }
            showToast(err.message || 'Erro ao salvar chave.', 'error');
        } finally {
            setSavingForm(false);
        }
    };

    const handleTestExistingCred = async (cred: VaultCredential) => {
        setTestingCredId(cred.id);
        try {
            const data = await callVaultApi('vaultTestKey', { credentialId: cred.id });
            const status = data.testResult?.status;
            showToast(
                `${cred.key_name}: ${data.testResult?.message || status}`,
                status === 'healthy' ? 'success' : 'error'
            );
            await fetchOverview(true);
        } catch (err: any) {
            showToast(err.message || 'Erro ao testar credencial.', 'error');
        } finally {
            setTestingCredId(null);
        }
    };

    const handleConfirmPasswordAction = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!pwdModal || !pwdInput.trim()) return;
        setPwdBusy(true);
        try {
            if (pwdModal.mode === 'reveal') {
                const data = await callVaultApi('vaultReveal', {
                    credentialId: pwdModal.cred.id,
                    adminPassword: pwdInput,
                });
                setRevealedSecret({ keyName: data.keyName, value: data.value, secondsLeft: 30 });
                setPwdModal(null);
                showToast('Segredo revelado temporariamente por 30 segundos (acesso auditado).', 'success');
            } else if (pwdModal.mode === 'delete') {
                const data = await callVaultApi('vaultDelete', {
                    credentialId: pwdModal.cred.id,
                    adminPassword: pwdInput,
                });
                setPwdModal(null);
                showToast(data.message || 'Chave excluída do Cofre.', 'success');
                await fetchOverview(true);
            } else if (pwdModal.mode === 'swap') {
                const data = await callVaultApi('vaultSwapRole', {
                    credentialId: pwdModal.cred.id,
                    adminPassword: pwdInput,
                });
                setPwdModal(null);
                showToast(data.message || 'Papel da chave alternado.', 'success');
                await fetchOverview(true);
            } else if (pwdModal.mode === 'rollback' && pwdModal.version) {
                const data = await callVaultApi('vaultRollback', {
                    credentialId: pwdModal.cred.id,
                    versionId: pwdModal.version.id,
                    adminPassword: pwdInput,
                });
                setPwdModal(null);
                setHistoryCred(null);
                showToast(data.message || 'Rollback concluído com sucesso!', 'success');
                await fetchOverview(true);
            } else if (pwdModal.mode === 'vercelSync') {
                const data = await callVaultApi('vercelSync', {
                    credentialId: pwdModal.cred.id,
                    adminPassword: pwdInput,
                });
                const okCount = (data.results || []).filter((r: any) => r.ok).length;
                setPwdModal(null);
                showToast(`Sincronizado com ${okCount}/${(data.results || []).length} projeto(s) na Vercel!`, okCount > 0 ? 'success' : 'error');
                await fetchOverview(true);
            }
            setPwdInput('');
        } catch (err: any) {
            showToast(err.message || 'Falha na autenticação da ação.', 'error');
        } finally {
            setPwdBusy(false);
        }
    };

    const handleResolveIncident = async (incidentId: string) => {
        try {
            await callVaultApi('healthResolveIncident', { incidentId });
            showToast('Incidente marcado como resolvido.', 'success');
            await fetchOverview(true);
        } catch (err: any) {
            showToast(err.message || 'Erro ao resolver incidente.', 'error');
        }
    };

    const coreServices = useMemo(
        () => catalog.filter((s) => s.service_code !== 'vercel'),
        [catalog]
    );

    const healthSummary = useMemo(() => {
        const list = coreServices.map((s) => latestHealthByService[s.service_code]?.status || 'untested');
        return {
            total: coreServices.length,
            healthy: list.filter((x) => x === 'healthy').length,
            degraded: list.filter((x) => x === 'degraded').length,
            down: list.filter((x) => x === 'down').length,
            untested: list.filter((x) => x === 'untested' || x === 'unconfigured').length,
        };
    }, [coreServices, latestHealthByService]);

    const openIncidentsCount = useMemo(
        () => incidents.filter((i) => i.status === 'open').length,
        [incidents]
    );

    const filteredCredentials = useMemo(() => {
        return credentials.filter((c) => {
            if (serviceFilter !== 'all' && c.service_code !== serviceFilter) return false;
            if (!searchQuery.trim()) return true;
            const q = searchQuery.toLowerCase();
            return (
                c.key_name.toLowerCase().includes(q) ||
                c.label.toLowerCase().includes(q) ||
                c.service_name.toLowerCase().includes(q)
            );
        });
    }, [credentials, serviceFilter, searchQuery]);

    const hasVercelTokenInVault = useMemo(
        () => credentials.some((c) => c.key_name === 'VERCEL_API_TOKEN' && c.is_active) || Boolean(envPresence['VERCEL_API_TOKEN']?.presentInEnv),
        [credentials, envPresence]
    );

    const selectedServiceDef = useMemo(
        () => catalog.find((s) => s.service_code === formServiceCode),
        [catalog, formServiceCode]
    );

    if (loading) {
        return (
            <div className="bg-white rounded-xl shadow-sm border border-neutral-200 p-10 text-center">
                <div className="inline-block w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mb-3" />
                <p className="text-sm text-neutral-600 font-medium">Carregando Central de Chaves & Saúde...</p>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* HERO EXECUTIVO — SLATE + LARANJA FOTOCLIC */}
            <div className="bg-slate-900 text-white rounded-2xl p-6 shadow-lg border border-slate-800">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div>
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-orange-500/20 text-orange-300 border border-orange-500/30">
                                Cofre AES-256-GCM + SRE
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                                🕒 Check automático: {securityMeta.cronScheduleLabel}
                            </span>
                        </div>
                        <h1 className="text-2xl font-bold tracking-tight">Central de Chaves & Saúde dos Serviços</h1>
                        <p className="text-sm text-slate-300 mt-1 max-w-2xl">
                            Crie, edite, teste antes de salvar, ative chaves reserva (auto-failover) e monitore os {coreServices.length} serviços essenciais do FotoClic em tempo real — sem precisar abrir a Vercel nem fazer redeploy.
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                        <button
                            onClick={() => handleRunAllHealthChecks(false)}
                            disabled={checkingAll}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-colors"
                        >
                            <span className={checkingAll ? 'animate-spin inline-block' : ''}>🔄</span>
                            {checkingAll ? `Testando ${coreServices.length} serviços...` : 'Verificar Tudo Agora'}
                        </button>
                        <button
                            onClick={() => openCreateModal()}
                            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold border border-slate-700 transition-colors"
                        >
                            + Nova Chave de API
                        </button>
                    </div>
                </div>

                {/* KPI Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-5 border-t border-slate-800">
                    <div className="bg-slate-800/70 rounded-xl p-3.5 border border-slate-700/60">
                        <p className="text-xs text-slate-400">Serviços Saudáveis</p>
                        <p className="text-2xl font-bold mt-1 text-emerald-400">
                            {healthSummary.healthy}/{healthSummary.total}
                        </p>
                    </div>
                    <div className="bg-slate-800/70 rounded-xl p-3.5 border border-slate-700/60">
                        <p className="text-xs text-slate-400">Serviços com Falha</p>
                        <p className={`text-2xl font-bold mt-1 ${healthSummary.down > 0 ? 'text-red-400' : 'text-slate-200'}`}>
                            {healthSummary.down}
                        </p>
                    </div>
                    <div className="bg-slate-800/70 rounded-xl p-3.5 border border-slate-700/60">
                        <p className="text-xs text-slate-400">Chaves no Cofre Admin</p>
                        <p className="text-2xl font-bold mt-1 text-orange-400">{credentials.length}</p>
                    </div>
                    <div className="bg-slate-800/70 rounded-xl p-3.5 border border-slate-700/60">
                        <p className="text-xs text-slate-400">Incidentes Abertos</p>
                        <p className={`text-2xl font-bold mt-1 ${openIncidentsCount > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                            {openIncidentsCount}
                        </p>
                    </div>
                </div>
            </div>

            {/* BANNER DE SEGREDO REVELADO TEMPORARIAMENTE */}
            {revealedSecret && (
                <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
                    <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold uppercase tracking-wider text-amber-900">
                            🔓 Segredo Revelado Temporariamente ({revealedSecret.secondsLeft}s) — {revealedSecret.keyName}
                        </p>
                        <code className="block mt-1.5 p-2.5 rounded-lg bg-white border border-amber-200 text-xs font-mono text-slate-900 break-all select-all">
                            {revealedSecret.value}
                        </code>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            onClick={() => {
                                navigator.clipboard.writeText(revealedSecret.value);
                                showToast('Valor copiado para a área de transferência!', 'success');
                            }}
                            className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                        >
                            Copiar
                        </button>
                        <button
                            onClick={() => setRevealedSecret(null)}
                            className="px-3 py-2 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100"
                        >
                            Ocultar Agora
                        </button>
                    </div>
                </div>
            )}

            {/* SUB-NAVEGAÇÃO INTERNA */}
            <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-3">
                {[
                    { id: 'health', label: '🏥 Saúde em Tempo Real', badge: healthSummary.down > 0 ? healthSummary.down : null, badgeColor: 'bg-red-500' },
                    { id: 'vault', label: '🔐 Cofre de Chaves (CRUD)', badge: credentials.length > 0 ? credentials.length : null, badgeColor: 'bg-slate-700' },
                    { id: 'vercel', label: '☁️ Sync Vercel & Projetos', badge: vercelDrifts.length > 0 ? vercelDrifts.length : null, badgeColor: 'bg-amber-500' },
                    { id: 'incidents', label: '📋 Incidentes & Auditoria', badge: openIncidentsCount > 0 ? openIncidentsCount : null, badgeColor: 'bg-red-500' },
                ].map((tab) => (
                    <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id as InnerTab)}
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                            activeTab === tab.id
                                ? 'bg-slate-900 text-white shadow-sm'
                                : 'bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-100'
                        }`}
                    >
                        <span>{tab.label}</span>
                        {tab.badge !== null && (
                            <span className={`${tab.badgeColor} text-white text-[11px] font-bold px-1.5 py-0.5 rounded-full`}>
                                {tab.badge}
                            </span>
                        )}
                    </button>
                ))}
            </div>

            {/* ============================================================== */}
            {/* TAB 1: SAÚDE EM TEMPO REAL                                     */}
            {/* ============================================================== */}
            {activeTab === 'health' && (
                <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-neutral-50 border border-neutral-200 rounded-xl p-4">
                        <div className="text-xs text-neutral-600">
                            <span className="font-semibold text-neutral-900">Monitoramento Híbrido Ativo:</span>{' '}
                            Verificação automática às <strong>12:00</strong> e <strong>18:00 (Brasília)</strong> com proteção anti-alarme-falso + alerta imediato no Telegram se alguma chave falhar em produção. Use <code className="px-1.5 py-0.5 bg-white border rounded">/saude</code> no Telegram a qualquer momento.
                        </div>
                        <button
                            onClick={() => handleRunAllHealthChecks(true)}
                            disabled={checkingAll}
                            className="shrink-0 text-xs font-semibold px-3 py-2 rounded-lg bg-white border border-neutral-300 text-neutral-800 hover:bg-neutral-100 disabled:opacity-50"
                        >
                            📲 Testar e Notificar Telegram
                        </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {coreServices.map((svc) => {
                            const health = latestHealthByService[svc.service_code];
                            const statusKey = health?.status || 'untested';
                            const badge = STATUS_BADGE[statusKey] || STATUS_BADGE.untested;
                            const vaultKeysForService = credentials.filter((c) => c.service_code === svc.service_code && c.is_active);
                            const hasBackup = vaultKeysForService.some((c) => c.role === 'backup');

                            return (
                                <div
                                    key={svc.service_code}
                                    className={`bg-white rounded-xl border p-5 shadow-sm transition-all ${
                                        statusKey === 'down'
                                            ? 'border-red-300 ring-1 ring-red-100'
                                            : statusKey === 'degraded'
                                                ? 'border-amber-300'
                                                : 'border-neutral-200'
                                    }`}
                                >
                                    <div className="flex items-start justify-between gap-3">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <h3 className="font-bold text-neutral-900 text-base">{svc.service_name}</h3>
                                                {svc.critical && (
                                                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                                        Crítico
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-xs text-neutral-500 mt-0.5">{svc.description}</p>
                                        </div>

                                        <span className={`shrink-0 inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${badge.pill}`}>
                                            <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
                                            {badge.label}
                                        </span>
                                    </div>

                                    <div className="mt-4 p-3 rounded-lg bg-neutral-50 border border-neutral-100 text-xs text-neutral-700 space-y-1">
                                        <p className="font-medium text-neutral-800">
                                            {health?.message || 'Clique em "Verificar Tudo Agora" para executar o primeiro teste ao vivo.'}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-500 pt-1">
                                            {health?.latency_ms != null && <span>⚡ Latência: <strong>{health.latency_ms}ms</strong></span>}
                                            {health?.checked_at && <span>🕒 {formatDateTimeBR(health.checked_at)}</span>}
                                            {hasBackup && (
                                                <span className="text-emerald-700 font-semibold">🛡️ Auto-Failover Armado</span>
                                            )}
                                        </div>
                                    </div>

                                    {health?.status === 'down' && (health.ai_diagnosis || health.ai_remediation) && (
                                        <div className="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs space-y-1.5">
                                            <p className="font-bold text-red-800">🧠 Diagnóstico Sentinel AI:</p>
                                            {health.ai_diagnosis && <p className="text-red-700">{health.ai_diagnosis}</p>}
                                            {health.ai_remediation && (
                                                <p className="text-red-900 font-medium">💡 Solução: {health.ai_remediation}</p>
                                            )}
                                        </div>
                                    )}

                                    <div className="mt-4 pt-3 border-t border-neutral-100 flex flex-wrap items-center justify-between gap-2">
                                        <a
                                            href={svc.consoleUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-xs font-semibold text-slate-600 hover:text-orange-600 underline"
                                        >
                                            Abrir Console Oficial ↗
                                        </a>
                                        {!svc.bootstrapOnly ? (
                                            <button
                                                onClick={() => {
                                                    setServiceFilter(svc.service_code);
                                                    setActiveTab('vault');
                                                }}
                                                className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800"
                                            >
                                                Gerenciar Chaves ({vaultKeysForService.length})
                                            </button>
                                        ) : (
                                            <span className="text-[11px] text-neutral-400 font-medium">Chaves-raiz (Vercel)</span>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* ============================================================== */}
            {/* TAB 2: COFRE DE CHAVES (CRUD + PRIMÁRIA/RESERVA + ROLLBACK)    */}
            {/* ============================================================== */}
            {activeTab === 'vault' && (
                <div className="space-y-6">
                    {!securityMeta.usingDedicatedMasterKey && (
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <span>
                                <strong>Dica de Blindagem Extra:</strong> o cofre já está operando com criptografia <strong>AES-256-GCM</strong> derivada de forma segura. Se desejar isolamento máximo da chave mestra, opcionalmente defina <code className="px-1 bg-white rounded border">VAULT_MASTER_KEY</code> na Vercel antes de migrar todas as chaves.
                            </span>
                        </div>
                    )}

                    {/* Barra de busca & filtros */}
                    <div className="bg-white rounded-xl border border-neutral-200 p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                        <div className="flex flex-col sm:flex-row gap-3 flex-1">
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Buscar por chave (ex: AWS_ACCESS_KEY_ID, LOCAWEB...)"
                                className="flex-1 px-3.5 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                            />
                            <select
                                value={serviceFilter}
                                onChange={(e) => setServiceFilter(e.target.value)}
                                className="px-3.5 py-2 text-sm border border-neutral-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                            >
                                <option value="all">Todos os Serviços</option>
                                {catalog.filter((s) => !s.bootstrapOnly).map((s) => (
                                    <option key={s.service_code} value={s.service_code}>{s.service_name}</option>
                                ))}
                                <option value="custom">Serviços Customizados</option>
                            </select>
                        </div>
                        <button
                            onClick={() => openCreateModal(serviceFilter !== 'all' ? { serviceCode: serviceFilter } : undefined)}
                            className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold shrink-0"
                        >
                            + Criar Nova Chave
                        </button>
                    </div>

                    {/* Lista de chaves salvas no Cofre Admin */}
                    <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
                        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between">
                            <div>
                                <h2 className="font-bold text-neutral-900">Chaves Gerenciadas no Cofre Admin</h2>
                                <p className="text-xs text-neutral-500">
                                    Qualquer alteração aqui entra em produção em até 45 segundos (sem redeploy) e sobrepõe a variável da Vercel.
                                </p>
                            </div>
                            <span className="text-xs font-semibold text-neutral-500">{filteredCredentials.length} registro(s)</span>
                        </div>

                        {filteredCredentials.length === 0 ? (
                            <div className="p-8 text-center text-sm text-neutral-500">
                                <p className="font-medium text-neutral-700 mb-1">Nenhuma chave cadastrada no Cofre Admin ainda para este filtro.</p>
                                <p className="text-xs">
                                    Enquanto uma chave não está no Cofre, o sistema usa automaticamente a variável de ambiente da Vercel (veja o mapa abaixo). Clique em <strong>"+ Criar Nova Chave"</strong> ou <strong>"Trazer para o Cofre"</strong> abaixo para gerenciá-la por aqui.
                                </p>
                            </div>
                        ) : (
                            <div className="divide-y divide-neutral-100">
                                {filteredCredentials.map((cred) => {
                                    const daysLeft = getDaysUntil(cred.expires_at);
                                    const testBadge = STATUS_BADGE[cred.last_test_status] || STATUS_BADGE.untested;

                                    return (
                                        <div key={cred.id} className="p-4 sm:p-5 hover:bg-neutral-50/70 transition-colors">
                                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                                <div className="space-y-1.5 min-w-0">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <code className="text-sm font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                                                            {cred.key_name}
                                                        </code>
                                                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                                            cred.role === 'primary'
                                                                ? 'bg-emerald-100 text-emerald-800'
                                                                : 'bg-sky-100 text-sky-800'
                                                        }`}>
                                                            {cred.role === 'primary' ? '⭐ Primária' : '🛡️ Reserva (Failover)'}
                                                        </span>
                                                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 uppercase">
                                                            {cred.environment}
                                                        </span>
                                                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                                            v{cred.version}
                                                        </span>
                                                        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${testBadge.pill}`}>
                                                            <span className={`w-1.5 h-1.5 rounded-full ${testBadge.dot}`} />
                                                            {testBadge.label}
                                                        </span>
                                                        {daysLeft !== null && (
                                                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                                                daysLeft <= 0
                                                                    ? 'bg-red-100 text-red-700'
                                                                    : daysLeft <= 15
                                                                        ? 'bg-amber-100 text-amber-800'
                                                                        : 'bg-neutral-100 text-neutral-600'
                                                            }`}>
                                                                {daysLeft <= 0 ? '⚠️ Vencida' : `⏳ Vence em ${daysLeft}d`}
                                                            </span>
                                                        )}
                                                    </div>

                                                    <p className="text-xs text-neutral-600">
                                                        <strong>{cred.label}</strong> • {cred.service_name} • Valor:{' '}
                                                        <code className="font-mono text-neutral-800">{cred.masked_preview}</code>
                                                    </p>
                                                    {cred.last_test_message && (
                                                        <p className="text-[11px] text-neutral-500">
                                                            Último teste ({formatDateTimeBR(cred.last_tested_at)}): {cred.last_test_message}
                                                        </p>
                                                    )}
                                                    {cred.notes && (
                                                        <p className="text-[11px] text-neutral-500 italic">Nota: {cred.notes}</p>
                                                    )}
                                                </div>

                                                {/* Botões de Ação */}
                                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                                    <button
                                                        onClick={() => handleTestExistingCred(cred)}
                                                        disabled={testingCredId === cred.id}
                                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 disabled:opacity-50"
                                                    >
                                                        {testingCredId === cred.id ? 'Testando...' : '⚡ Testar'}
                                                    </button>
                                                    <button
                                                        onClick={() => { setPwdInput(''); setPwdModal({ mode: 'reveal', cred }); }}
                                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300"
                                                    >
                                                        👁️ Revelar
                                                    </button>
                                                    <button
                                                        onClick={() => openEditModal(cred)}
                                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-300"
                                                    >
                                                        ✏️ Editar
                                                    </button>
                                                    <button
                                                        onClick={() => setHistoryCred(cred)}
                                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300"
                                                    >
                                                        ⏪ Versões ({cred.versions?.length || 1})
                                                    </button>
                                                    <button
                                                        onClick={() => { setPwdInput(''); setPwdModal({ mode: 'swap', cred }); }}
                                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-white hover:bg-sky-50 text-sky-800 border border-sky-200"
                                                        title="Alternar entre Primária e Reserva"
                                                    >
                                                        ⇄ {cred.role === 'primary' ? 'Virar Reserva' : 'Promover Primária'}
                                                    </button>
                                                    {hasVercelTokenInVault && (
                                                        <button
                                                            onClick={() => { setPwdInput(''); setPwdModal({ mode: 'vercelSync', cred }); }}
                                                            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300"
                                                            title="Espelhar esta chave nos projetos da Vercel"
                                                        >
                                                            ☁️ Sync Vercel
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => { setPwdInput(''); setPwdModal({ mode: 'delete', cred }); }}
                                                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200"
                                                    >
                                                        🗑️ Excluir
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* Mapa completo de Origem Ativa (Cofre Admin vs Env Vercel vs Ausente) */}
                    <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
                        <div className="px-5 py-4 border-b border-neutral-200">
                            <h2 className="font-bold text-neutral-900">Mapa de Chaves dos Serviços do FotoClic (Cofre vs Vercel)</h2>
                            <p className="text-xs text-neutral-500">
                                Veja exatamente de onde cada chave está sendo lida agora e traga qualquer variável da Vercel para o Cofre ou cadastre uma Chave Reserva.
                            </p>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                    <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-500 uppercase text-[11px]">
                                        <th className="py-3 px-4">Serviço</th>
                                        <th className="py-3 px-4">Variável</th>
                                        <th className="py-3 px-4">Origem Ativa</th>
                                        <th className="py-3 px-4">Preview Seguro</th>
                                        <th className="py-3 px-4">Failover</th>
                                        <th className="py-3 px-4 text-right">Ação Rápida</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-neutral-100">
                                    {catalog.flatMap((svc) =>
                                        svc.keys.map((k) => {
                                            const primaryVault = credentials.find((c) => c.key_name === k.key_name && c.role === 'primary' && c.is_active);
                                            const backupVault = credentials.find((c) => c.key_name === k.key_name && c.role === 'backup' && c.is_active);
                                            const envInfo = envPresence[k.key_name];
                                            const source = primaryVault ? 'vault' : envInfo?.presentInEnv ? 'env' : 'missing';

                                            return (
                                                <tr key={`${svc.service_code}-${k.key_name}`} className="hover:bg-neutral-50">
                                                    <td className="py-3 px-4 font-medium text-neutral-800">{svc.service_name}</td>
                                                    <td className="py-3 px-4">
                                                        <code className="font-mono font-semibold text-slate-800">{k.key_name}</code>
                                                    </td>
                                                    <td className="py-3 px-4">
                                                        {source === 'vault' && (
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                                                                🔐 Cofre Admin
                                                            </span>
                                                        )}
                                                        {source === 'env' && (
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                                                                ☁️ Env Vercel
                                                            </span>
                                                        )}
                                                        {source === 'missing' && (
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                                                                ⚠️ Não configurada
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-4 font-mono text-neutral-600">
                                                        {primaryVault?.masked_preview || envInfo?.maskedEnv || '—'}
                                                    </td>
                                                    <td className="py-3 px-4">
                                                        {backupVault ? (
                                                            <span className="text-emerald-700 font-semibold">🛡️ Reserva pronta</span>
                                                        ) : (
                                                            <span className="text-neutral-400">Sem reserva</span>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-4 text-right">
                                                        {k.readOnly ? (
                                                            <span className="text-[11px] text-neutral-400">Bootstrap (Vercel)</span>
                                                        ) : !primaryVault ? (
                                                            <button
                                                                onClick={() => openCreateModal({ serviceCode: svc.service_code, keyName: k.key_name, label: k.label, role: 'primary' })}
                                                                className="px-2.5 py-1 rounded bg-orange-50 hover:bg-orange-100 text-orange-700 font-semibold border border-orange-200"
                                                            >
                                                                {source === 'env' ? 'Trazer p/ Cofre' : '+ Cadastrar'}
                                                            </button>
                                                        ) : !backupVault ? (
                                                            <button
                                                                onClick={() => openCreateModal({ serviceCode: svc.service_code, keyName: k.key_name, label: `${k.label} (Reserva)`, role: 'backup' })}
                                                                className="px-2.5 py-1 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold border border-sky-200"
                                                            >
                                                                + Add Reserva
                                                            </button>
                                                        ) : (
                                                            <button
                                                                onClick={() => openEditModal(primaryVault)}
                                                                className="px-2.5 py-1 rounded bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-semibold"
                                                            >
                                                                Editar Primária
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {/* ============================================================== */}
            {/* TAB 3: SYNC VERCEL & AUDITORIA DE PROJETOS                     */}
            {/* ============================================================== */}
            {activeTab === 'vercel' && (
                <div className="space-y-4">
                    <div className="bg-white rounded-xl border border-neutral-200 p-5 shadow-sm">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                                <h2 className="font-bold text-neutral-900">Auditoria & Dual-Sync com Projetos na Vercel</h2>
                                <p className="text-xs text-neutral-500 mt-0.5">
                                    Detecta automaticamente se alguma chave crítica existe em um projeto da Vercel e está faltando no outro domínio/projeto, além de permitir sincronizar chaves do Cofre com 1 clique.
                                </p>
                            </div>
                            <button
                                onClick={handleRunVercelAudit}
                                disabled={vercelLoading}
                                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                            >
                                {vercelLoading ? 'Consultando Vercel...' : '🔄 Auditar Projetos Agora'}
                            </button>
                        </div>

                        {vercelConfigured === false && (
                            <div className="mt-4 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                                <p className="text-sm font-semibold text-slate-900">Conecte sua conta Vercel em 2 passos (Opcional):</p>
                                <ol className="list-decimal list-inside text-xs text-slate-700 space-y-1">
                                    <li>
                                        Acesse{' '}
                                        <a href="https://vercel.com/account/tokens" target="_blank" rel="noopener noreferrer" className="text-orange-600 underline font-semibold">
                                            vercel.com/account/tokens ↗
                                        </a>{' '}
                                        e crie um token de acesso.
                                    </li>
                                    <li>Cadastre o token como <code className="bg-white px-1.5 py-0.5 rounded border">VERCEL_API_TOKEN</code> direto no Cofre abaixo (opcionalmente informe também <code className="bg-white px-1.5 py-0.5 rounded border">VERCEL_PROJECT_IDS</code>).</li>
                                </ol>
                                <button
                                    onClick={() => openCreateModal({ serviceCode: 'vercel', keyName: 'VERCEL_API_TOKEN', label: 'Vercel API Token', role: 'primary' })}
                                    className="px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold"
                                >
                                    + Cadastrar VERCEL_API_TOKEN no Cofre
                                </button>
                            </div>
                        )}

                        {vercelConfigured && (
                            <div className="mt-5 space-y-5">
                                {vercelDrifts.length > 0 ? (
                                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                                        <h3 className="text-sm font-bold text-amber-900">
                                            ⚠️ {vercelDrifts.length} divergência(s) detectada(s) entre seus projetos na Vercel!
                                        </h3>
                                        <div className="space-y-1.5">
                                            {vercelDrifts.map((d) => (
                                                <div key={d.key_name} className="text-xs text-amber-900 bg-white/80 rounded-lg p-2.5 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
                                                    <div>
                                                        <code className="font-bold">{d.key_name}</code> — Presente em: <strong>{d.presentIn.join(', ')}</strong> • Faltando em: <strong className="text-red-700">{d.missingIn.join(', ')}</strong>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold">
                                        ✅ Nenhuma divergência detectada entre os projetos da Vercel auditados.
                                    </div>
                                )}

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {vercelProjects.map((proj) => (
                                        <div key={proj.id} className="border border-neutral-200 rounded-xl p-4 bg-neutral-50/50">
                                            <div className="flex items-center justify-between">
                                                <h4 className="font-bold text-neutral-900 text-sm">{proj.name}</h4>
                                                <span className="text-[11px] font-mono text-neutral-500">{proj.totalEnvCount ?? 0} env vars</span>
                                            </div>
                                            <p className="text-[11px] text-neutral-500 font-mono mt-0.5">ID: {proj.id}</p>
                                            {proj.error ? (
                                                <p className="text-xs text-red-600 mt-2">Erro: {proj.error}</p>
                                            ) : proj.missingCritical && proj.missingCritical.length > 0 ? (
                                                <div className="mt-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                                                    <strong>Chaves críticas ausentes na Vercel:</strong> {proj.missingCritical.join(', ')}
                                                </div>
                                            ) : (
                                                <p className="mt-3 text-xs text-emerald-700 font-medium">
                                                    🟢 Todas as chaves críticas monitoradas estão presentes neste projeto.
                                                </p>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ============================================================== */}
            {/* TAB 4: INCIDENTES & TRILHA DE AUDITORIA                        */}
            {/* ============================================================== */}
            {activeTab === 'incidents' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Incidentes */}
                    <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
                        <div className="px-5 py-4 border-b border-neutral-200">
                            <h2 className="font-bold text-neutral-900">Histórico de Incidentes</h2>
                            <p className="text-xs text-neutral-500">Quedas, alertas em tempo real e recuperações automáticas.</p>
                        </div>
                        {incidents.length === 0 ? (
                            <div className="p-8 text-center text-sm text-neutral-500">
                                🎉 Nenhum incidente registrado! Todos os serviços estiveram estáveis.
                            </div>
                        ) : (
                            <div className="divide-y divide-neutral-100 max-h-[540px] overflow-y-auto">
                                {incidents.map((inc) => (
                                    <div key={inc.id} className="p-4 space-y-2">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <span className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-full mr-2 ${
                                                    inc.status === 'open' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                                                }`}>
                                                    {inc.status === 'open' ? '🔴 Aberto' : '🟢 Resolvido'}
                                                </span>
                                                <span className="text-sm font-bold text-neutral-900">{inc.title}</span>
                                            </div>
                                            {inc.status === 'open' && (
                                                <button
                                                    onClick={() => handleResolveIncident(inc.id)}
                                                    className="shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200"
                                                >
                                                    Marcar Resolvido
                                                </button>
                                            )}
                                        </div>
                                        {inc.error_message && (
                                            <p className="text-xs text-red-700 bg-red-50 rounded p-2 font-mono break-words">{inc.error_message}</p>
                                        )}
                                        {inc.ai_remediation && (
                                            <p className="text-xs text-neutral-700">💡 {inc.ai_remediation}</p>
                                        )}
                                        <div className="flex flex-wrap gap-3 text-[11px] text-neutral-500">
                                            <span>Início: {formatDateTimeBR(inc.started_at)}</span>
                                            {inc.resolved_at && <span>Resolvido: {formatDateTimeBR(inc.resolved_at)}</span>}
                                            <span>Falhas seguidas: {inc.consecutive_failures}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Trilha de Auditoria */}
                    <div className="bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
                        <div className="px-5 py-4 border-b border-neutral-200">
                            <h2 className="font-bold text-neutral-900">Trilha de Auditoria do Cofre</h2>
                            <p className="text-xs text-neutral-500">Log imutável de toda criação, visualização, edição, rollback e exclusão.</p>
                        </div>
                        {auditLogs.length === 0 ? (
                            <div className="p-8 text-center text-sm text-neutral-500">
                                Nenhum evento de auditoria registrado ainda.
                            </div>
                        ) : (
                            <div className="divide-y divide-neutral-100 max-h-[540px] overflow-y-auto">
                                {auditLogs.map((log) => {
                                    const meta = ACTION_LABELS[log.action] || { label: log.action, color: 'bg-neutral-100 text-neutral-700' };
                                    return (
                                        <div key={log.id} className="p-3.5 flex items-start justify-between gap-3 text-xs">
                                            <div className="space-y-1 min-w-0">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${meta.color}`}>
                                                        {meta.label}
                                                    </span>
                                                    <code className="font-mono font-bold text-slate-800">{log.key_name}</code>
                                                </div>
                                                <p className="text-[11px] text-neutral-500">
                                                    Por: <strong>{log.actor_email || 'Sistema'}</strong> • IP: {log.ip_address || '—'}
                                                </p>
                                            </div>
                                            <span className="shrink-0 text-[11px] text-neutral-400">
                                                {formatDateTimeBR(log.created_at)}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ============================================================== */}
            {/* MODAL: CRIAR / EDITAR CHAVE COM DRY-RUN                        */}
            {/* ============================================================== */}
            {formOpen && (
                <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl max-w-xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-neutral-200">
                        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-lg text-neutral-900">
                                    {editingCred ? `Editar Chave — ${editingCred.key_name}` : 'Nova Chave de API no Cofre'}
                                </h3>
                                <p className="text-xs text-neutral-500">
                                    Criptografada em AES-256-GCM e validada ao vivo antes de ir para produção.
                                </p>
                            </div>
                            <button onClick={() => setFormOpen(false)} className="text-neutral-400 hover:text-neutral-700 text-xl font-bold px-2">×</button>
                        </div>

                        <form onSubmit={handleSaveForm} className="p-6 space-y-4">
                            {!editingCred && (
                                <>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-xs font-semibold text-neutral-700 mb-1">Serviço</label>
                                            <select
                                                value={formServiceCode}
                                                onChange={(e) => {
                                                    const code = e.target.value;
                                                    setFormServiceCode(code);
                                                    const svc = catalog.find((s) => s.service_code === code);
                                                    const firstKey = svc?.keys?.find((k) => !k.readOnly);
                                                    if (firstKey) {
                                                        setFormKeyName(firstKey.key_name);
                                                        setFormLabel(firstKey.label);
                                                    } else {
                                                        setFormKeyName('');
                                                        setFormLabel('');
                                                    }
                                                    setDryRunResult(null);
                                                }}
                                                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                                            >
                                                {catalog.filter((s) => !s.bootstrapOnly).map((s) => (
                                                    <option key={s.service_code} value={s.service_code}>{s.service_name}</option>
                                                ))}
                                                <option value="custom">✨ Outro / Serviço Customizado</option>
                                            </select>
                                        </div>

                                        <div>
                                            <label className="block text-xs font-semibold text-neutral-700 mb-1">Papel da Chave</label>
                                            <select
                                                value={formRole}
                                                onChange={(e) => setFormRole(e.target.value as 'primary' | 'backup')}
                                                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                                            >
                                                <option value="primary">⭐ Primária (Em Produção)</option>
                                                <option value="backup">🛡️ Reserva (Auto-Failover)</option>
                                            </select>
                                        </div>
                                    </div>

                                    {formServiceCode === 'custom' && (
                                        <div>
                                            <label className="block text-xs font-semibold text-neutral-700 mb-1">Nome do Serviço Customizado</label>
                                            <input
                                                type="text"
                                                value={formCustomServiceName}
                                                onChange={(e) => setFormCustomServiceName(e.target.value)}
                                                placeholder="Ex.: WhatsApp Evolution API, Stripe, RD Station..."
                                                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                                                required
                                            />
                                        </div>
                                    )}

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-xs font-semibold text-neutral-700 mb-1">Nome da Variável (KEY_NAME)</label>
                                            {formServiceCode !== 'custom' && selectedServiceDef ? (
                                                <select
                                                    value={formKeyName}
                                                    onChange={(e) => {
                                                        setFormKeyName(e.target.value);
                                                        const kd = selectedServiceDef.keys.find((k) => k.key_name === e.target.value);
                                                        if (kd) setFormLabel(kd.label);
                                                        setDryRunResult(null);
                                                    }}
                                                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white font-mono"
                                                >
                                                    {selectedServiceDef.keys.filter((k) => !k.readOnly).map((k) => (
                                                        <option key={k.key_name} value={k.key_name}>{k.key_name}</option>
                                                    ))}
                                                </select>
                                            ) : (
                                                <input
                                                    type="text"
                                                    value={formKeyName}
                                                    onChange={(e) => setFormKeyName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))}
                                                    placeholder="EX: WHATSAPP_API_KEY"
                                                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg font-mono"
                                                    required
                                                />
                                            )}
                                        </div>

                                        <div>
                                            <label className="block text-xs font-semibold text-neutral-700 mb-1">Ambiente</label>
                                            <select
                                                value={formEnvironment}
                                                onChange={(e) => setFormEnvironment(e.target.value as 'production' | 'sandbox' | 'all')}
                                                className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white"
                                            >
                                                <option value="production">Production</option>
                                                <option value="sandbox">Sandbox</option>
                                                <option value="all">Todos</option>
                                            </select>
                                        </div>
                                    </div>
                                </>
                            )}

                            <div>
                                <label className="block text-xs font-semibold text-neutral-700 mb-1">Rótulo amigável</label>
                                <input
                                    type="text"
                                    value={formLabel}
                                    onChange={(e) => setFormLabel(e.target.value)}
                                    placeholder="Ex.: AWS IAM Principal - Conta FotoClic"
                                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                                    required
                                />
                            </div>

                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="text-xs font-semibold text-neutral-700">
                                        {editingCred ? 'Novo Valor da Chave (deixe vazio para editar só metadados)' : 'Valor da Chave / Token'}
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setFormShowValue((s) => !s)}
                                        className="text-[11px] font-semibold text-slate-600 hover:text-orange-600"
                                    >
                                        {formShowValue ? '🙈 Ocultar' : '👁️ Mostrar'}
                                    </button>
                                </div>
                                <input
                                    type={formShowValue ? 'text' : 'password'}
                                    value={formValue}
                                    onChange={(e) => { setFormValue(e.target.value); setDryRunResult(null); }}
                                    placeholder={editingCred ? `Atual: ${editingCred.masked_preview}` : 'Cole aqui a chave ou token real...'}
                                    className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg font-mono"
                                    required={!editingCred}
                                />
                                <div className="mt-2 flex items-center justify-between gap-2">
                                    <button
                                        type="button"
                                        onClick={handleDryRunTest}
                                        disabled={dryRunLoading || !formValue.trim()}
                                        className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold disabled:opacity-50"
                                    >
                                        {dryRunLoading ? 'Testando ao vivo...' : '⚡ Testar Chave Antes de Salvar (Dry-Run)'}
                                    </button>
                                    {dryRunResult && (
                                        <span className={`text-xs font-bold ${dryRunResult.status === 'healthy' ? 'text-emerald-700' : 'text-red-700'}`}>
                                            {dryRunResult.status === 'healthy' ? `✅ Aprovada (${dryRunResult.latency_ms}ms)` : '❌ Falhou no teste'}
                                        </span>
                                    )}
                                </div>
                                {dryRunResult && (
                                    <div className={`mt-2 p-2.5 rounded-lg text-xs border ${
                                        dryRunResult.status === 'healthy'
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                            : 'bg-red-50 border-red-200 text-red-800'
                                    }`}>
                                        {dryRunResult.message}
                                    </div>
                                )}
                                {dryRunResult && dryRunResult.status !== 'healthy' && (
                                    <label className="mt-2 flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 p-2 rounded-lg cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={formAllowUnhealthy}
                                            onChange={(e) => setFormAllowUnhealthy(e.target.checked)}
                                        />
                                        <span>Salvar mesmo assim (ex.: trocando par AWS Access Key + Secret em 2 passos)</span>
                                    </label>
                                )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-semibold text-neutral-700 mb-1">Data de Validade / Lembrete de Rotação (Opcional)</label>
                                    <input
                                        type="date"
                                        value={formExpiresAt}
                                        onChange={(e) => setFormExpiresAt(e.target.value)}
                                        className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-semibold text-neutral-700 mb-1">Observações (Opcional)</label>
                                    <input
                                        type="text"
                                        value={formNotes}
                                        onChange={(e) => setFormNotes(e.target.value)}
                                        placeholder="Ex.: Conta IAM fotoclic-app"
                                        className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                                    />
                                </div>
                            </div>

                            {editingCred && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-neutral-200">
                                    <div>
                                        <label className="block text-xs font-semibold text-neutral-700 mb-1">Motivo da Alteração</label>
                                        <input
                                            type="text"
                                            value={formChangeReason}
                                            onChange={(e) => setFormChangeReason(e.target.value)}
                                            placeholder="Ex.: Rotação preventiva"
                                            className="w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-semibold text-red-700 mb-1">Sua Senha de Admin (Obrigatória)</label>
                                        <input
                                            type="password"
                                            value={formAdminPassword}
                                            onChange={(e) => setFormAdminPassword(e.target.value)}
                                            placeholder="Confirme sua senha de login"
                                            className="w-full px-3 py-2 text-sm border border-red-300 rounded-lg focus:ring-2 focus:ring-red-500"
                                            required
                                        />
                                    </div>
                                </div>
                            )}

                            {hasVercelTokenInVault && (
                                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={formSyncVercel}
                                        onChange={(e) => setFormSyncVercel(e.target.checked)}
                                    />
                                    <span>Espelhar automaticamente nos projetos da Vercel após salvar</span>
                                </label>
                            )}

                            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
                                <button
                                    type="button"
                                    onClick={() => setFormOpen(false)}
                                    className="px-4 py-2 rounded-lg border border-neutral-300 text-neutral-700 text-sm font-semibold hover:bg-neutral-50"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    disabled={savingForm}
                                    className="px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold disabled:opacity-50"
                                >
                                    {savingForm ? 'Validando e Salvando...' : editingCred ? 'Salvar Nova Versão' : 'Salvar no Cofre'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ============================================================== */}
            {/* MODAL: HISTÓRICO DE VERSÕES & ROLLBACK EM 1 CLIQUE             */}
            {/* ============================================================== */}
            {historyCred && (
                <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto shadow-2xl border border-neutral-200">
                        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-neutral-900">Histórico & Rollback — {historyCred.key_name}</h3>
                                <p className="text-xs text-neutral-500">Versão atual ativa: v{historyCred.version}</p>
                            </div>
                            <button onClick={() => setHistoryCred(null)} className="text-neutral-400 hover:text-neutral-700 text-xl font-bold px-2">×</button>
                        </div>
                        <div className="divide-y divide-neutral-100 p-4">
                            {(historyCred.versions || []).length === 0 ? (
                                <p className="text-xs text-neutral-500 p-4 text-center">Sem versões anteriores registradas.</p>
                            ) : (
                                (historyCred.versions || []).map((ver) => (
                                    <div key={ver.id} className="py-3 flex items-center justify-between gap-3">
                                        <div className="text-xs space-y-0.5">
                                            <div className="flex items-center gap-2">
                                                <span className="font-bold text-slate-900">v{ver.version}</span>
                                                <code className="font-mono text-neutral-600">{ver.masked_preview}</code>
                                                {ver.version === historyCred.version && (
                                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">Atual</span>
                                                )}
                                            </div>
                                            <p className="text-neutral-500">{ver.change_reason || 'Alteração registrada'} • {ver.changed_by_email || 'Admin'}</p>
                                            <p className="text-[11px] text-neutral-400">{formatDateTimeBR(ver.created_at)}</p>
                                        </div>
                                        {ver.version !== historyCred.version && (
                                            <button
                                                onClick={() => {
                                                    setPwdInput('');
                                                    setPwdModal({ mode: 'rollback', cred: historyCred, version: ver });
                                                }}
                                                className="shrink-0 px-3 py-1.5 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 text-xs font-semibold"
                                            >
                                                ⏪ Restaurar v{ver.version}
                                            </button>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ============================================================== */}
            {/* MODAL: CONFIRMAÇÃO DE SENHA DO ADMIN (ZERO-TRUST GATE)         */}
            {/* ============================================================== */}
            {pwdModal && (
                <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-neutral-200 overflow-hidden">
                        <div className="px-6 py-4 border-b border-neutral-200">
                            <h3 className="font-bold text-neutral-900">
                                {pwdModal.mode === 'reveal' && `🔐 Revelar ${pwdModal.cred.key_name}`}
                                {pwdModal.mode === 'delete' && `🗑️ Excluir ${pwdModal.cred.key_name}`}
                                {pwdModal.mode === 'swap' && `⇄ Alternar Papel de ${pwdModal.cred.key_name}`}
                                {pwdModal.mode === 'rollback' && `⏪ Restaurar v${pwdModal.version?.version} de ${pwdModal.cred.key_name}`}
                                {pwdModal.mode === 'vercelSync' && `☁️ Sincronizar ${pwdModal.cred.key_name} na Vercel`}
                            </h3>
                            <p className="text-xs text-neutral-500 mt-1">
                                {pwdModal.mode === 'delete'
                                    ? 'Esta ação remove a chave do Cofre Admin (se existir variável na Vercel, o sistema voltará a usá-la como fallback). Ação auditada.'
                                    : 'Por segurança Zero-Trust, confirme sua senha de administrador para executar esta operação sensível.'}
                            </p>
                        </div>
                        <form onSubmit={handleConfirmPasswordAction} className="p-6 space-y-4">
                            <div>
                                <label className="block text-xs font-semibold text-neutral-700 mb-1">Senha do Administrador</label>
                                <input
                                    type="password"
                                    value={pwdInput}
                                    onChange={(e) => setPwdInput(e.target.value)}
                                    placeholder="Digite sua senha de login..."
                                    className="w-full px-3.5 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                                    autoFocus
                                    required
                                />
                            </div>
                            <div className="flex justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => { setPwdModal(null); setPwdInput(''); }}
                                    className="px-4 py-2 rounded-lg border border-neutral-300 text-neutral-700 text-sm font-semibold hover:bg-neutral-50"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    disabled={pwdBusy}
                                    className={`px-4 py-2 rounded-lg text-white text-sm font-semibold disabled:opacity-50 ${
                                        pwdModal.mode === 'delete' ? 'bg-red-600 hover:bg-red-700' : 'bg-slate-900 hover:bg-slate-800'
                                    }`}
                                >
                                    {pwdBusy ? 'Validando...' : 'Confirmar'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AdminVaultHealth;
