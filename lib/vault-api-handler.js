import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import {
    SERVICE_CATALOG,
    CRITICAL_KEY_NAMES,
    getServiceSupabase,
    hasDedicatedMasterKey,
    encryptSecret,
    decryptSecret,
    maskSecret,
    invalidateSecretsCache,
    writeAuditLog,
    auditVercelProjects,
    syncKeyToVercelProjects,
} from './secrets-manager.js';
import {
    runAllHealthChecks,
    testCredentialDryRun,
} from './health-checker.js';

export const VAULT_HEALTH_ACTIONS = new Set([
    'vaultOverview',
    'vaultCreate',
    'vaultUpdate',
    'vaultDelete',
    'vaultReveal',
    'vaultRollback',
    'vaultSwapRole',
    'vaultTestKey',
    'vaultAuditLogs',
    'healthCheckAll',
    'healthSummary',
    'healthHistory',
    'healthResolveIncident',
    'healthCron',
    'vercelAudit',
    'vercelSync',
]);

function getClientIp(req) {
    const fwd = req.headers?.['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.length > 0) {
        return fwd.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || 'unknown';
}

function safeEqual(a, b) {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

async function verifyAdminAuth(req) {
    const authHeader = req.headers?.authorization || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt) {
        return { ok: false, status: 401, error: 'Autenticação obrigatória.' };
    }

    const supabase = getServiceSupabase();
    const { data: authData, error: authErr } = await supabase.auth.getUser(jwt);
    if (authErr || !authData?.user) {
        return { ok: false, status: 401, error: 'Sessão inválida ou expirada.' };
    }

    const { data: profile, error: profErr } = await supabase
        .from('users')
        .select('id, email, name, role')
        .eq('id', authData.user.id)
        .maybeSingle();

    if (profErr || !profile || profile.role !== 'admin') {
        return { ok: false, status: 403, error: 'Acesso restrito a administradores.' };
    }

    return { ok: true, user: profile };
}

async function verifyAdminPassword(email, password) {
    if (!password || typeof password !== 'string') {
        return { ok: false, error: 'Informe sua senha de administrador para confirmar esta ação.' };
    }
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    const authClient = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    });

    const { error } = await authClient.auth.signInWithPassword({
        email,
        password,
    });

    if (error) {
        return { ok: false, error: 'Senha do administrador incorreta.' };
    }
    return { ok: true };
}

export async function handleVaultHealthAction(req, res, action) {
    const ipAddress = getClientIp(req);

    // ========================================================================
    // 1. CRON AGENDADO (12:00 e 18:00 BRT via Supabase pg_cron)
    // ========================================================================
    if (action === 'healthCron') {
        const expectedSecret = (process.env.CRON_SECRET || '').trim();
        const authHeader = (req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
        if (!expectedSecret || !safeEqual(authHeader, expectedSecret)) {
            return res.status(401).json({ error: 'CRON_SECRET inválido.' });
        }

        const report = await runAllHealthChecks({
            triggerType: 'scheduled',
            retryOnFailure: true,
            notifyTelegram: true,
        });
        return res.status(200).json({ success: true, report });
    }

    // ========================================================================
    // 2. TODAS AS DEMAIS ROTAS EXIGEM ADMIN AUTENTICADO
    // ========================================================================
    const auth = await verifyAdminAuth(req);
    if (!auth.ok) {
        return res.status(auth.status).json({ error: auth.error });
    }
    const admin = auth.user;
    const supabase = getServiceSupabase();

    // ========================================================================
    // 3. RESUMO LEVE PARA BADGE NA SIDEBAR DO ADMIN
    // ========================================================================
    if (action === 'healthSummary') {
        const [{ count: openIncidents }, { data: recentChecks }] = await Promise.all([
            supabase
                .from('service_incidents')
                .select('id', { count: 'exact', head: true })
                .eq('status', 'open'),
            supabase
                .from('service_health_checks')
                .select('service_code, status, checked_at')
                .order('checked_at', { ascending: false })
                .limit(16),
        ]);

        const latestByService = new Map();
        for (const c of recentChecks || []) {
            if (!latestByService.has(c.service_code)) latestByService.set(c.service_code, c.status);
        }
        const downCount = Array.from(latestByService.values()).filter((s) => s === 'down').length;
        return res.status(200).json({
            success: true,
            openIncidents: openIncidents || 0,
            downServices: downCount,
        });
    }

    // ========================================================================
    // 4. VISÃO COMPLETA DO COFRE + ÚLTIMO HEALTH CHECK + INCIDENTES
    // ========================================================================
    if (action === 'vaultOverview') {
        const [
            { data: credentials, error: credErr },
            { data: recentChecks },
            { data: incidents },
            { data: auditLogs },
            { data: versions },
        ] = await Promise.all([
            supabase
                .from('service_credentials')
                .select('id, service_code, service_name, key_name, label, role, environment, masked_preview, is_active, is_critical, expires_at, notes, version, last_tested_at, last_test_status, last_test_message, failover_count, created_at, updated_at')
                .order('service_code', { ascending: true })
                .order('role', { ascending: true }),
            supabase
                .from('service_health_checks')
                .select('*')
                .order('checked_at', { ascending: false })
                .limit(80),
            supabase
                .from('service_incidents')
                .select('*')
                .order('started_at', { ascending: false })
                .limit(30),
            supabase
                .from('service_credential_audit_logs')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(50),
            supabase
                .from('service_credential_versions')
                .select('id, credential_id, version, masked_preview, changed_by_email, change_reason, created_at')
                .order('version', { ascending: false })
                .limit(150),
        ]);

        if (credErr) throw credErr;

        // Mapa de status de fallback em process.env (sem nunca expor valores!)
        const envPresence = {};
        for (const svc of SERVICE_CATALOG) {
            for (const k of svc.keys) {
                const raw = (process.env[k.key_name] || '').trim();
                envPresence[k.key_name] = {
                    presentInEnv: Boolean(raw),
                    maskedEnv: raw ? maskSecret(raw) : null,
                };
            }
        }

        // Último check por serviço
        const latestHealthByService = {};
        for (const chk of recentChecks || []) {
            if (!latestHealthByService[chk.service_code]) {
                latestHealthByService[chk.service_code] = chk;
            }
        }

        // Agrupa versões por credential_id
        const versionsByCred = {};
        for (const v of versions || []) {
            if (!versionsByCred[v.credential_id]) versionsByCred[v.credential_id] = [];
            versionsByCred[v.credential_id].push(v);
        }

        return res.status(200).json({
            success: true,
            catalog: SERVICE_CATALOG,
            credentials: (credentials || []).map((c) => ({
                ...c,
                versions: versionsByCred[c.id] || [],
            })),
            envPresence,
            latestHealthByService,
            recentChecks: recentChecks || [],
            incidents: incidents || [],
            auditLogs: auditLogs || [],
            securityMeta: {
                usingDedicatedMasterKey: hasDedicatedMasterKey(),
                cronScheduleLabel: '2x ao dia — 12:00 e 18:00 (Horário de Brasília)',
            },
        });
    }

    // ========================================================================
    // 5. RODAR HEALTH CHECK COMPLETO DE TODOS OS 8 SERVIÇOS AGORA
    // ========================================================================
    if (action === 'healthCheckAll') {
        const notifyTelegram = Boolean(req.body?.notifyTelegram);
        const report = await runAllHealthChecks({
            triggerType: 'manual',
            retryOnFailure: false,
            notifyTelegram,
        });
        return res.status(200).json({ success: true, report });
    }

    // ========================================================================
    // 6. TESTAR UMA CHAVE (DRY-RUN ANTES DE SALVAR OU TESTAR EXISTENTE)
    // ========================================================================
    if (action === 'vaultTestKey') {
        const { credentialId, serviceCode, keyName, value, extraOverrides = {} } = req.body || {};
        let targetService = serviceCode;
        let targetKeyName = keyName;
        let targetValue = value;

        if (credentialId && !targetValue) {
            const { data: row, error } = await supabase
                .from('service_credentials')
                .select('*')
                .eq('id', credentialId)
                .single();
            if (error || !row) return res.status(404).json({ error: 'Chave não encontrada.' });
            targetService = row.service_code;
            targetKeyName = row.key_name;
            targetValue = decryptSecret(row.encrypted_value);
        }

        if (!targetKeyName || !targetValue) {
            return res.status(400).json({ error: 'keyName e value são obrigatórios para testar.' });
        }

        const testResult = await testCredentialDryRun({
            serviceCode: targetService,
            keyName: targetKeyName,
            value: targetValue,
            extraOverrides,
        });

        if (credentialId) {
            const mappedStatus = testResult.status === 'healthy'
                ? 'healthy'
                : testResult.status === 'degraded'
                    ? 'degraded'
                    : 'failed';
            await supabase
                .from('service_credentials')
                .update({
                    last_tested_at: new Date().toISOString(),
                    last_test_status: mappedStatus,
                    last_test_message: testResult.message,
                })
                .eq('id', credentialId);

            await writeAuditLog({
                credentialId,
                serviceCode: targetService,
                keyName: targetKeyName,
                action: 'tested',
                actorId: admin.id,
                actorEmail: admin.email,
                ipAddress,
                details: { status: mappedStatus, latency_ms: testResult.latency_ms, message: testResult.message },
            });
        }

        return res.status(200).json({ success: true, testResult });
    }

    // ========================================================================
    // 7. CRIAR NOVA CHAVE NO COFRE (com Dry-Run opcional/padrão)
    // ========================================================================
    if (action === 'vaultCreate') {
        const {
            serviceCode,
            serviceName,
            keyName,
            label,
            role = 'primary',
            environment = 'production',
            value,
            expiresAt = null,
            notes = null,
            runDryRun = true,
            allowUnhealthySave = false,
            extraOverrides = {},
            syncToVercel = false,
        } = req.body || {};

        const cleanKeyName = String(keyName || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
        const cleanValue = String(value || '').trim();
        if (!cleanKeyName || !cleanValue) {
            return res.status(400).json({ error: 'Nome da chave e valor são obrigatórios.' });
        }
        if (['VITE_SUPABASE_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VAULT_MASTER_KEY'].includes(cleanKeyName)) {
            return res.status(400).json({ error: `${cleanKeyName} é uma chave-raiz (bootstrap) e deve ser gerenciada diretamente na Vercel.` });
        }

        const catalogSvc = SERVICE_CATALOG.find((s) => s.service_code === serviceCode);
        const finalServiceCode = (serviceCode || 'custom').trim().toLowerCase();
        const finalServiceName = (serviceName || catalogSvc?.service_name || 'Serviço Customizado').trim();
        const finalLabel = (label || cleanKeyName).trim();

        let testResult = null;
        if (runDryRun) {
            testResult = await testCredentialDryRun({
                serviceCode: finalServiceCode,
                keyName: cleanKeyName,
                value: cleanValue,
                extraOverrides,
            });
            if (testResult.status === 'down' && !allowUnhealthySave) {
                return res.status(422).json({
                    error: `Teste Dry-Run falhou: ${testResult.message}`,
                    dryRunFailed: true,
                    testResult,
                });
            }
        }

        // Verifica se já existe slot ativo igual
        const { data: existingSlot } = await supabase
            .from('service_credentials')
            .select('id')
            .eq('key_name', cleanKeyName)
            .eq('role', role)
            .eq('environment', environment)
            .eq('is_active', true)
            .maybeSingle();

        if (existingSlot) {
            return res.status(409).json({
                error: `Já existe uma chave ativa para ${cleanKeyName} (${role === 'primary' ? 'Primária' : 'Reserva'} / ${environment}). Edite a existente ou cadastre como Reserva.`,
            });
        }

        const encryptedValue = encryptSecret(cleanValue);
        const maskedPreview = maskSecret(cleanValue);
        const mappedStatus = !testResult
            ? 'untested'
            : testResult.status === 'healthy'
                ? 'healthy'
                : testResult.status === 'degraded'
                    ? 'degraded'
                    : 'failed';

        const { data: created, error: insErr } = await supabase
            .from('service_credentials')
            .insert({
                service_code: finalServiceCode,
                service_name: finalServiceName,
                key_name: cleanKeyName,
                label: finalLabel,
                role,
                environment,
                encrypted_value: encryptedValue,
                masked_preview: maskedPreview,
                is_active: true,
                is_critical: CRITICAL_KEY_NAMES.has(cleanKeyName),
                expires_at: expiresAt || null,
                notes: notes || null,
                version: 1,
                last_tested_at: testResult ? new Date().toISOString() : null,
                last_test_status: mappedStatus,
                last_test_message: testResult?.message || null,
                created_by: admin.id,
                updated_by: admin.id,
            })
            .select('id, service_code, service_name, key_name, label, role, environment, masked_preview, is_active, is_critical, expires_at, notes, version, last_tested_at, last_test_status, last_test_message, created_at, updated_at')
            .single();

        if (insErr) throw insErr;

        await supabase.from('service_credential_versions').insert({
            credential_id: created.id,
            version: 1,
            encrypted_value: encryptedValue,
            masked_preview: maskedPreview,
            changed_by: admin.id,
            changed_by_email: admin.email,
            change_reason: 'Criação inicial da credencial',
        });

        await writeAuditLog({
            credentialId: created.id,
            serviceCode: finalServiceCode,
            keyName: cleanKeyName,
            action: 'created',
            actorId: admin.id,
            actorEmail: admin.email,
            ipAddress,
            details: { role, environment, dryRunStatus: mappedStatus },
        });

        invalidateSecretsCache();

        let vercelSyncResults = null;
        if (syncToVercel) {
            try {
                vercelSyncResults = await syncKeyToVercelProjects({ keyName: cleanKeyName, value: cleanValue });
                await writeAuditLog({
                    credentialId: created.id,
                    serviceCode: finalServiceCode,
                    keyName: cleanKeyName,
                    action: 'synced_vercel',
                    actorId: admin.id,
                    actorEmail: admin.email,
                    ipAddress,
                    details: { results: vercelSyncResults },
                });
            } catch (syncErr) {
                vercelSyncResults = [{ ok: false, error: syncErr.message }];
            }
        }

        return res.status(200).json({
            success: true,
            credential: created,
            testResult,
            vercelSyncResults,
        });
    }

    // ========================================================================
    // 8. REVELAR VALOR REAL (EXIGE SENHA DO ADMIN + LOG DE AUDITORIA)
    // ========================================================================
    if (action === 'vaultReveal') {
        const { credentialId, adminPassword } = req.body || {};
        if (!credentialId) return res.status(400).json({ error: 'credentialId obrigatório.' });

        const pwdCheck = await verifyAdminPassword(admin.email, adminPassword);
        if (!pwdCheck.ok) return res.status(401).json({ error: pwdCheck.error });

        const { data: row, error } = await supabase
            .from('service_credentials')
            .select('*')
            .eq('id', credentialId)
            .single();

        if (error || !row) return res.status(404).json({ error: 'Credencial não encontrada.' });

        const plainValue = decryptSecret(row.encrypted_value);

        await writeAuditLog({
            credentialId: row.id,
            serviceCode: row.service_code,
            keyName: row.key_name,
            action: 'revealed',
            actorId: admin.id,
            actorEmail: admin.email,
            ipAddress,
            details: { role: row.role },
        });

        return res.status(200).json({
            success: true,
            value: plainValue,
            keyName: row.key_name,
        });
    }

    // ========================================================================
    // 9. EDITAR CHAVE EXISTENTE (EXIGE SENHA ADMIN + VERSIONAMENTO + DRY-RUN)
    // ========================================================================
    if (action === 'vaultUpdate') {
        const {
            credentialId,
            adminPassword,
            label,
            value, // opcional: se vazio, atualiza apenas metadados
            expiresAt,
            notes,
            changeReason = 'Atualização manual pelo Admin',
            runDryRun = true,
            allowUnhealthySave = false,
            syncToVercel = false,
        } = req.body || {};

        if (!credentialId) return res.status(400).json({ error: 'credentialId obrigatório.' });

        const pwdCheck = await verifyAdminPassword(admin.email, adminPassword);
        if (!pwdCheck.ok) return res.status(401).json({ error: pwdCheck.error });

        const { data: existing, error: fetchErr } = await supabase
            .from('service_credentials')
            .select('*')
            .eq('id', credentialId)
            .single();

        if (fetchErr || !existing) return res.status(404).json({ error: 'Credencial não encontrada.' });

        const hasNewValue = typeof value === 'string' && value.trim().length > 0;
        const cleanNewValue = hasNewValue ? value.trim() : null;
        let testResult = null;

        if (hasNewValue && runDryRun) {
            testResult = await testCredentialDryRun({
                serviceCode: existing.service_code,
                keyName: existing.key_name,
                value: cleanNewValue,
            });
            if (testResult.status === 'down' && !allowUnhealthySave) {
                return res.status(422).json({
                    error: `Teste Dry-Run falhou: ${testResult.message}`,
                    dryRunFailed: true,
                    testResult,
                });
            }
        }

        const nextVersion = hasNewValue ? (existing.version || 1) + 1 : existing.version;
        const updatePayload = {
            label: label !== undefined ? String(label).trim() : existing.label,
            expires_at: expiresAt !== undefined ? (expiresAt || null) : existing.expires_at,
            notes: notes !== undefined ? (notes || null) : existing.notes,
            updated_by: admin.id,
            updated_at: new Date().toISOString(),
        };

        if (hasNewValue) {
            updatePayload.encrypted_value = encryptSecret(cleanNewValue);
            updatePayload.masked_preview = maskSecret(cleanNewValue);
            updatePayload.version = nextVersion;
            if (testResult) {
                updatePayload.last_tested_at = new Date().toISOString();
                updatePayload.last_test_status = testResult.status === 'healthy' ? 'healthy' : testResult.status === 'degraded' ? 'degraded' : 'failed';
                updatePayload.last_test_message = testResult.message;
            }
        }

        const { data: updated, error: updErr } = await supabase
            .from('service_credentials')
            .update(updatePayload)
            .eq('id', credentialId)
            .select('id, service_code, service_name, key_name, label, role, environment, masked_preview, is_active, is_critical, expires_at, notes, version, last_tested_at, last_test_status, last_test_message, created_at, updated_at')
            .single();

        if (updErr) throw updErr;

        if (hasNewValue) {
            await supabase.from('service_credential_versions').insert({
                credential_id: credentialId,
                version: nextVersion,
                encrypted_value: updatePayload.encrypted_value,
                masked_preview: updatePayload.masked_preview,
                changed_by: admin.id,
                changed_by_email: admin.email,
                change_reason: changeReason,
            });
        }

        await writeAuditLog({
            credentialId,
            serviceCode: existing.service_code,
            keyName: existing.key_name,
            action: 'updated',
            actorId: admin.id,
            actorEmail: admin.email,
            ipAddress,
            details: { valueChanged: hasNewValue, newVersion: nextVersion, changeReason },
        });

        invalidateSecretsCache();

        let vercelSyncResults = null;
        if (syncToVercel && hasNewValue) {
            try {
                vercelSyncResults = await syncKeyToVercelProjects({ keyName: existing.key_name, value: cleanNewValue });
                await writeAuditLog({
                    credentialId,
                    serviceCode: existing.service_code,
                    keyName: existing.key_name,
                    action: 'synced_vercel',
                    actorId: admin.id,
                    actorEmail: admin.email,
                    ipAddress,
                    details: { results: vercelSyncResults },
                });
            } catch (syncErr) {
                vercelSyncResults = [{ ok: false, error: syncErr.message }];
            }
        }

        return res.status(200).json({
            success: true,
            credential: updated,
            testResult,
            vercelSyncResults,
        });
    }

    // ========================================================================
    // 10. ROLLBACK EM 1 CLIQUE PARA VERSÃO ANTERIOR (EXIGE SENHA ADMIN)
    // ========================================================================
    if (action === 'vaultRollback') {
        const { credentialId, versionId, adminPassword } = req.body || {};
        if (!credentialId || !versionId) {
            return res.status(400).json({ error: 'credentialId e versionId são obrigatórios.' });
        }

        const pwdCheck = await verifyAdminPassword(admin.email, adminPassword);
        if (!pwdCheck.ok) return res.status(401).json({ error: pwdCheck.error });

        const [{ data: cred }, { data: targetVer }] = await Promise.all([
            supabase.from('service_credentials').select('*').eq('id', credentialId).single(),
            supabase.from('service_credential_versions').select('*').eq('id', versionId).eq('credential_id', credentialId).single(),
        ]);

        if (!cred || !targetVer) {
            return res.status(404).json({ error: 'Credencial ou versão não encontrada.' });
        }

        const nextVersion = (cred.version || 1) + 1;
        const { error: updErr } = await supabase
            .from('service_credentials')
            .update({
                encrypted_value: targetVer.encrypted_value,
                masked_preview: targetVer.masked_preview,
                version: nextVersion,
                updated_by: admin.id,
                updated_at: new Date().toISOString(),
            })
            .eq('id', credentialId);

        if (updErr) throw updErr;

        await supabase.from('service_credential_versions').insert({
            credential_id: credentialId,
            version: nextVersion,
            encrypted_value: targetVer.encrypted_value,
            masked_preview: targetVer.masked_preview,
            changed_by: admin.id,
            changed_by_email: admin.email,
            change_reason: `Rollback para v${targetVer.version}`,
        });

        await writeAuditLog({
            credentialId,
            serviceCode: cred.service_code,
            keyName: cred.key_name,
            action: 'rolled_back',
            actorId: admin.id,
            actorEmail: admin.email,
            ipAddress,
            details: { restoredFromVersion: targetVer.version, newVersion: nextVersion },
        });

        invalidateSecretsCache();

        return res.status(200).json({
            success: true,
            message: `Chave ${cred.key_name} revertida para a versão v${targetVer.version} (agora v${nextVersion}).`,
        });
    }

    // ========================================================================
    // 11. TROCAR PAPEL PRIMÁRIA <-> RESERVA MANUALMENTE
    // ========================================================================
    if (action === 'vaultSwapRole') {
        const { credentialId, adminPassword } = req.body || {};
        if (!credentialId) return res.status(400).json({ error: 'credentialId obrigatório.' });

        const pwdCheck = await verifyAdminPassword(admin.email, adminPassword);
        if (!pwdCheck.ok) return res.status(401).json({ error: pwdCheck.error });

        const { data: target } = await supabase
            .from('service_credentials')
            .select('*')
            .eq('id', credentialId)
            .single();

        if (!target) return res.status(404).json({ error: 'Credencial não encontrada.' });

        const oppositeRole = target.role === 'primary' ? 'backup' : 'primary';
        const { data: counterpart } = await supabase
            .from('service_credentials')
            .select('*')
            .eq('key_name', target.key_name)
            .eq('environment', target.environment)
            .eq('role', oppositeRole)
            .eq('is_active', true)
            .maybeSingle();

        const nowIso = new Date().toISOString();
        if (counterpart) {
            await supabase.from('service_credentials').update({ is_active: false, updated_at: nowIso }).eq('id', counterpart.id);
            await supabase.from('service_credentials').update({ role: oppositeRole, updated_by: admin.id, updated_at: nowIso }).eq('id', target.id);
            await supabase.from('service_credentials').update({ role: target.role, is_active: true, updated_by: admin.id, updated_at: nowIso }).eq('id', counterpart.id);
        } else {
            await supabase.from('service_credentials').update({ role: oppositeRole, updated_by: admin.id, updated_at: nowIso }).eq('id', target.id);
        }

        await writeAuditLog({
            credentialId: target.id,
            serviceCode: target.service_code,
            keyName: target.key_name,
            action: 'role_swapped',
            actorId: admin.id,
            actorEmail: admin.email,
            ipAddress,
            details: { fromRole: target.role, toRole: oppositeRole, swappedWithId: counterpart?.id || null },
        });

        invalidateSecretsCache();
        return res.status(200).json({
            success: true,
            message: `${target.key_name} alterada para ${oppositeRole === 'primary' ? 'Primária' : 'Reserva'}.`,
        });
    }

    // ========================================================================
    // 12. EXCLUIR CHAVE DO COFRE (EXIGE SENHA ADMIN; FALLBACK P/ ENV CONTINUA)
    // ========================================================================
    if (action === 'vaultDelete') {
        const { credentialId, adminPassword } = req.body || {};
        if (!credentialId) return res.status(400).json({ error: 'credentialId obrigatório.' });

        const pwdCheck = await verifyAdminPassword(admin.email, adminPassword);
        if (!pwdCheck.ok) return res.status(401).json({ error: pwdCheck.error });

        const { data: existing } = await supabase
            .from('service_credentials')
            .select('*')
            .eq('id', credentialId)
            .single();

        if (!existing) return res.status(404).json({ error: 'Credencial não encontrada.' });

        const { error: delErr } = await supabase
            .from('service_credentials')
            .delete()
            .eq('id', credentialId);

        if (delErr) throw delErr;

        await writeAuditLog({
            credentialId: null,
            serviceCode: existing.service_code,
            keyName: existing.key_name,
            action: 'deleted',
            actorId: admin.id,
            actorEmail: admin.email,
            ipAddress,
            details: { deletedLabel: existing.label, role: existing.role, maskedPreview: existing.masked_preview },
        });

        invalidateSecretsCache();
        return res.status(200).json({
            success: true,
            message: `Chave ${existing.key_name} (${existing.label}) removida do Cofre.`,
        });
    }

    // ========================================================================
    // 13. RESOLVER INCIDENTE MANUALMENTE
    // ========================================================================
    if (action === 'healthResolveIncident') {
        const { incidentId } = req.body || {};
        if (!incidentId) return res.status(400).json({ error: 'incidentId obrigatório.' });

        await supabase
            .from('service_incidents')
            .update({ status: 'resolved', resolved_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq('id', incidentId);

        return res.status(200).json({ success: true });
    }

    // ========================================================================
    // 14. AUDITORIA & SINCRONIZAÇÃO COM PROJETOS VERCEL (DUAL-SYNC)
    // ========================================================================
    if (action === 'vercelAudit') {
        const result = await auditVercelProjects();
        return res.status(200).json({ success: true, ...result });
    }

    if (action === 'vercelSync') {
        const { credentialId, adminPassword, projectIds = null, targetEnvironments = ['production', 'preview'] } = req.body || {};
        if (!credentialId) return res.status(400).json({ error: 'credentialId obrigatório.' });

        const pwdCheck = await verifyAdminPassword(admin.email, adminPassword);
        if (!pwdCheck.ok) return res.status(401).json({ error: pwdCheck.error });

        const { data: row } = await supabase
            .from('service_credentials')
            .select('*')
            .eq('id', credentialId)
            .single();

        if (!row) return res.status(404).json({ error: 'Credencial não encontrada.' });

        const plainValue = decryptSecret(row.encrypted_value);
        const results = await syncKeyToVercelProjects({
            keyName: row.key_name,
            value: plainValue,
            targetEnvironments,
            projectIds,
        });

        await writeAuditLog({
            credentialId: row.id,
            serviceCode: row.service_code,
            keyName: row.key_name,
            action: 'synced_vercel',
            actorId: admin.id,
            actorEmail: admin.email,
            ipAddress,
            details: { targetEnvironments, results },
        });

        return res.status(200).json({ success: true, results });
    }

    return res.status(400).json({ error: 'Ação desconhecida no Cofre/Saúde.' });
}
