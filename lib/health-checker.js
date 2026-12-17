import crypto from 'crypto';
import { GoogleGenerativeAI } from '@google/generative-ai';
import {
    SERVICE_CATALOG,
    getSecret,
    getServiceSupabase,
} from './secrets-manager.js';

// ============================================================================
// Utilitário de timeout seguro para probes externos
// ============================================================================
async function withTimeout(promise, timeoutMs = 10_000, label = 'Timeout') {
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} (>${timeoutMs}ms)`)), timeoutMs);
    });
    try {
        return await Promise.race([promise, timeoutPromise]);
    } finally {
        clearTimeout(timer);
    }
}

async function resolveCred(keyName, overrides = {}, defaultValue = '') {
    if (overrides && Object.prototype.hasOwnProperty.call(overrides, keyName) && overrides[keyName] !== undefined) {
        return String(overrides[keyName]).trim();
    }
    return await getSecret(keyName, { defaultValue });
}

// ============================================================================
// Probes Reais (Não-destrutivos) de cada um dos 8 serviços
// ============================================================================
export async function probeAwsS3(overrides = {}) {
    const start = Date.now();
    const accessKeyId = await resolveCred('AWS_ACCESS_KEY_ID', overrides);
    const secretAccessKey = await resolveCred('AWS_SECRET_ACCESS_KEY', overrides);
    const bucket = await resolveCred('AWS_S3_BUCKET', overrides, 'fotoclic-media-storage');
    const region = await resolveCred('AWS_REGION', overrides, 'us-east-1');

    if (!accessKeyId || !secretAccessKey) {
        return {
            service_code: 'aws_s3',
            service_name: 'AWS S3 (Armazenamento de Fotos)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'AWS_ACCESS_KEY_ID ou AWS_SECRET_ACCESS_KEY não configuradas.',
            metadata: { bucket, region },
        };
    }

    try {
        const { S3Client, HeadBucketCommand } = await import('@aws-sdk/client-s3');
        const client = new S3Client({
            region,
            requestChecksumCalculation: 'WHEN_REQUIRED',
            responseChecksumValidation: 'WHEN_REQUIRED',
            credentials: { accessKeyId, secretAccessKey },
        });
        await withTimeout(client.send(new HeadBucketCommand({ Bucket: bucket })), 10_000, 'Timeout S3');
        return {
            service_code: 'aws_s3',
            service_name: 'AWS S3 (Armazenamento de Fotos)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: `Bucket "${bucket}" (${region}) autenticado e acessível.`,
            metadata: { bucket, region },
        };
    } catch (err) {
        return {
            service_code: 'aws_s3',
            service_name: 'AWS S3 (Armazenamento de Fotos)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.name ? `${err.name}: ${err.message}` : (err?.message || 'Erro de acesso ao S3'),
            metadata: { bucket, region, code: err?.$metadata?.httpStatusCode || err?.name },
        };
    }
}

export async function probeAwsRekognition(overrides = {}) {
    const start = Date.now();
    const accessKeyId = await resolveCred('AWS_ACCESS_KEY_ID', overrides);
    const secretAccessKey = await resolveCred('AWS_SECRET_ACCESS_KEY', overrides);
    const collectionId = await resolveCred('AWS_REKOGNITION_COLLECTION_ID', overrides, 'fotoclic-faces');
    const region = await resolveCred('AWS_REGION', overrides, 'us-east-1');

    if (!accessKeyId || !secretAccessKey) {
        return {
            service_code: 'aws_rekognition',
            service_name: 'AWS Rekognition (Reconhecimento Facial)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'Credenciais AWS ausentes.',
            metadata: { collectionId, region },
        };
    }

    try {
        const { RekognitionClient, DescribeCollectionCommand } = await import('@aws-sdk/client-rekognition');
        const client = new RekognitionClient({
            region,
            credentials: { accessKeyId, secretAccessKey },
        });
        const resp = await withTimeout(
            client.send(new DescribeCollectionCommand({ CollectionId: collectionId })),
            10_000,
            'Timeout Rekognition'
        );
        return {
            service_code: 'aws_rekognition',
            service_name: 'AWS Rekognition (Reconhecimento Facial)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: `Coleção "${collectionId}" ativa com ${resp.FaceCount ?? 0} rostos indexados.`,
            metadata: {
                collectionId,
                region,
                faceCount: resp.FaceCount ?? 0,
                faceModelVersion: resp.FaceModelVersion || null,
            },
        };
    } catch (err) {
        return {
            service_code: 'aws_rekognition',
            service_name: 'AWS Rekognition (Reconhecimento Facial)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.name ? `${err.name}: ${err.message}` : (err?.message || 'Erro no AWS Rekognition'),
            metadata: { collectionId, region, code: err?.name },
        };
    }
}

export async function probeAppmax(overrides = {}) {
    const start = Date.now();
    const envName = (await resolveCred('APPMAX_ENV', overrides, 'production')) === 'production' ? 'production' : 'sandbox';
    const clientId = await resolveCred('APPMAX_CLIENT_ID', overrides);
    const clientSecret = await resolveCred('APPMAX_CLIENT_SECRET', overrides);
    const apiKey = await resolveCred('APPMAX_API_KEY', overrides);

    if (!clientId && !clientSecret && !apiKey) {
        return {
            service_code: 'appmax',
            service_name: 'Appmax (Gateway de Pagamentos v4)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'Credenciais Appmax (Client ID / Client Secret) não configuradas.',
            metadata: { environment: envName },
        };
    }

    try {
        if (clientId && clientSecret) {
            const authUrl = envName === 'production'
                ? 'https://auth.appmax.com.br/oauth2/token'
                : 'https://auth.sandboxappmax.com.br/oauth2/token';

            const params = new URLSearchParams();
            params.append('grant_type', 'client_credentials');
            params.append('client_id', clientId);
            params.append('client_secret', clientSecret);

            const res = await withTimeout(
                fetch(authUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: params.toString(),
                }),
                10_000,
                'Timeout Appmax OAuth2'
            );

            const raw = await res.text();
            let data = {};
            try { data = JSON.parse(raw); } catch { /* ignore */ }

            if (!res.ok || !data.access_token) {
                return {
                    service_code: 'appmax',
                    service_name: 'Appmax (Gateway de Pagamentos v4)',
                    status: 'down',
                    latency_ms: Date.now() - start,
                    message: `Falha OAuth2 Appmax (HTTP ${res.status}): ${data.message || data.error_description || raw.slice(0, 140)}`,
                    metadata: { environment: envName, httpStatus: res.status },
                };
            }

            return {
                service_code: 'appmax',
                service_name: 'Appmax (Gateway de Pagamentos v4)',
                status: 'healthy',
                latency_ms: Date.now() - start,
                message: `OAuth2 autenticado com sucesso (${envName.toUpperCase()}).`,
                metadata: { environment: envName, expiresIn: data.expires_in || null },
            };
        }

        // Fallback se só APPMAX_API_KEY estiver configurada
        const baseUrl = envName === 'production' ? 'https://api.appmax.com.br/v1' : 'https://api.sandboxappmax.com.br/v1';
        const res = await withTimeout(
            fetch(`${baseUrl}/order?limit=1`, {
                headers: { Authorization: `Bearer ${apiKey}` },
            }),
            10_000,
            'Timeout Appmax API Key'
        );

        if (res.status === 401 || res.status === 403) {
            return {
                service_code: 'appmax',
                service_name: 'Appmax (Gateway de Pagamentos v4)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `APPMAX_API_KEY rejeitada (HTTP ${res.status}).`,
                metadata: { environment: envName, httpStatus: res.status },
            };
        }

        return {
            service_code: 'appmax',
            service_name: 'Appmax (Gateway de Pagamentos v4)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: `API Key Appmax respondendo (${envName.toUpperCase()}).`,
            metadata: { environment: envName, mode: 'api_key' },
        };
    } catch (err) {
        return {
            service_code: 'appmax',
            service_name: 'Appmax (Gateway de Pagamentos v4)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.message || 'Erro ao conectar na Appmax',
            metadata: { environment: envName },
        };
    }
}

export async function probeLocaweb(overrides = {}) {
    const start = Date.now();
    const token = await resolveCred('LOCAWEB_SMTP_TOKEN', overrides);

    if (!token) {
        return {
            service_code: 'locaweb',
            service_name: 'Locaweb SMTP (E-mails Transacionais)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'LOCAWEB_SMTP_TOKEN não configurado.',
            metadata: {},
        };
    }

    try {
        // Consulta não-destrutiva de listagem de mensagens do dia para validar o x-auth-token sem disparar e-mails
        const todayStr = new Date().toISOString().slice(0, 10);
        const res = await withTimeout(
            fetch(`https://api.smtplw.com.br/v1/messages?start_date=${todayStr}&end_date=${todayStr}&per_page=1&status=all`, {
                method: 'GET',
                headers: {
                    'x-auth-token': token,
                    Accept: 'application/json',
                },
            }),
            10_000,
            'Timeout Locaweb SMTP'
        );

        if (res.status === 401 || res.status === 403) {
            return {
                service_code: 'locaweb',
                service_name: 'Locaweb SMTP (E-mails Transacionais)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `Token Locaweb inválido ou revogado (HTTP ${res.status}).`,
                metadata: { httpStatus: res.status },
            };
        }

        if (!res.ok) {
            const txt = await res.text().catch(() => '');
            return {
                service_code: 'locaweb',
                service_name: 'Locaweb SMTP (E-mails Transacionais)',
                status: res.status >= 500 ? 'degraded' : 'down',
                latency_ms: Date.now() - start,
                message: `Locaweb retornou HTTP ${res.status}: ${txt.slice(0, 140)}`,
                metadata: { httpStatus: res.status },
            };
        }

        const data = await res.json().catch(() => ({}));
        const total = data?.meta?.total_count ?? data?.total ?? null;
        return {
            service_code: 'locaweb',
            service_name: 'Locaweb SMTP (E-mails Transacionais)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: total !== null
                ? `Token autenticado na Locaweb SMTP (${total} mensagens registradas).`
                : 'Token autenticado e API Locaweb SMTP respondendo.',
            metadata: { httpStatus: res.status, totalMessages: total },
        };
    } catch (err) {
        return {
            service_code: 'locaweb',
            service_name: 'Locaweb SMTP (E-mails Transacionais)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.message || 'Erro de conexão com Locaweb SMTP',
            metadata: {},
        };
    }
}

export async function probeSupabase() {
    const start = Date.now();
    try {
        const supabase = getServiceSupabase();
        const [{ count: eventsCount, error: dbErr }, { data: buckets, error: storageErr }] = await withTimeout(
            Promise.all([
                supabase.from('events').select('id', { count: 'exact', head: true }),
                supabase.storage.listBuckets(),
            ]),
            10_000,
            'Timeout Supabase'
        );

        if (dbErr) {
            return {
                service_code: 'supabase',
                service_name: 'Supabase (Banco, Auth & Storage)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `Erro no banco Supabase: ${dbErr.message}`,
                metadata: {},
            };
        }

        const bucketNames = (buckets || []).map((b) => b.name);
        const hasOriginals = bucketNames.includes('photos-original');
        const hasPreviews = bucketNames.includes('photos-preview');

        if (storageErr || !hasOriginals || !hasPreviews) {
            return {
                service_code: 'supabase',
                service_name: 'Supabase (Banco, Auth & Storage)',
                status: 'degraded',
                latency_ms: Date.now() - start,
                message: storageErr
                    ? `Banco OK, mas erro no Storage: ${storageErr.message}`
                    : `Banco OK (${eventsCount ?? 0} eventos), mas buckets esperados ausentes.`,
                metadata: { eventsCount, bucketNames },
            };
        }

        return {
            service_code: 'supabase',
            service_name: 'Supabase (Banco, Auth & Storage)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: `DB conectado (${eventsCount ?? 0} eventos) e Storage operacional.`,
            metadata: { eventsCount: eventsCount ?? 0, buckets: bucketNames.length },
        };
    } catch (err) {
        return {
            service_code: 'supabase',
            service_name: 'Supabase (Banco, Auth & Storage)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.message || 'Erro crítico ao conectar no Supabase',
            metadata: {},
        };
    }
}

export async function probeCloudflareStream(overrides = {}) {
    const start = Date.now();
    const accountId = await resolveCred('CLOUDFLARE_ACCOUNT_ID', overrides);
    const apiToken = await resolveCred('CLOUDFLARE_API_TOKEN', overrides);

    if (!accountId || !apiToken) {
        return {
            service_code: 'cloudflare_stream',
            service_name: 'Cloudflare Stream (Vídeos)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'CLOUDFLARE_ACCOUNT_ID ou CLOUDFLARE_API_TOKEN não configurados.',
            metadata: {},
        };
    }

    try {
        const res = await withTimeout(
            fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/stream?limit=1`, {
                method: 'GET',
                headers: { Authorization: `Bearer ${apiToken}` },
            }),
            10_000,
            'Timeout Cloudflare Stream'
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
            const errMsg = data?.errors?.[0]?.message || `HTTP ${res.status}`;
            return {
                service_code: 'cloudflare_stream',
                service_name: 'Cloudflare Stream (Vídeos)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `Cloudflare rejeitou a credencial: ${errMsg}`,
                metadata: { httpStatus: res.status },
            };
        }
        return {
            service_code: 'cloudflare_stream',
            service_name: 'Cloudflare Stream (Vídeos)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: `Token Cloudflare Stream validado (${data.total ?? (data.result?.length || 0)} vídeos na conta).`,
            metadata: { totalVideos: data.total ?? null },
        };
    } catch (err) {
        return {
            service_code: 'cloudflare_stream',
            service_name: 'Cloudflare Stream (Vídeos)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.message || 'Erro ao acessar Cloudflare Stream',
            metadata: {},
        };
    }
}

export async function probeTelegram(overrides = {}) {
    const start = Date.now();
    const token = await resolveCred('TELEGRAM_BOT_TOKEN', overrides);
    const chatId = await resolveCred('TELEGRAM_CHAT_ID', overrides);

    if (!token) {
        return {
            service_code: 'telegram',
            service_name: 'Telegram Bot (Alertas & ChatOps)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'TELEGRAM_BOT_TOKEN não configurado.',
            metadata: {},
        };
    }

    try {
        const [meRes, hookRes] = await withTimeout(
            Promise.all([
                fetch(`https://api.telegram.org/bot${token}/getMe`),
                fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`),
            ]),
            10_000,
            'Timeout Telegram API'
        );

        const me = await meRes.json().catch(() => ({}));
        const hook = await hookRes.json().catch(() => ({}));

        if (!me.ok) {
            return {
                service_code: 'telegram',
                service_name: 'Telegram Bot (Alertas & ChatOps)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `Token do bot inválido: ${me.description || 'Unauthorized'}`,
                metadata: {},
            };
        }

        const hookError = hook?.result?.last_error_message || null;
        if (!chatId) {
            return {
                service_code: 'telegram',
                service_name: 'Telegram Bot (Alertas & ChatOps)',
                status: 'degraded',
                latency_ms: Date.now() - start,
                message: `Bot @${me.result.username} ativo, mas TELEGRAM_CHAT_ID está ausente.`,
                metadata: { username: me.result.username, webhookUrl: hook?.result?.url || null },
            };
        }

        return {
            service_code: 'telegram',
            service_name: 'Telegram Bot (Alertas & ChatOps)',
            status: hookError ? 'degraded' : 'healthy',
            latency_ms: Date.now() - start,
            message: hookError
                ? `Bot @${me.result.username} OK, mas webhook reportou erro recente: ${hookError}`
                : `Bot @${me.result.username} conectado e pronto para alertas.`,
            metadata: {
                username: me.result.username,
                webhookUrl: hook?.result?.url || null,
                pendingUpdates: hook?.result?.pending_update_count || 0,
            },
        };
    } catch (err) {
        return {
            service_code: 'telegram',
            service_name: 'Telegram Bot (Alertas & ChatOps)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.message || 'Erro de conexão com Telegram API',
            metadata: {},
        };
    }
}

export async function probeGemini(overrides = {}) {
    const start = Date.now();
    const apiKey = (await resolveCred('GEMINI_API_KEY', overrides)) || (await resolveCred('GOOGLE_AI_KEY', overrides));

    if (!apiKey) {
        return {
            service_code: 'gemini',
            service_name: 'Google Gemini (Sentinel AI)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'GEMINI_API_KEY não configurada.',
            metadata: {},
        };
    }

    try {
        // Listagem de modelos tem custo ZERO de tokens e valida a API Key com precisão
        const res = await withTimeout(
            fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(apiKey)}`),
            10_000,
            'Timeout Gemini API'
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            return {
                service_code: 'gemini',
                service_name: 'Google Gemini (Sentinel AI)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `Chave Gemini rejeitada (HTTP ${res.status}): ${data?.error?.message || res.statusText}`,
                metadata: { httpStatus: res.status },
            };
        }
        return {
            service_code: 'gemini',
            service_name: 'Google Gemini (Sentinel AI)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: 'Chave Gemini API validada (0 tokens consumidos no teste).',
            metadata: { modelsAvailable: Array.isArray(data.models) ? data.models.length : 0 },
        };
    } catch (err) {
        return {
            service_code: 'gemini',
            service_name: 'Google Gemini (Sentinel AI)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.message || 'Erro ao validar chave Gemini',
            metadata: {},
        };
    }
}

export async function probeClicFast(overrides = {}) {
    const start = Date.now();
    const healthUrl = await resolveCred(
        'CLICFAST_HEALTH_URL',
        overrides,
        'http://184.197.88.152:8080/health'
    );

    if (!healthUrl) {
        return {
            service_code: 'clicfast',
            service_name: 'ClicFast (FTP Direto da Câmera)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'CLICFAST_HEALTH_URL não configurada.',
            metadata: {},
        };
    }

    try {
        const res = await withTimeout(
            fetch(healthUrl, { method: 'GET', headers: { Accept: 'application/json' } }),
            8_000,
            'Timeout ClicFast EC2'
        );
        const raw = await res.text();
        let data = {};
        try { data = JSON.parse(raw); } catch { /* ignore */ }

        if (!res.ok || data.ok !== true) {
            return {
                service_code: 'clicfast',
                service_name: 'ClicFast (FTP Direto da Câmera)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `Servidor ClicFast retornou falha (HTTP ${res.status}): ${raw.slice(0, 120)}`,
                metadata: { healthUrl, httpStatus: res.status },
            };
        }

        const uptimeSec = Number(data.uptimeSec || 0);
        const hours = Math.floor(uptimeSec / 3600);
        const mins = Math.floor((uptimeSec % 3600) / 60);
        const uptimeLabel = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
        const tlsLabel = data.tlsEnabled ? 'FTPS/TLS ativo' : 'FTP simples';

        return {
            service_code: 'clicfast',
            service_name: 'ClicFast (FTP Direto da Câmera)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: `Servidor EC2 online (porta ${data.ftpPort || 21}, ${tlsLabel}, uptime ${uptimeLabel}, fila: ${data.queuedJobs ?? 0}).`,
            metadata: {
                healthUrl,
                ftpPort: data.ftpPort || 21,
                pasvUrl: data.pasvUrl || null,
                tlsEnabled: Boolean(data.tlsEnabled),
                uptimeSec,
                activeJobs: data.activeJobs ?? 0,
                queuedJobs: data.queuedJobs ?? 0,
            },
        };
    } catch (err) {
        return {
            service_code: 'clicfast',
            service_name: 'ClicFast (FTP Direto da Câmera)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: `Servidor ClicFast inacessível (${healthUrl}): ${err?.message || 'Erro de conexão'}`,
            metadata: { healthUrl },
        };
    }
}

export async function probeVercel(overrides = {}) {
    const start = Date.now();
    const token = await resolveCred('VERCEL_API_TOKEN', overrides);
    if (!token) {
        return {
            service_code: 'vercel',
            service_name: 'Vercel (Sync & Auditoria de Projetos)',
            status: 'unconfigured',
            latency_ms: Date.now() - start,
            message: 'VERCEL_API_TOKEN não configurado (opcional para Dual-Sync).',
            metadata: {},
        };
    }
    try {
        const res = await withTimeout(
            fetch('https://api.vercel.com/v2/user', {
                headers: { Authorization: `Bearer ${token}` },
            }),
            10_000,
            'Timeout Vercel API'
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            return {
                service_code: 'vercel',
                service_name: 'Vercel (Sync & Auditoria de Projetos)',
                status: 'down',
                latency_ms: Date.now() - start,
                message: `Token Vercel inválido (HTTP ${res.status}): ${data?.error?.message || res.statusText}`,
                metadata: {},
            };
        }
        return {
            service_code: 'vercel',
            service_name: 'Vercel (Sync & Auditoria de Projetos)',
            status: 'healthy',
            latency_ms: Date.now() - start,
            message: `Conectado à conta Vercel (${data?.user?.username || data?.user?.email || 'OK'}).`,
            metadata: { username: data?.user?.username || null },
        };
    } catch (err) {
        return {
            service_code: 'vercel',
            service_name: 'Vercel (Sync & Auditoria de Projetos)',
            status: 'down',
            latency_ms: Date.now() - start,
            message: err?.message || 'Erro ao conectar na Vercel API',
            metadata: {},
        };
    }
}

/**
 * Dry-Run para testar uma chave específica ANTES de salvá-la no Cofre
 */
export async function testCredentialDryRun({ serviceCode, keyName, value, extraOverrides = {} }) {
    const overrides = { ...extraOverrides, [keyName]: value };
    const code = (serviceCode || '').toLowerCase();

    if (code === 'aws_s3' || keyName === 'AWS_ACCESS_KEY_ID' || keyName === 'AWS_SECRET_ACCESS_KEY' || keyName === 'AWS_S3_BUCKET' || keyName === 'AWS_REGION') {
        const s3Res = await probeAwsS3(overrides);
        if (s3Res.status !== 'healthy') return s3Res;
        const rekRes = await probeAwsRekognition(overrides);
        if (rekRes.status === 'healthy') {
            return {
                ...s3Res,
                message: `S3 OK e Rekognition OK (${rekRes.metadata?.faceCount ?? 0} rostos).`,
            };
        }
        return {
            ...s3Res,
            status: 'degraded',
            message: `S3 OK, mas atenção no Rekognition: ${rekRes.message}`,
        };
    }
    if (code === 'aws_rekognition' || keyName === 'AWS_REKOGNITION_COLLECTION_ID') {
        return await probeAwsRekognition(overrides);
    }
    if (code === 'appmax' || keyName.startsWith('APPMAX_')) {
        return await probeAppmax(overrides);
    }
    if (code === 'locaweb' || keyName === 'LOCAWEB_SMTP_TOKEN') {
        return await probeLocaweb(overrides);
    }
    if (code === 'cloudflare_stream' || keyName.startsWith('CLOUDFLARE_')) {
        return await probeCloudflareStream(overrides);
    }
    if (code === 'telegram' || keyName.startsWith('TELEGRAM_')) {
        return await probeTelegram(overrides);
    }
    if (code === 'gemini' || keyName === 'GEMINI_API_KEY' || keyName === 'GOOGLE_AI_KEY') {
        return await probeGemini(overrides);
    }
    if (code === 'vercel' || keyName.startsWith('VERCEL_')) {
        return await probeVercel(overrides);
    }
    if (code === 'clicfast' || keyName.startsWith('CLICFAST_')) {
        return await probeClicFast(overrides);
    }
    if (code === 'supabase') {
        return await probeSupabase();
    }

    // Serviço customizado: valida formato básico
    const trimmed = String(value || '').trim();
    if (trimmed.length < 4) {
        return {
            service_code: code || 'custom',
            service_name: serviceCode || 'Serviço Customizado',
            status: 'down',
            latency_ms: 1,
            message: 'Valor da chave muito curto (mínimo 4 caracteres).',
            metadata: {},
        };
    }
    return {
        service_code: code || 'custom',
        service_name: serviceCode || 'Serviço Customizado',
        status: 'healthy',
        latency_ms: 1,
        message: 'Formato da credencial customizada válido e pronto para criptografia AES-256-GCM.',
        metadata: { length: trimmed.length },
    };
}

// ============================================================================
// Diagnóstico Sentinel AI (Gemini) para falhas de serviço
// ============================================================================
async function diagnoseServiceFailure(result) {
    const catalog = SERVICE_CATALOG.find((s) => s.service_code === result.service_code);
    const fallbackDiagnosis = `O serviço ${result.service_name} retornou falha na verificação: ${result.message}`;
    const fallbackRemediation = catalog?.consoleUrl
        ? `Acesse ${catalog.consoleUrl}, gere ou valide a credencial e atualize-a direto na aba Chaves & Saúde (sem redeploy).`
        : 'Revise a credencial na aba Chaves & Saúde e execute um novo teste.';

    try {
        const geminiKey = (await getSecret('GEMINI_API_KEY')) || (await getSecret('GOOGLE_AI_KEY'));
        if (!geminiKey || result.service_code === 'gemini') {
            return { diagnosis: fallbackDiagnosis, remediation: fallbackRemediation };
        }
        const genAI = new GoogleGenerativeAI(geminiKey);
        const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
        const prompt = `Você é o SRE Sentinel AI do FotoClic. Um serviço externo falhou no health check.
Serviço: ${result.service_name} (${result.service_code})
Erro retornado: ${result.message}
Console oficial: ${catalog?.consoleUrl || 'Painel do provedor'}

Responda APENAS JSON válido em português do Brasil (máximo 2 frases por campo):
{"diagnosis": "causa provável clara para o administrador", "remediation": "passo a passo direto para resolver"}`;

        const aiResp = await withTimeout(model.generateContent(prompt), 8_000, 'Timeout Gemini Diagnosis');
        const txt = aiResp.response.text().replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(txt);
        return {
            diagnosis: parsed.diagnosis || fallbackDiagnosis,
            remediation: parsed.remediation || fallbackRemediation,
        };
    } catch {
        return { diagnosis: fallbackDiagnosis, remediation: fallbackRemediation };
    }
}

// ============================================================================
// Orquestrador Completo de Health Check (com regra anti-alarme-falso)
// ============================================================================
export async function runAllHealthChecks({ triggerType = 'manual', retryOnFailure = false, notifyTelegram = false } = {}) {
    const runId = crypto.randomUUID();
    const probes = [
        { code: 'aws_s3', fn: () => probeAwsS3() },
        { code: 'aws_rekognition', fn: () => probeAwsRekognition() },
        { code: 'appmax', fn: () => probeAppmax() },
        { code: 'locaweb', fn: () => probeLocaweb() },
        { code: 'supabase', fn: () => probeSupabase() },
        { code: 'cloudflare_stream', fn: () => probeCloudflareStream() },
        { code: 'telegram', fn: () => probeTelegram() },
        { code: 'gemini', fn: () => probeGemini() },
        { code: 'clicfast', fn: () => probeClicFast() },
    ];

    let results = await Promise.all(probes.map((p) => p.fn()));

    // Regra anti-alarme-falso: em checks agendados, re-testa 1x após 2.5s se algum serviço deu 'down'
    if (retryOnFailure) {
        const downIndices = results
            .map((r, i) => (r.status === 'down' ? i : -1))
            .filter((i) => i >= 0);

        if (downIndices.length > 0) {
            await new Promise((resolve) => setTimeout(resolve, 2500));
            const retested = await Promise.all(downIndices.map((idx) => probes[idx].fn()));
            downIndices.forEach((idx, j) => {
                results[idx] = retested[j];
            });
        }
    }

    // Diagnóstico IA somente para serviços efetivamente fora do ar
    const enriched = await Promise.all(
        results.map(async (r) => {
            if (r.status === 'down') {
                const ai = await diagnoseServiceFailure(r);
                return { ...r, ai_diagnosis: ai.diagnosis, ai_remediation: ai.remediation };
            }
            return { ...r, ai_diagnosis: null, ai_remediation: null };
        })
    );

    const supabase = getServiceSupabase();
    const nowIso = new Date().toISOString();

    // Persiste histórico na tabela service_health_checks
    const insertRows = enriched.map((r) => ({
        run_id: runId,
        trigger_type: triggerType,
        service_code: r.service_code,
        service_name: r.service_name,
        status: r.status,
        latency_ms: r.latency_ms,
        message: r.message,
        ai_diagnosis: r.ai_diagnosis,
        ai_remediation: r.ai_remediation,
        metadata: r.metadata || {},
        checked_at: nowIso,
    }));

    try {
        await supabase.from('service_health_checks').insert(insertRows);
    } catch { /* ignore history persistence errors */ }

    // Atualiza ciclo de vida de incidentes (abre novos ou resolve recuperados)
    const newlyOpenedIncidents = [];
    const newlyResolvedIncidents = [];

    for (const r of enriched) {
        const catalog = SERVICE_CATALOG.find((s) => s.service_code === r.service_code);
        const { data: openInc } = await supabase
            .from('service_incidents')
            .select('*')
            .eq('service_code', r.service_code)
            .eq('status', 'open')
            .order('started_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (r.status === 'down') {
            if (openInc) {
                await supabase
                    .from('service_incidents')
                    .update({
                        consecutive_failures: (openInc.consecutive_failures || 1) + 1,
                        error_message: r.message,
                        ai_diagnosis: r.ai_diagnosis,
                        ai_remediation: r.ai_remediation,
                        updated_at: nowIso,
                    })
                    .eq('id', openInc.id);
                newlyOpenedIncidents.push({ ...r, isRecurring: true });
            } else {
                await supabase.from('service_incidents').insert({
                    service_code: r.service_code,
                    service_name: r.service_name,
                    severity: catalog?.critical ? 'critical' : 'high',
                    status: 'open',
                    title: `${r.service_name} indisponível`,
                    error_message: r.message,
                    ai_diagnosis: r.ai_diagnosis,
                    ai_remediation: r.ai_remediation,
                    consecutive_failures: 1,
                    notified_telegram: notifyTelegram,
                    started_at: nowIso,
                    updated_at: nowIso,
                });
                newlyOpenedIncidents.push({ ...r, isRecurring: false });
            }
        } else if (r.status === 'healthy' && openInc) {
            await supabase
                .from('service_incidents')
                .update({
                    status: 'resolved',
                    resolved_at: nowIso,
                    updated_at: nowIso,
                })
                .eq('id', openInc.id);
            newlyResolvedIncidents.push(r);
        }
    }

    // Verifica chaves próximas do vencimento (<= 15 dias)
    const expiringSoon = [];
    try {
        const limitDate = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString();
        const { data: expRows } = await supabase
            .from('service_credentials')
            .select('id, service_name, key_name, label, expires_at')
            .eq('is_active', true)
            .not('expires_at', 'is', null)
            .lte('expires_at', limitDate);

        for (const row of expRows || []) {
            const daysLeft = Math.ceil((new Date(row.expires_at).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
            expiringSoon.push({ ...row, daysLeft });
        }
    } catch { /* ignore */ }

    // Notificação Telegram em execuções agendadas (12:00 / 18:00 BRT)
    if (notifyTelegram) {
        const hasProblems = newlyOpenedIncidents.length > 0 || expiringSoon.length > 0;
        const hasRecoveries = newlyResolvedIncidents.length > 0;

        if (hasProblems || hasRecoveries) {
            const text = formatHealthReportForTelegram({
                results: enriched,
                expiringSoon,
                recovered: newlyResolvedIncidents,
                title: hasProblems
                    ? '🚨 *ALERTA DE SAÚDE — CENTRAL FOTOCLIC*'
                    : '✅ *SERVIÇO RECUPERADO — CENTRAL FOTOCLIC*',
            });
            await sendTelegramHealthReport(text);
        }
    }

    const summary = {
        total: enriched.length,
        healthy: enriched.filter((r) => r.status === 'healthy').length,
        degraded: enriched.filter((r) => r.status === 'degraded').length,
        down: enriched.filter((r) => r.status === 'down').length,
        unconfigured: enriched.filter((r) => r.status === 'unconfigured').length,
    };

    return {
        runId,
        triggerType,
        checkedAt: nowIso,
        summary,
        results: enriched,
        expiringSoon,
        newlyOpenedIncidents: newlyOpenedIncidents.length,
        newlyResolvedIncidents: newlyResolvedIncidents.length,
    };
}

export function formatHealthReportForTelegram({ results = [], expiringSoon = [], recovered = [], title = '🏥 *SAÚDE EM TEMPO REAL — FOTOCLIC*' }) {
    const nowBr = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const icon = (st) => {
        if (st === 'healthy') return '🟢';
        if (st === 'degraded') return '🟡';
        if (st === 'down') return '🔴';
        return '⚪';
    };

    let msg = `${title}\n🕒 _${nowBr} (Brasília)_\n\n`;
    for (const r of results) {
        const latency = r.latency_ms != null ? ` (${r.latency_ms}ms)` : '';
        msg += `${icon(r.status)} *${r.service_name}*${latency}\n`;
        if (r.status === 'down' || r.status === 'degraded') {
            msg += `   ↳ _${String(r.message || '').slice(0, 140)}_\n`;
            if (r.ai_remediation) {
                msg += `   💡 *Ação:* ${String(r.ai_remediation).slice(0, 180)}\n`;
            }
        }
    }

    if (recovered.length > 0) {
        msg += `\n🎉 *Recuperados agora:* ${recovered.map((r) => r.service_name).join(', ')}\n`;
    }

    if (expiringSoon.length > 0) {
        msg += `\n⏳ *Chaves próximas da validade/rotação:*\n`;
        for (const e of expiringSoon) {
            const label = e.daysLeft <= 0 ? 'VENCIDA!' : `vence em ${e.daysLeft}d`;
            msg += `• \`${e.key_name}\` (${label})\n`;
        }
    }

    const healthyCount = results.filter((r) => r.status === 'healthy').length;
    msg += `\n📊 *Resumo:* ${healthyCount}/${results.length} serviços saudáveis.`;
    return msg;
}

export async function sendTelegramHealthReport(text) {
    try {
        const token = await getSecret('TELEGRAM_BOT_TOKEN');
        const chatId = await getSecret('TELEGRAM_CHAT_ID');
        const groupId = await getSecret('TELEGRAM_GROUP_ID');
        if (!token) return false;
        const recipients = Array.from(new Set([groupId, chatId].filter(Boolean)));
        if (recipients.length === 0) return false;

        const buttons = [
            [{ text: '🔄 Testar Tudo Agora', callback_data: 'btn_status' }],
            [{ text: '🔑 Abrir Chaves & Saúde no Admin', url: 'https://www.fotoclic.com.br/admin#vault-health' }],
        ];

        for (const cid of recipients) {
            await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chat_id: cid,
                    text,
                    parse_mode: 'Markdown',
                    reply_markup: { inline_keyboard: buttons },
                }),
            });
        }
        return true;
    } catch (err) {
        console.warn('[HealthChecker] Erro ao enviar relatório Telegram:', err.message);
        return false;
    }
}
