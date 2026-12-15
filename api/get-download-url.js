import { createClient } from '@supabase/supabase-js';
import appmax from '../lib/appmax-client.js';
import { sendSaleNotifications } from '../lib/sale-notifications.js';
import { getSecrets, reportRuntimeKeyFailure } from '../lib/secrets-manager.js';

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Credentials', true);
    const origin = req.headers.origin;
    const allowedOrigins = [
        'https://www.fotoclic.com.br',
        'https://fotoclic.com.br',
        'http://localhost:5173',
        'http://localhost:3000'
    ];
    if (origin && (allowedOrigins.includes(origin) || origin.endsWith('.vercel.app'))) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    } else {
        res.setHeader('Access-Control-Allow-Origin', 'https://www.fotoclic.com.br');
    }
    res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' });

    // --- Validar env ---
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceKey  = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceKey) {
        console.error('[DownloadURL] Credenciais Supabase ausentes.');
        return res.status(500).json({ error: 'Erro de configuração do servidor.' });
    }

    try {
        const { photoId, action, orderToken } = req.body || {};

        // Rota pública protegida por token criptográfico (/pedido/:token) — Lista fotos do pedido pago sem precisar de login
        if (action === 'get-order-by-token' || req.query.action === 'get-order-by-token') {
            const tokenStr = String(orderToken || req.query.orderToken || '').trim();
            if (!tokenStr || tokenStr.length < 32) {
                return res.status(400).json({ error: 'Link de pedido inválido.' });
            }

            const adminClient = createClient(supabaseUrl, serviceKey);
            const { data: billing } = await adminClient
                .from('abacate_pay_billings')
                .select('*')
                .eq('access_token', tokenStr)
                .maybeSingle();

            if (!billing) {
                return res.status(404).json({ error: 'Pedido não encontrado ou link expirado.' });
            }

            if (billing.access_token_expires_at && new Date(billing.access_token_expires_at).getTime() < Date.now()) {
                return res.status(410).json({ error: 'Este link de download expirou. Acesse Minhas Compras com seu e-mail para baixar novamente.' });
            }

            let isPaid = String(billing.status || '').toUpperCase() === 'PAID';
            if (!isPaid && billing.billing_id) {
                const { data: paidSale } = await adminClient
                    .from('sales')
                    .select('id')
                    .eq('billing_id', String(billing.billing_id))
                    .neq('status', 'refunded')
                    .limit(1);
                if (paidSale && paidSale.length > 0) {
                    isPaid = true;
                    await adminClient
                        .from('abacate_pay_billings')
                        .update({ status: 'PAID', updated_at: new Date().toISOString() })
                        .eq('billing_id', String(billing.billing_id));
                }
            }
            const rawIds = Array.isArray(billing.items) && billing.items.length > 0
                ? billing.items
                : (billing.metadata?.photoIds || billing.metadata?.cartIds || []);

            let photosList = [];
            if (isPaid && rawIds.length > 0) {
                const { data: dbPhotos } = await adminClient
                    .from('photos')
                    .select('id, title, file_url, preview_url, thumb_url, resolution, price, media_type, video_uid, photographer_id')
                    .in('id', rawIds);

                const photogIds = [...new Set((dbPhotos || []).map((p) => p.photographer_id).filter(Boolean))];
                const photogMap = {};
                if (photogIds.length > 0) {
                    const { data: phRows } = await adminClient.from('users').select('id, name').in('id', photogIds);
                    (phRows || []).forEach((u) => { photogMap[u.id] = u.name; });
                }

                // Gera URL assinada limpa (SEM marca d'água) para preview das fotos já pagas
                const awsSecrets = await getSecrets(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_S3_BUCKET', 'AWS_REGION']);
                const s3Bucket = awsSecrets.AWS_S3_BUCKET || 'fotoclic-media-storage';
                const s3Region = awsSecrets.AWS_REGION || 'us-east-1';
                let s3Client = null;
                let S3Commands = null;
                if (awsSecrets.AWS_ACCESS_KEY_ID && awsSecrets.AWS_SECRET_ACCESS_KEY) {
                    try {
                        const s3Mod = await import('@aws-sdk/client-s3');
                        const presigner = await import('@aws-sdk/s3-request-presigner');
                        s3Client = new s3Mod.S3Client({
                            region: s3Region,
                            credentials: {
                                accessKeyId: awsSecrets.AWS_ACCESS_KEY_ID,
                                secretAccessKey: awsSecrets.AWS_SECRET_ACCESS_KEY,
                            },
                        });
                        S3Commands = {
                            HeadObjectCommand: s3Mod.HeadObjectCommand,
                            GetObjectCommand: s3Mod.GetObjectCommand,
                            getSignedUrl: presigner.getSignedUrl,
                        };
                    } catch { /* fallback to Supabase/preview */ }
                }

                const signCleanOriginal = async (photoRow) => {
                    if (!photoRow?.file_url || photoRow.media_type === 'video') return null;

                    if (s3Client && S3Commands) {
                        const rawKey = photoRow.file_url.replace(/^https?:\/\/[^\/]+\//, '').replace(/^s3:\/\/[^\/]+\//, '');
                        const candidates = rawKey.startsWith('originals/')
                            ? [rawKey, rawKey.replace(/^originals\//, '')]
                            : ['originals/' + rawKey, rawKey];
                        for (const key of candidates) {
                            try {
                                await s3Client.send(new S3Commands.HeadObjectCommand({ Bucket: s3Bucket, Key: key }));
                                const cmd = new S3Commands.GetObjectCommand({ Bucket: s3Bucket, Key: key });
                                return await S3Commands.getSignedUrl(s3Client, cmd, { expiresIn: 3600 });
                            } catch { /* try next candidate */ }
                        }
                    }

                    try {
                        const { data: signedData } = await adminClient.storage
                            .from('photos-original')
                            .createSignedUrl(photoRow.file_url, 3600);
                        if (signedData?.signedUrl) return signedData.signedUrl;
                    } catch { /* ignore */ }

                    return null;
                };

                photosList = await Promise.all(
                    (dbPhotos || []).map(async (p) => {
                        const cleanUrl = await signCleanOriginal(p);
                        return {
                            id: p.id,
                            title: p.title,
                            clean_url: cleanUrl,
                            preview_url: p.preview_url,
                            thumb_url: p.thumb_url,
                            resolution: p.resolution,
                            price: p.price,
                            media_type: p.media_type,
                            photographer_name: photogMap[p.photographer_id] || 'Fotógrafo FotoClic',
                        };
                    })
                );
            }

            return res.status(200).json({
                orderId: billing.billing_id,
                status: billing.status,
                paid: isPaid,
                customerName: billing.customer_name || 'Cliente',
                customerEmail: billing.customer_email || '',
                paymentMethod: billing.payment_method || 'PIX',
                total: billing.metadata?.total || (Number(billing.amount || 0) / 100),
                paidAt: billing.updated_at || billing.created_at,
                canSetPassword: Boolean(billing.metadata?.allowPasswordSetup),
                photos: photosList,
            });
        }

        // Rota para geração de Presigned Upload URLs do S3 (Flash Upload)
        if (action === 'getUploadUrl' || action === 's3-upload-url' || req.query.action === 'getUploadUrl') {
            const { fileName, fileType, folder = 'previews', photographerId, eventId } = req.body || {};
            if (!fileName || !photographerId || !eventId) {
                return res.status(400).json({ error: 'Parâmetros obrigatórios ausentes (fileName, photographerId, eventId).' });
            }
            const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
            const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
            const awsSecrets = await getSecrets(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_S3_BUCKET', 'AWS_REGION']);
            const BUCKET_NAME = awsSecrets.AWS_S3_BUCKET || 'fotoclic-media-storage';
            const REGION = awsSecrets.AWS_REGION || 'us-east-1';

            const s3Client = new S3Client({
                region: REGION,
                requestChecksumCalculation: 'WHEN_REQUIRED',
                responseChecksumValidation: 'WHEN_REQUIRED',
                credentials: {
                    accessKeyId: awsSecrets.AWS_ACCESS_KEY_ID,
                    secretAccessKey: awsSecrets.AWS_SECRET_ACCESS_KEY,
                },
            });

            const cleanPhotographerId = String(photographerId).replace(/[^a-zA-Z0-9_-]/g, '');
            const cleanEventId = String(eventId).replace(/[^a-zA-Z0-9_-]/g, '');
            const cleanFileName = String(fileName).replace(/[^a-zA-Z0-9._-]/g, '');

            const key = `${folder}/${cleanPhotographerId}/${cleanEventId}/${cleanFileName}`;

            const putCommand = new PutObjectCommand({
                Bucket: BUCKET_NAME,
                Key: key,
                ContentType: fileType || 'image/jpeg',
            });

            const uploadUrl = await getSignedUrl(s3Client, putCommand, { expiresIn: 900 });
            const publicUrl = `https://${BUCKET_NAME}.s3.${REGION}.amazonaws.com/${key}`;

            return res.status(200).json({
                uploadUrl,
                publicUrl,
                s3Key: key,
                bucket: BUCKET_NAME,
                region: REGION
            });
        }

        // --- Extrair JWT do usuário autenticado OU validar orderToken para download sem senha ---
        const authHeader = req.headers.authorization || '';
        const userJwt = authHeader.replace('Bearer ', '').trim();
        const hasOrderToken = typeof orderToken === 'string' && orderToken.trim().length >= 32;

        if (!userJwt && !hasOrderToken) {
            return res.status(401).json({ error: 'Não autenticado.' });
        }

        // Rota para buscar compras do usuário autenticado com fotos e fotógrafos
        if (action === 'get-purchases' || req.query.action === 'get-purchases') {
            if (!userJwt) return res.status(401).json({ error: 'Não autenticado.' });
            return await handleGetPurchases(req, res, userJwt, supabaseUrl, serviceKey);
        }

        // Rota para sincronização de compras pendentes (Consolidado de sync-purchases.js)
        if (action === 'sync-purchases' || req.query.action === 'sync-purchases' || !photoId) {
            if (!userJwt) return res.status(401).json({ error: 'Não autenticado.' });
            return await handleSyncPurchases(req, res, userJwt, supabaseUrl, serviceKey);
        }

        // Validar UUID
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!photoId || !uuidRegex.test(photoId)) {
            return res.status(400).json({ error: 'ID de foto inválido.' });
        }

        // Cliente com service role (para gerar signed URL)
        const adminClient = createClient(supabaseUrl, serviceKey);

        let userId = null;
        let authorizedByToken = false;

        if (hasOrderToken) {
            const { data: tokenBilling } = await adminClient
                .from('abacate_pay_billings')
                .select('billing_id, user_id, status, items, metadata, access_token_expires_at')
                .eq('access_token', orderToken.trim())
                .maybeSingle();

            let isPaidToken = Boolean(tokenBilling && String(tokenBilling.status || '').toUpperCase() === 'PAID');
            if (!isPaidToken && tokenBilling?.billing_id) {
                const { data: paidSale } = await adminClient
                    .from('sales')
                    .select('id')
                    .eq('billing_id', String(tokenBilling.billing_id))
                    .neq('status', 'refunded')
                    .limit(1);
                if (paidSale && paidSale.length > 0) {
                    isPaidToken = true;
                }
            }
            const notExpired = !tokenBilling?.access_token_expires_at || new Date(tokenBilling.access_token_expires_at).getTime() >= Date.now();
            const allowedItems = Array.isArray(tokenBilling?.items) && tokenBilling.items.length > 0
                ? tokenBilling.items
                : (tokenBilling?.metadata?.photoIds || tokenBilling?.metadata?.cartIds || []);

            if (!isPaidToken || !notExpired || !allowedItems.includes(photoId)) {
                return res.status(403).json({ error: 'Link de pedido inválido, expirado ou não autorizado para esta foto.' });
            }

            userId = tokenBilling.user_id || `order_${tokenBilling.billing_id}`;
            authorizedByToken = true;
        }

        let isAdmin = false;
        if (!authorizedByToken) {
            // Cliente autenticado como o usuário (para verificar RLS)
            const userClient = createClient(supabaseUrl, process.env.VITE_SUPABASE_ANON_KEY, {
                global: { headers: { Authorization: `Bearer ${userJwt}` } }
            });

            // 1. Identificar o usuário pelo JWT
            const { data: { user }, error: userError } = await userClient.auth.getUser();
            if (userError || !user) {
                return res.status(401).json({ error: 'Token inválido ou expirado.' });
            }

            userId = user.id;

            // Verificar se o usuário solicitante é administrador
            const { data: userProfile } = await adminClient
                .from('users')
                .select('role, email')
                .eq('id', userId)
                .maybeSingle();

            isAdmin = userProfile?.role === 'admin' || user.email === 'svalmauricio@gmail.com';
        }

        // 2. Buscar dados da foto
        const { data: photo, error: photoError } = await adminClient
            .from('photos')
            .select('id, file_url, preview_url, thumb_url, photographer_id, media_type, video_uid, title')
            .eq('id', photoId)
            .single();

        if (photoError || !photo) {
            return res.status(404).json({ error: 'Foto não encontrada.' });
        }

        // 3. Verificar permissão: token de pedido pago OU dono da foto OU admin OU comprador logado
        const isOwner = photo.photographer_id === userId;

        if (!authorizedByToken && !isOwner && !isAdmin) {
            const { data: sale } = await adminClient
                .from('sales')
                .select('id')
                .eq('photo_id', photoId)
                .eq('buyer_id', userId)
                .neq('status', 'refunded')
                .maybeSingle();

            if (!sale) {
                console.warn(`[DownloadURL] Acesso negado: user=${userId} photo=${photoId}`);
                return res.status(403).json({ error: 'Acesso negado. Você precisa comprar a foto para baixá-la.' });
            }
        }

        // 4. Se for vídeo, obter link de download do Cloudflare Stream
        if (photo.media_type === 'video') {
            const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN } = process.env;

            if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN) {
                console.error('[DownloadURL] Credenciais Cloudflare ausentes.');
                return res.status(500).json({ error: 'Erro de configuração do servidor de vídeos.' });
            }

            try {
                // Dispara a geração de download no Cloudflare (idempotente)
                await fetch(`https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/stream/${photo.video_uid}/downloads`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${CLOUDFLARE_API_TOKEN}`,
                        'Content-Type': 'application/json'
                    }
                });

                // Tenta buscar a lista de downloads gerados
                const cfRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/stream/${photo.video_uid}/downloads`, {
                    headers: {
                        'Authorization': `Bearer ${CLOUDFLARE_API_TOKEN}`,
                        'Content-Type': 'application/json'
                    }
                });

                if (cfRes.ok) {
                    const cfData = await cfRes.json();
                    if (cfData.success && cfData.result && cfData.result.default && cfData.result.default.url) {
                        console.log(`[DownloadURL] Link de vídeo gerado pelo Cloudflare: user=${userId} photo=${photoId}`);
                        return res.status(200).json({ url: cfData.result.default.url });
                    } else {
                        // Tenta extrair subdomínio dinamicamente a partir dos detalhes do vídeo
                        const detailRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/stream/${photo.video_uid}`, {
                            headers: { 'Authorization': `Bearer ${CLOUDFLARE_API_TOKEN}` }
                        });
                        if (detailRes.ok) {
                            const detailData = await detailRes.json();
                            if (detailData.success && detailData.result && detailData.result.thumbnail) {
                                const match = detailData.result.thumbnail.match(/https:\/\/(customer-[a-z0-9]+)\.cloudflarestream\.com/);
                                if (match && match[1]) {
                                    const fallbackUrl = `https://${match[1]}.cloudflarestream.com/${photo.video_uid}/downloads/default.mp4`;
                                    console.log(`[DownloadURL] Link de vídeo fallback dinâmico gerado: user=${userId} photo=${photoId}`);
                                    return res.status(200).json({ url: fallbackUrl });
                                }
                            }
                        }
                    }
                }
            } catch (cfErr) {
                console.error('[DownloadURL] Erro na API do Cloudflare:', cfErr);
            }

            // Fallback final com o subdomínio padrão verificado
            const fallbackUrl = `https://customer-7t6jbx4ml8cvuouh.cloudflarestream.com/${photo.video_uid}/downloads/default.mp4`;
            console.log(`[DownloadURL] Link de vídeo fallback padrão gerado: user=${userId} photo=${photoId}`);
            return res.status(200).json({ url: fallbackUrl });
        }

        // 5. Se for foto, tentar obter do AWS S3 ou Supabase Storage com fallback resiliente
        let downloadUrl = null;
        const awsDownloadSecrets = await getSecrets(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_S3_BUCKET', 'AWS_REGION']);
        const S3_BUCKET = awsDownloadSecrets.AWS_S3_BUCKET || 'fotoclic-media-storage';
        const REGION = awsDownloadSecrets.AWS_REGION || 'us-east-1';

        // 5.1 Tentar AWS S3 (Bucket de Mídia principal)
        if (awsDownloadSecrets.AWS_ACCESS_KEY_ID && awsDownloadSecrets.AWS_SECRET_ACCESS_KEY && photo.file_url) {
            try {
                const { S3Client, GetObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3');
                const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');

                const s3Client = new S3Client({
                    region: REGION,
                    credentials: {
                        accessKeyId: awsDownloadSecrets.AWS_ACCESS_KEY_ID,
                        secretAccessKey: awsDownloadSecrets.AWS_SECRET_ACCESS_KEY,
                    },
                });

                const rawKey = photo.file_url.replace(/^https?:\/\/[^\/]+\//, '').replace(/^s3:\/\/[^\/]+\//, '');
                const candidates = [];
                if (rawKey.startsWith('originals/')) {
                    candidates.push(rawKey);
                    candidates.push(rawKey.replace(/^originals\//, ''));
                } else {
                    candidates.push('originals/' + rawKey);
                    candidates.push(rawKey);
                }

                for (const key of candidates) {
                    try {
                        await s3Client.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }));
                        const getCmd = new GetObjectCommand({ Bucket: S3_BUCKET, Key: key });
                        downloadUrl = await getSignedUrl(s3Client, getCmd, { expiresIn: 7200 });
                        console.log(`[DownloadURL] Link AWS S3 original gerado: user=${userId} photo=${photoId} key=${key}`);
                        break;
                    } catch (headErr) {
                        // Chave não encontrada nesta tentativa
                    }
                }
            } catch (s3DownloadErr) {
                console.warn('[DownloadURL] Falha ao verificar no S3:', s3DownloadErr.message);
                const status = s3DownloadErr?.$metadata?.httpStatusCode;
                if (status === 401 || status === 403 || /InvalidAccessKeyId|SignatureDoesNotMatch/i.test(String(s3DownloadErr?.name || s3DownloadErr?.message))) {
                    reportRuntimeKeyFailure('aws_s3', s3DownloadErr.message || 'Erro de autenticação S3', ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']).catch(() => {});
                }
            }
        }

        // 5.2 Se não encontrou no S3, tentar bucket privado do Supabase (para fotos do acervo legado)
        if (!downloadUrl && photo.file_url) {
            try {
                const { data: signedData, error: signedError } = await adminClient.storage
                    .from('photos-original')
                    .createSignedUrl(photo.file_url, 3600);

                if (!signedError && signedData?.signedUrl) {
                    downloadUrl = signedData.signedUrl;
                    console.log(`[DownloadURL] Link Supabase original gerado: user=${userId} photo=${photoId}`);
                }
            } catch (sbErr) {
                console.warn('[DownloadURL] Falha ao buscar no Supabase photos-original:', sbErr.message);
            }
        }

        // 5.3 Fallback de Alta Resiliência: se o original sofreu falha durante o upload do fotógrafo, usar preview em alta resolução (4K / 1.5MB+)
        if (!downloadUrl) {
            console.warn(`[DownloadURL] Arquivo original ausente para photo=${photoId}. Acionando fallback de alta qualidade.`);

            // Tenta preview no S3
            if (awsDownloadSecrets.AWS_ACCESS_KEY_ID && awsDownloadSecrets.AWS_SECRET_ACCESS_KEY && photo.file_url) {
                try {
                    const { S3Client, GetObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3');
                    const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');

                    const s3Client = new S3Client({
                        region: REGION,
                        credentials: {
                            accessKeyId: awsDownloadSecrets.AWS_ACCESS_KEY_ID,
                            secretAccessKey: awsDownloadSecrets.AWS_SECRET_ACCESS_KEY,
                        },
                    });

                    const rawKey = photo.file_url.replace(/^https?:\/\/[^\/]+\//, '').replace(/^s3:\/\/[^\/]+\//, '');
                    const previewKey = (rawKey.startsWith('originals/') ? rawKey.replace(/^originals\//, 'previews/') : 'previews/' + rawKey)
                        .replace(/-original\.(jpeg|jpg|png|webp)$/i, '-preview.webp');

                    try {
                        await s3Client.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: previewKey }));
                        const getCmd = new GetObjectCommand({ Bucket: S3_BUCKET, Key: previewKey });
                        downloadUrl = await getSignedUrl(s3Client, getCmd, { expiresIn: 7200 });
                        console.log(`[DownloadURL] Link de fallback S3 preview gerado: user=${userId} photo=${photoId}`);
                    } catch (prevS3Err) {
                        // ignore
                    }
                } catch (e) {
                    // ignore
                }
            }

            // Se ainda não achou, usar photo.preview_url pública direta
            if (!downloadUrl && photo.preview_url) {
                downloadUrl = photo.preview_url;
                console.log(`[DownloadURL] Link de fallback photo.preview_url utilizado: user=${userId} photo=${photoId}`);
            }
        }

        if (!downloadUrl) {
            console.error('[DownloadURL] Nenhuma mídia encontrada para photoId:', photoId);
            return res.status(404).json({ error: 'Arquivo da foto não encontrado nos servidores de mídia.' });
        }

        return res.status(200).json({ url: downloadUrl });

    } catch (error) {
        console.error('[DownloadURL] Erro interno:', error);
        return res.status(500).json({ error: 'Erro interno ao processar a solicitação.' });
    }
}

async function handleSyncPurchases(req, res, userJwt, supabaseUrl, serviceKey) {
    try {
        const supabase = createClient(supabaseUrl, serviceKey);
        const { data: { user }, error: authError } = await supabase.auth.getUser(userJwt);
        if (authError || !user) return res.status(401).json({ error: 'Sessão inválida.' });

        // Identificar se o solicitante é administrador e se há targetUserId (Modo Vistoria)
        const { data: userProfile } = await supabase
            .from('users')
            .select('role, email')
            .eq('id', user.id)
            .maybeSingle();

        const isAdmin = userProfile?.role === 'admin' || user.email === 'svalmauricio@gmail.com';
        const { targetUserId } = req.body || {};
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        let effectiveUserId = user.id;
        let effectiveUserEmail = user.email;

        if (isAdmin && targetUserId && uuidRegex.test(targetUserId)) {
            effectiveUserId = targetUserId;
            const { data: targetProfile } = await supabase
                .from('users')
                .select('email')
                .eq('id', targetUserId)
                .maybeSingle();
            if (targetProfile?.email) {
                effectiveUserEmail = targetProfile.email;
            }
        }

        const { data: pendingBillings } = await supabase
            .from('abacate_pay_billings')
            .select('*')
            .eq('status', 'PENDING')
            .or(`metadata->>userId.eq.${effectiveUserId},customer_email.eq.${effectiveUserEmail}`);

        if (pendingBillings && pendingBillings.length > 0) {
            try {
                const token = await appmax.getAccessToken().catch(() => null);
                const baseUrl = appmax.getBaseUrl ? appmax.getBaseUrl() : 'https://api.appmax.com.br/v1';

                for (const pending of pendingBillings) {
                    if (token && pending.billing_id) {
                        try {
                            const resOrder = await fetch(`${baseUrl}/orders/${pending.billing_id}`, {
                                headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' }
                            });
                            const orderJson = await resOrder.json().catch(() => ({}));
                            const order = orderJson?.data?.order;
                            const statusStr = String(order?.status || '').toLowerCase();

                            if (statusStr === 'aprovado' || statusStr === 'paid' || statusStr === 'pago' || statusStr === 'approved') {
                                await supabase
                                    .from('abacate_pay_billings')
                                    .update({
                                        status: 'PAID',
                                        payment_method: orderJson?.data?.payment?.method || 'PIX',
                                        updated_at: new Date().toISOString()
                                    })
                                    .eq('billing_id', pending.billing_id);
                            }
                        } catch (errOne) {
                            console.warn(`[Sync] Falha ao checar pedido Appmax ${pending.billing_id}:`, errOne.message);
                        }
                    }
                }
            } catch (apiErr) {
                console.error('[Sync] Erro na consulta Appmax:', apiErr);
            }
        }

        const { data: billings } = await supabase
            .from('abacate_pay_billings')
            .select('*')
            .eq('status', 'PAID')
            .or(`metadata->>userId.eq.${effectiveUserId},customer_email.eq.${effectiveUserEmail}`);

        if (!billings || billings.length === 0) {
            return res.status(200).json({ message: 'Tudo sincronizado.', count: 0 });
        }

        const { data: existingSales } = await supabase
            .from('sales')
            .select('billing_id')
            .eq('buyer_id', effectiveUserId);

        const saleBillingIds = new Set((existingSales || []).map(s => s.billing_id));
        const orphans = billings.filter(b => !saleBillingIds.has(b.billing_id));

        // Buscar taxas de comissão
        const { data: settingsRow } = await supabase
            .from('system_settings')
            .select('*')
            .eq('id', 1)
            .maybeSingle();

        const defaultRate = settingsRow?.commission_default_rate || 0.06;
        const customRates = settingsRow?.commission_custom_rates || {};

        for (const billing of orphans) {
            const metadata = billing.metadata || {};
            const cartIds = metadata.cartIds || metadata.photoIds || billing.items || [];
            if (cartIds.length > 0) {
                const { data: photos } = await supabase.from('photos').select('*').in('id', cartIds);
                if (photos && photos.length > 0) {
                    for (const photo of photos) {
                        const commRate = customRates[photo.photographer_id] !== undefined ? customRates[photo.photographer_id] : defaultRate;
                        const commVal = Number((photo.price * commRate).toFixed(2));

                        await supabase.from('sales').insert({
                            photo_id: photo.id,
                            buyer_id: effectiveUserId,
                            buyer_name: billing.customer_name || user.user_metadata?.name || 'Cliente',
                            price: photo.price,
                            commission: commVal,
                            commission_rate: commRate,
                            photographer_id: photo.photographer_id,
                            billing_id: billing.billing_id,
                            status: 'completed',
                            sale_date: billing.updated_at || new Date().toISOString()
                        });
                    }
                }
            }
        }

        return res.status(200).json({ message: 'Sincronização concluída.', count: orphans.length });
    } catch (err) {
        console.error('[SyncPurchases Error]:', err);
        return res.status(500).json({ error: err.message });
    }
}

async function handleGetPurchases(req, res, userJwt, supabaseUrl, serviceKey) {
    try {
        const supabase = createClient(supabaseUrl, serviceKey);
        const { data: { user }, error: authError } = await supabase.auth.getUser(userJwt);
        if (authError || !user) return res.status(401).json({ error: 'Sessão inválida.' });

        // Identificar se o solicitante é administrador e se há targetUserId (Modo Vistoria)
        const { data: userProfile } = await supabase
            .from('users')
            .select('role, email')
            .eq('id', user.id)
            .maybeSingle();

        const isAdmin = userProfile?.role === 'admin' || user.email === 'svalmauricio@gmail.com';
        const { targetUserId } = req.body || {};
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        let effectiveUserId = user.id;
        let effectiveUserEmail = user.email;

        if (isAdmin && targetUserId && uuidRegex.test(targetUserId)) {
            effectiveUserId = targetUserId;
            const { data: targetProfile } = await supabase
                .from('users')
                .select('email')
                .eq('id', targetUserId)
                .maybeSingle();
            if (targetProfile?.email) {
                effectiveUserEmail = targetProfile.email;
            }
        }

        // 1. Tentar sincronizar pedidos pendentes em tempo real
        try {
            const { data: pendingBillings } = await supabase
                .from('abacate_pay_billings')
                .select('*')
                .eq('status', 'PENDING')
                .or(`metadata->>userId.eq.${effectiveUserId},customer_email.eq.${effectiveUserEmail}`);

            if (pendingBillings && pendingBillings.length > 0) {
                const token = await appmax.getAccessToken().catch(() => null);
                const baseUrl = appmax.getBaseUrl ? appmax.getBaseUrl() : 'https://api.appmax.com.br/v1';

                for (const pending of pendingBillings) {
                    if (token && pending.billing_id) {
                        try {
                            const resOrder = await fetch(`${baseUrl}/orders/${pending.billing_id}`, {
                                headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' }
                            });
                            const orderJson = await resOrder.json().catch(() => ({}));
                            const order = orderJson?.data?.order;
                            const statusStr = String(order?.status || '').toLowerCase();

                            if (statusStr === 'aprovado' || statusStr === 'paid' || statusStr === 'pago' || statusStr === 'approved') {
                                await supabase
                                    .from('abacate_pay_billings')
                                    .update({
                                        status: 'PAID',
                                        payment_method: orderJson?.data?.payment?.method || 'PIX',
                                        updated_at: new Date().toISOString()
                                    })
                                    .eq('billing_id', pending.billing_id);

                                const cartIds = pending.items || pending.metadata?.photoIds || [];
                                const { data: photos } = await supabase.from('photos').select('*').in('id', cartIds);
                                if (photos && photos.length > 0) {
                                    for (const photo of photos) {
                                        await supabase.from('sales').insert({
                                            photo_id: photo.id,
                                            buyer_id: effectiveUserId,
                                            buyer_name: pending.customer_name || user.user_metadata?.name || 'Cliente',
                                            price: photo.price,
                                            commission: Number((photo.price * 0.06).toFixed(2)),
                                            commission_rate: 0.06,
                                            photographer_id: photo.photographer_id,
                                            billing_id: pending.billing_id,
                                            status: 'completed',
                                            sale_date: new Date().toISOString()
                                        });
                                    }

                                    // Disparar notificações de e-mail para comprador, admin (svalmauricio@gmail.com) e fotógrafo
                                    await sendSaleNotifications({
                                        orderId: pending.billing_id,
                                        buyerName: pending.customer_name || user.user_metadata?.name || 'Cliente',
                                        customerEmail: pending.customer_email || effectiveUserEmail,
                                        totalAmount: Number(pending.amount) / 100 || photos.reduce((acc, p) => acc + (Number(p.price) || 0), 0),
                                        photos: photos,
                                        supabase: supabase
                                    }).catch(e => console.warn('[GetPurchases Email Error]:', e.message));
                                }
                            }
                        } catch (errOne) {
                            console.warn(`[GetPurchases Sync] Falha ao checar pedido Appmax ${pending.billing_id}:`, errOne.message);
                        }
                    }
                }
            }
        } catch (syncErr) {
            console.warn('[GetPurchases Sync] Erro não bloqueante ao sincronizar:', syncErr);
        }

        // 2. Buscar vendas associadas a este comprador
        const { data: sales, error: sErr } = await supabase
            .from('sales')
            .select('*, photo:photos(*, photographer:users!photos_photographer_id_fkey(name))')
            .eq('buyer_id', effectiveUserId)
            .neq('status', 'refunded')
            .order('sale_date', { ascending: false });

        if (sErr) {
            console.error('[GetPurchases Error]:', sErr);
            return res.status(500).json({ error: sErr.message });
        }

        const purchases = (sales || [])
            .map(sale => {
                if (!sale.photo) return null;
                return {
                    ...sale.photo,
                    purchase_date: sale.sale_date,
                    sale_id: sale.id,
                    paid_price: Number(sale.price),
                    photographer_name: sale.photo.photographer?.name || 'Fotógrafo',
                };
            })
            .filter(Boolean);

        return res.status(200).json({ purchases });
    } catch (err) {
        console.error('[GetPurchases Exception]:', err);
        return res.status(500).json({ error: err.message });
    }
}
