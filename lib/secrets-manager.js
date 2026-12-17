import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

// ============================================================================
// Catálogo Oficial de Serviços e Chaves do FotoClic
// ============================================================================
export const SERVICE_CATALOG = [
    {
        service_code: 'aws_s3',
        service_name: 'AWS S3 (Armazenamento de Fotos)',
        category: 'Infraestrutura',
        critical: true,
        consoleUrl: 'https://us-east-1.console.aws.amazon.com/iam/home#/users',
        description: 'Upload e download de fotos originais e previews no bucket S3.',
        keys: [
            { key_name: 'AWS_ACCESS_KEY_ID', label: 'AWS Access Key ID', required: true, secret: true },
            { key_name: 'AWS_SECRET_ACCESS_KEY', label: 'AWS Secret Access Key', required: true, secret: true },
            { key_name: 'AWS_S3_BUCKET', label: 'Bucket S3', required: false, secret: false, defaultValue: 'fotoclic-media-storage' },
            { key_name: 'AWS_REGION', label: 'Região AWS', required: false, secret: false, defaultValue: 'us-east-1' },
        ],
    },
    {
        service_code: 'aws_rekognition',
        service_name: 'AWS Rekognition (Reconhecimento Facial)',
        category: 'IA & Busca',
        critical: true,
        consoleUrl: 'https://us-east-1.console.aws.amazon.com/rekognition/home',
        description: 'Indexação e busca de rostos em eventos ao vivo (compartilha credenciais IAM da AWS).',
        keys: [
            { key_name: 'AWS_REKOGNITION_COLLECTION_ID', label: 'Collection ID', required: false, secret: false, defaultValue: 'fotoclic-faces' },
        ],
    },
    {
        service_code: 'appmax',
        service_name: 'Appmax (Gateway de Pagamentos v4)',
        category: 'Pagamentos',
        critical: true,
        consoleUrl: 'https://admin.appmax.com.br/',
        description: 'Checkout transparente (PIX, Cartão), split de pagamentos e webhooks.',
        keys: [
            { key_name: 'APPMAX_CLIENT_ID', label: 'Appmax Client ID (OAuth2)', required: true, secret: true },
            { key_name: 'APPMAX_CLIENT_SECRET', label: 'Appmax Client Secret (OAuth2)', required: true, secret: true },
            { key_name: 'APPMAX_API_KEY', label: 'Appmax API Key (Opcional/Fallback)', required: false, secret: true },
            { key_name: 'APPMAX_ENV', label: 'Ambiente (production / sandbox)', required: false, secret: false, defaultValue: 'production' },
        ],
    },
    {
        service_code: 'locaweb',
        service_name: 'Locaweb SMTP (E-mails Transacionais)',
        category: 'Comunicação',
        critical: true,
        consoleUrl: 'https://painel.locaweb.com.br/',
        description: 'Envio de recuperação de senha, convites de produtores e recibos de venda.',
        keys: [
            { key_name: 'LOCAWEB_SMTP_TOKEN', label: 'Locaweb SMTP x-auth-token', required: true, secret: true },
        ],
    },
    {
        service_code: 'supabase',
        service_name: 'Supabase (Banco, Auth & Storage)',
        category: 'Core',
        critical: true,
        consoleUrl: 'https://supabase.com/dashboard/project/jzrrwhuletsknujjfdwa/settings/api',
        description: 'Banco PostgreSQL, autenticação e buckets fallback (chaves-raiz gerenciadas na Vercel).',
        bootstrapOnly: true,
        keys: [
            { key_name: 'VITE_SUPABASE_URL', label: 'Supabase Project URL (Bootstrap)', required: true, secret: false, readOnly: true },
            { key_name: 'SUPABASE_SERVICE_ROLE_KEY', label: 'Supabase Service Role Key (Bootstrap)', required: true, secret: true, readOnly: true },
        ],
    },
    {
        service_code: 'cloudflare_stream',
        service_name: 'Cloudflare Stream (Vídeos)',
        category: 'Mídia',
        critical: false,
        consoleUrl: 'https://dash.cloudflare.com/',
        description: 'Upload direto e streaming de vídeos nos eventos e portfólios.',
        keys: [
            { key_name: 'CLOUDFLARE_ACCOUNT_ID', label: 'Cloudflare Account ID', required: true, secret: false },
            { key_name: 'CLOUDFLARE_API_TOKEN', label: 'Cloudflare Stream API Token', required: true, secret: true },
        ],
    },
    {
        service_code: 'telegram',
        service_name: 'Telegram Bot (Alertas & ChatOps)',
        category: 'Monitoramento',
        critical: false,
        consoleUrl: 'https://t.me/BotFather',
        description: 'Alertas imediatos de segurança, vendas, saques e comando /saude.',
        keys: [
            { key_name: 'TELEGRAM_BOT_TOKEN', label: 'Telegram Bot Token', required: true, secret: true },
            { key_name: 'TELEGRAM_CHAT_ID', label: 'Telegram Admin Chat ID', required: true, secret: false },
            { key_name: 'TELEGRAM_GROUP_ID', label: 'Telegram Group ID (Opcional)', required: false, secret: false },
        ],
    },
    {
        service_code: 'gemini',
        service_name: 'Google Gemini (Sentinel AI)',
        category: 'IA & Monitoramento',
        critical: false,
        consoleUrl: 'https://aistudio.google.com/apikey',
        description: 'Diagnóstico inteligente de erros, segurança e incidentes de infraestrutura.',
        keys: [
            { key_name: 'GEMINI_API_KEY', label: 'Gemini API Key', required: true, secret: true },
        ],
    },
    {
        service_code: 'vercel',
        service_name: 'Vercel (Sync & Auditoria de Projetos)',
        category: 'Deploy & Sync',
        critical: false,
        consoleUrl: 'https://vercel.com/account/tokens',
        description: 'Permite auditar divergências entre seus 2 projetos na Vercel e sincronizar variáveis em 1 clique.',
        keys: [
            { key_name: 'VERCEL_API_TOKEN', label: 'Vercel Personal/Team API Token', required: false, secret: true },
            { key_name: 'VERCEL_PROJECT_IDS', label: 'IDs/Nomes dos Projetos (separados por vírgula)', required: false, secret: false },
            { key_name: 'VERCEL_TEAM_ID', label: 'Vercel Team ID (Opcional)', required: false, secret: false },
        ],
    },
    {
        service_code: 'clicfast',
        service_name: 'ClicFast (FTP Direto da Câmera)',
        category: 'Infraestrutura',
        critical: false,
        consoleUrl: 'https://us-east-1.console.aws.amazon.com/ec2/home',
        description: 'Servidor receptor FTP/FTPS na AWS EC2 para envio instantâneo de fotos direto de câmeras profissionais.',
        keys: [
            { key_name: 'CLICFAST_FTP_HOST', label: 'Host FTP (ex: ftp.fotoclic.com.br ou IP EC2)', required: false, secret: false, defaultValue: 'ftp.fotoclic.com.br' },
            { key_name: 'CLICFAST_FTP_PORT', label: 'Porta FTP (padrão 21)', required: false, secret: false, defaultValue: '21' },
            { key_name: 'CLICFAST_HEALTH_URL', label: 'URL Health Check EC2 (porta 8080)', required: false, secret: false, defaultValue: 'http://184.197.88.152:8080/health' },
        ],
    },
];

export const CRITICAL_KEY_NAMES = new Set([
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'APPMAX_CLIENT_ID',
    'APPMAX_CLIENT_SECRET',
    'LOCAWEB_SMTP_TOKEN',
    'TELEGRAM_BOT_TOKEN',
]);

// ============================================================================
// Supabase Service-Role Helper
// ============================================================================
export function getServiceSupabase() {
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
        throw new Error('Configuração bootstrap do Supabase ausente (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
    }
    return createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    });
}

// ============================================================================
// Criptografia AES-256-GCM
// ============================================================================
export function hasDedicatedMasterKey() {
    return Boolean((process.env.VAULT_MASTER_KEY || '').trim());
}

function getMasterKeyBuffer() {
    const dedicated = (process.env.VAULT_MASTER_KEY || '').trim();
    const seed = dedicated || `${(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()}::fotoclic-vault-aes256-v1`;
    if (!seed || seed.startsWith('::')) {
        throw new Error('Chave mestra de criptografia indisponível.');
    }
    return crypto.createHash('sha256').update(seed, 'utf8').digest();
}

export function encryptSecret(plainText) {
    const clean = String(plainText ?? '').trim();
    const key = getMasterKeyBuffer();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(encryptedPayload) {
    if (!encryptedPayload || typeof encryptedPayload !== 'string') return '';
    const parts = encryptedPayload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
        throw new Error('Formato de segredo criptografado inválido.');
    }
    const key = getMasterKeyBuffer();
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
}

export function maskSecret(value) {
    const str = String(value ?? '').trim();
    if (!str) return '••••••••';
    if (str.length <= 6) return `${str[0]}••••${str[str.length - 1]}`;
    if (str.length <= 12) return `${str.slice(0, 2)}••••${str.slice(-2)}`;
    return `${str.slice(0, 4)}••••••••${str.slice(-4)}`;
}

// ============================================================================
// Cache em Memória (45s) + Resolução Dinâmica (Cofre -> fallback process.env)
// ============================================================================
const CACHE_TTL_MS = 45_000;
let vaultCache = {
    loadedAt: 0,
    byKey: new Map(), // key_name -> { primary: row|null, backup: row|null }
};

export function invalidateSecretsCache() {
    vaultCache = { loadedAt: 0, byKey: new Map() };
}

async function ensureVaultCache(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && vaultCache.loadedAt > 0 && now - vaultCache.loadedAt < CACHE_TTL_MS) {
        return vaultCache.byKey;
    }
    try {
        const supabase = getServiceSupabase();
        const { data, error } = await supabase
            .from('service_credentials')
            .select('id, service_code, key_name, role, environment, encrypted_value, is_active, updated_at')
            .eq('is_active', true);

        if (error) {
            // Tabela ainda não existe ou erro temporário -> mantém fallback silencioso para process.env
            console.warn('[SecretsManager] Fallback para process.env:', error.message);
            return vaultCache.byKey;
        }

        const nextMap = new Map();
        for (const row of data || []) {
            const existing = nextMap.get(row.key_name) || { primary: null, backup: null };
            if (row.role === 'primary') {
                if (!existing.primary || row.environment === 'production') {
                    existing.primary = row;
                }
            } else if (row.role === 'backup') {
                if (!existing.backup || row.environment === 'production') {
                    existing.backup = row;
                }
            }
            nextMap.set(row.key_name, existing);
        }

        vaultCache = { loadedAt: now, byKey: nextMap };
        return vaultCache.byKey;
    } catch (err) {
        console.warn('[SecretsManager] Erro ao carregar cofre, usando process.env:', err.message);
        return vaultCache.byKey;
    }
}

/**
 * Obtém o valor ativo de uma chave:
 * 1) Cofre Criptografado (role = primary, ou backup se preferBackup=true)
 * 2) Fallback automático para process.env[keyName]
 */
export async function getSecret(keyName, options = {}) {
    const { defaultValue = '', preferBackup = false, forceRefresh = false } = options;
    try {
        const map = await ensureVaultCache(forceRefresh);
        const slot = map.get(keyName);
        const targetRow = preferBackup ? (slot?.backup || slot?.primary) : (slot?.primary || slot?.backup);
        if (targetRow?.encrypted_value) {
            const decrypted = decryptSecret(targetRow.encrypted_value);
            if (decrypted) return decrypted.trim();
        }
    } catch (err) {
        console.warn(`[SecretsManager] Falha ao descriptografar ${keyName}, usando env:`, err.message);
    }

    const envVal = process.env[keyName];
    if (typeof envVal === 'string' && envVal.trim().length > 0) {
        return envVal.trim();
    }
    return defaultValue;
}

export async function getSecrets(keyNames = [], options = {}) {
    await ensureVaultCache(Boolean(options.forceRefresh));
    const result = {};
    for (const name of keyNames) {
        result[name] = await getSecret(name, { ...options, forceRefresh: false });
    }
    return result;
}

export async function getSecretSourceInfo(keyName) {
    const map = await ensureVaultCache(false);
    const slot = map.get(keyName);
    const envVal = (process.env[keyName] || '').trim();
    if (slot?.primary) {
        return { source: 'vault', hasBackup: Boolean(slot.backup), hasEnvFallback: Boolean(envVal) };
    }
    if (envVal) {
        return { source: 'env', hasBackup: Boolean(slot?.backup), hasEnvFallback: true };
    }
    return { source: 'missing', hasBackup: false, hasEnvFallback: false };
}

// ============================================================================
// Auditoria
// ============================================================================
export async function writeAuditLog({
    credentialId = null,
    serviceCode,
    keyName,
    action,
    actorId = null,
    actorEmail = null,
    ipAddress = null,
    details = {},
}) {
    try {
        const supabase = getServiceSupabase();
        await supabase.from('service_credential_audit_logs').insert({
            credential_id: credentialId,
            service_code: serviceCode || 'custom',
            key_name: keyName || 'unknown',
            action,
            actor_id: actorId,
            actor_email: actorEmail,
            ip_address: ipAddress,
            details,
        });
    } catch (err) {
        console.warn('[SecretsManager] Falha ao registrar log de auditoria:', err.message);
    }
}

// ============================================================================
// Auto-Failover (Troca automática Primária -> Reserva em caso de quebra)
// ============================================================================
const runtimeAlertCooldown = new Map(); // service_code -> timestamp

async function sendDirectTelegramNotice(text, buttons = []) {
    try {
        const token = await getSecret('TELEGRAM_BOT_TOKEN');
        const chatId = await getSecret('TELEGRAM_CHAT_ID');
        const groupId = await getSecret('TELEGRAM_GROUP_ID');
        if (!token) return false;
        const recipients = Array.from(new Set([groupId, chatId].filter(Boolean)));
        if (recipients.length === 0) return false;

        let okAny = false;
        for (const cid of recipients) {
            const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chat_id: cid,
                    text,
                    parse_mode: 'Markdown',
                    reply_markup: buttons.length > 0 ? { inline_keyboard: buttons } : undefined,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (data.ok) okAny = true;
        }
        return okAny;
    } catch (err) {
        console.warn('[SecretsManager] Falha ao notificar Telegram:', err.message);
        return false;
    }
}

export async function triggerAutoFailover(serviceCode, keyNames = [], errorReason = '') {
    try {
        const supabase = getServiceSupabase();
        const { data: rows, error } = await supabase
            .from('service_credentials')
            .select('*')
            .in('key_name', keyNames)
            .eq('is_active', true);

        if (error || !rows || rows.length === 0) return { swapped: false, reason: 'no_vault_keys' };

        const byKey = new Map();
        for (const r of rows) {
            const slot = byKey.get(r.key_name) || {};
            slot[r.role] = r;
            byKey.set(r.key_name, slot);
        }

        const swappableKeys = keyNames.filter((k) => byKey.get(k)?.primary && byKey.get(k)?.backup);
        if (swappableKeys.length === 0) {
            return { swapped: false, reason: 'no_backup_configured' };
        }

        const nowIso = new Date().toISOString();
        for (const keyName of swappableKeys) {
            const { primary, backup } = byKey.get(keyName);
            // Passo 1: desativa temporariamente o primário para liberar o índice único (key_name, role, environment)
            await supabase
                .from('service_credentials')
                .update({ is_active: false, last_test_status: 'failed', last_test_message: errorReason.slice(0, 300), updated_at: nowIso })
                .eq('id', primary.id);

            // Passo 2: promove o backup para primary
            await supabase
                .from('service_credentials')
                .update({
                    role: 'primary',
                    failover_count: (backup.failover_count || 0) + 1,
                    updated_at: nowIso,
                })
                .eq('id', backup.id);

            // Passo 3: reativa o antigo primário como backup (marcado como failed para referência)
            await supabase
                .from('service_credentials')
                .update({ role: 'backup', is_active: true, updated_at: nowIso })
                .eq('id', primary.id);

            await writeAuditLog({
                credentialId: backup.id,
                serviceCode,
                keyName,
                action: 'failover_triggered',
                actorEmail: 'auto-failover@fotoclic',
                details: {
                    previousPrimaryId: primary.id,
                    promotedBackupId: backup.id,
                    reason: errorReason.slice(0, 300),
                },
            });
        }

        invalidateSecretsCache();

        const msg =
            `⚡ *AUTO-FAILOVER ATIVADO NO FOTOCLIC!*\n\n` +
            `• *Serviço:* \`${serviceCode}\`\n` +
            `• *Chaves promovidas para Primária:* \`${swappableKeys.join(', ')}\`\n` +
            `• *Motivo detectado:* _${errorReason.slice(0, 220)}_\n\n` +
            `✅ O sistema virou automaticamente para a *Chave Reserva* para manter o site operando sem interrupção.\n` +
            `👉 Verifique a chave antiga no Painel Admin → *Chaves & Saúde*.`;

        await sendDirectTelegramNotice(msg, [
            [{ text: '🔄 Rodar Check de Saúde Agora', callback_data: 'btn_status' }],
            [{ text: '🔑 Abrir Chaves & Saúde', url: 'https://www.fotoclic.com.br/admin#vault-health' }],
        ]);

        return { swapped: true, swappedKeys: swappableKeys };
    } catch (err) {
        console.error('[SecretsManager] Erro no auto-failover:', err.message);
        return { swapped: false, reason: err.message };
    }
}

/**
 * Monitoramento Passivo em Tempo Real:
 * Chamado pelas rotas operacionais quando uma API externa retorna erro de credencial (401/403/InvalidAccessKeyId).
 */
export async function reportRuntimeKeyFailure(serviceCode, errorMessage, keyNames = []) {
    const now = Date.now();
    const lastAlert = runtimeAlertCooldown.get(serviceCode) || 0;
    const isCoolingDown = now - lastAlert < 15 * 60_000; // 15 min de cooldown por serviço

    let failoverResult = { swapped: false };
    if (keyNames.length > 0) {
        failoverResult = await triggerAutoFailover(serviceCode, keyNames, errorMessage);
    }

    if (isCoolingDown && !failoverResult.swapped) {
        return { alerted: false, failover: failoverResult };
    }

    runtimeAlertCooldown.set(serviceCode, now);

    try {
        const supabase = getServiceSupabase();
        const catalogEntry = SERVICE_CATALOG.find((s) => s.service_code === serviceCode);
        const serviceName = catalogEntry?.service_name || serviceCode;

        // Abre incidente se não houver um aberto para este serviço
        const { data: openInc } = await supabase
            .from('service_incidents')
            .select('id, consecutive_failures')
            .eq('service_code', serviceCode)
            .eq('status', 'open')
            .order('started_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (openInc) {
            await supabase
                .from('service_incidents')
                .update({
                    consecutive_failures: (openInc.consecutive_failures || 1) + 1,
                    error_message: String(errorMessage).slice(0, 500),
                    updated_at: new Date().toISOString(),
                })
                .eq('id', openInc.id);
        } else {
            await supabase.from('service_incidents').insert({
                service_code: serviceCode,
                service_name: serviceName,
                severity: catalogEntry?.critical ? 'critical' : 'high',
                status: 'open',
                title: `Falha em tempo real detectada em ${serviceName}`,
                error_message: String(errorMessage).slice(0, 500),
                notified_telegram: true,
            });
        }

        if (!failoverResult.swapped) {
            const msg =
                `🚨 *ALERTA EM TEMPO REAL — CHAVE/SERVIÇO COM FALHA*\n\n` +
                `• *Serviço:* ${serviceName}\n` +
                `• *Erro detectado em produção:* \`${String(errorMessage).slice(0, 260)}\`\n` +
                `• *Chave Reserva:* Nenhuma reserva ativa configurada para failover automático.\n\n` +
                `👉 Acesse *Chaves & Saúde* no Admin para testar ou atualizar a credencial imediatamente (sem precisar de redeploy).`;

            await sendDirectTelegramNotice(msg, [
                [{ text: '🔄 Testar Saúde Agora', callback_data: 'btn_status' }],
                [{ text: '🔑 Abrir Chaves & Saúde', url: 'https://www.fotoclic.com.br/admin#vault-health' }],
            ]);
        }
    } catch (err) {
        console.warn('[SecretsManager] Erro ao registrar falha runtime:', err.message);
    }

    return { alerted: true, failover: failoverResult };
}

// ============================================================================
// Auditoria & Sincronização com Projetos na Vercel (Dual-Sync)
// ============================================================================
export async function auditVercelProjects() {
    const token = await getSecret('VERCEL_API_TOKEN');
    const rawProjects = await getSecret('VERCEL_PROJECT_IDS');
    const teamId = await getSecret('VERCEL_TEAM_ID');

    if (!token) {
        return {
            configured: false,
            message: 'Cadastre a chave VERCEL_API_TOKEN (e opcionalmente VERCEL_PROJECT_IDS) no Cofre para ativar a auditoria e sincronização com seus projetos na Vercel.',
            projects: [],
            drifts: [],
        };
    }

    const teamQuery = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
    const headers = { Authorization: `Bearer ${token}` };

    // Se VERCEL_PROJECT_IDS não foi especificado, lista automaticamente os projetos da conta
    let projectList = [];
    if (rawProjects) {
        const ids = rawProjects.split(',').map((s) => s.trim()).filter(Boolean);
        for (const idOrName of ids) {
            const pRes = await fetch(`https://api.vercel.com/v9/projects/${encodeURIComponent(idOrName)}${teamQuery}`, { headers });
            if (pRes.ok) {
                const pData = await pRes.json();
                projectList.push({ id: pData.id, name: pData.name, targets: pData.targets || {} });
            }
        }
    } else {
        const listRes = await fetch(`https://api.vercel.com/v9/projects${teamQuery ? `${teamQuery}&limit=10` : '?limit=10'}`, { headers });
        if (!listRes.ok) {
            const errTxt = await listRes.text();
            throw new Error(`Erro ao consultar Vercel API (${listRes.status}): ${errTxt.slice(0, 200)}`);
        }
        const listData = await listRes.json();
        projectList = (listData.projects || []).map((p) => ({
            id: p.id,
            name: p.name,
            framework: p.framework,
        }));
    }

    // Busca env vars (nomes e ambientes) de cada projeto
    const projectsWithEnvs = [];
    const trackedKeys = SERVICE_CATALOG.flatMap((s) => s.keys.map((k) => k.key_name)).filter(
        (k) => !['VERCEL_API_TOKEN', 'VERCEL_PROJECT_IDS', 'VERCEL_TEAM_ID'].includes(k)
    );

    for (const proj of projectList) {
        const envRes = await fetch(`https://api.vercel.com/v9/projects/${encodeURIComponent(proj.id)}/env${teamQuery}`, { headers });
        if (!envRes.ok) {
            projectsWithEnvs.push({ ...proj, error: `HTTP ${envRes.status}`, envNames: [] });
            continue;
        }
        const envJson = await envRes.json();
        const envs = envJson.envs || [];
        const envMap = {};
        for (const item of envs) {
            if (!envMap[item.key]) envMap[item.key] = new Set();
            (item.target || []).forEach((t) => envMap[item.key].add(t));
        }

        const missingCritical = trackedKeys.filter((k) => CRITICAL_KEY_NAMES.has(k) && !envMap[k]);
        projectsWithEnvs.push({
            ...proj,
            totalEnvCount: Object.keys(envMap).length,
            envTargets: Object.fromEntries(Object.entries(envMap).map(([k, set]) => [k, Array.from(set)])),
            missingCritical,
        });
    }

    // Detecta divergências entre projetos (ex.: chave existe no projeto 1 mas falta no projeto 2)
    const drifts = [];
    if (projectsWithEnvs.length >= 2) {
        for (const keyName of trackedKeys) {
            const presentIn = projectsWithEnvs.filter((p) => p.envTargets && p.envTargets[keyName]).map((p) => p.name);
            const missingIn = projectsWithEnvs.filter((p) => p.envTargets && !p.envTargets[keyName]).map((p) => p.name);
            if (presentIn.length > 0 && missingIn.length > 0) {
                drifts.push({
                    key_name: keyName,
                    presentIn,
                    missingIn,
                    severity: CRITICAL_KEY_NAMES.has(keyName) ? 'critical' : 'warning',
                });
            }
        }
    }

    return {
        configured: true,
        projects: projectsWithEnvs,
        drifts,
        checkedAt: new Date().toISOString(),
    };
}

export async function syncKeyToVercelProjects({ keyName, value, targetEnvironments = ['production', 'preview'], projectIds = null }) {
    const token = await getSecret('VERCEL_API_TOKEN');
    const teamId = await getSecret('VERCEL_TEAM_ID');
    const defaultProjects = await getSecret('VERCEL_PROJECT_IDS');

    if (!token) {
        throw new Error('VERCEL_API_TOKEN não configurado no Cofre.');
    }

    const teamQuery = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
    const headers = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
    };

    let targets = Array.isArray(projectIds) && projectIds.length > 0
        ? projectIds
        : defaultProjects.split(',').map((s) => s.trim()).filter(Boolean);

    if (targets.length === 0) {
        const audit = await auditVercelProjects();
        targets = (audit.projects || []).map((p) => p.id);
    }

    if (targets.length === 0) {
        throw new Error('Nenhum projeto Vercel encontrado para sincronização.');
    }

    const results = [];
    for (const projId of targets) {
        const upsertUrl = `https://api.vercel.com/v10/projects/${encodeURIComponent(projId)}/env${teamQuery ? `${teamQuery}&upsert=true` : '?upsert=true'}`;
        const res = await fetch(upsertUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                key: keyName,
                value: String(value),
                type: 'encrypted',
                target: targetEnvironments,
            }),
        });
        const body = await res.json().catch(() => ({}));
        results.push({
            projectId: projId,
            ok: res.ok,
            status: res.status,
            error: res.ok ? null : (body?.error?.message || `HTTP ${res.status}`),
        });
    }

    return results;
}
