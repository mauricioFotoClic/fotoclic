import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import crypto from 'crypto';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import {
    RekognitionClient,
    IndexFacesCommand,
    DetectLabelsCommand,
    DetectTextCommand,
} from '@aws-sdk/client-rekognition';
import { processCameraImage } from './watermark.js';
import { decryptSecret } from './crypto.js';

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm']);
const ALLOWED_EXTS = new Set([...IMAGE_EXTS, ...VIDEO_EXTS]);
const MAX_IMAGE_SIZE_BYTES = 35 * 1024 * 1024; // 35 MB (câmeras full-frame 50MP+)
const MAX_VIDEO_SIZE_BYTES = 200 * 1024 * 1024; // 200 MB (suporta vídeos Proxy e clipes 4K curtos)

export function isSupportedExtension(ext) {
    return ALLOWED_EXTS.has(String(ext || '').toLowerCase());
}

function hashFileStreamSha256(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fsSync.createReadStream(filePath);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

function sanitizeFileName(rawName) {
    const base = path.basename(String(rawName || 'foto.jpg'));
    const ext = path.extname(base).toLowerCase();
    const stem = path.basename(base, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'foto';
    return { base, stem, ext };
}

function buildS3Client() {
    const region = process.env.AWS_REGION || 'us-east-1';
    return new S3Client({
        region,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        },
    });
}

function buildRekognitionClient() {
    const region = process.env.AWS_REGION || 'us-east-1';
    return new RekognitionClient({
        region,
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        },
    });
}

export class ClicFastProcessor {
    constructor(supabase, { concurrency = 3 } = {}) {
        this.supabase = supabase;
        this.concurrency = concurrency;
        this.activeCount = 0;
        this.queue = [];
        this.s3 = buildS3Client();
        this.rekognition = buildRekognitionClient();
        this.bucket = process.env.AWS_S3_BUCKET || 'fotoclic-media-storage';
        this.region = process.env.AWS_REGION || 'us-east-1';
        this.collectionId = process.env.AWS_REKOGNITION_COLLECTION_ID || 'fotoclic-faces';
        // Controle por evento para evitar colisão de numeração sequencial e duplicatas em rajada
        this.eventLocks = new Map();
        this.inflightSignatures = new Map();
        this.eventLastSeq = new Map();
        this.cfCredsCache = null;
    }

    async logImmediateRejection({ credential, fileName, clientIp, reason }) {
        try {
            await this.supabase.from('clicfast_upload_logs').insert({
                credential_id: credential.id,
                event_id: credential.event_id,
                photographer_id: credential.photographer_id,
                file_name: fileName,
                file_size_bytes: 0,
                status: 'rejected',
                error_message: String(reason || 'Arquivo rejeitado').slice(0, 300),
                client_ip: clientIp,
            });
        } catch { /* ignore */ }
    }

    async getCloudflareCredentials() {
        const now = Date.now();
        if (this.cfCredsCache && now < this.cfCredsCache.expiresAt) {
            return this.cfCredsCache.value;
        }
        let accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
        let apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

        // Também consulta o Cofre Admin do Supabase (prioridade para chaves ativas no Cofre)
        try {
            const { data: rows } = await this.supabase
                .from('service_credentials')
                .select('key_name, encrypted_value, role')
                .eq('service_code', 'cloudflare_stream')
                .eq('is_active', true)
                .in('key_name', ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']);

            const sorted = (rows || []).sort((a, b) => (a.role === 'primary' ? -1 : 1));
            for (const row of sorted) {
                try {
                    const val = decryptSecret(row.encrypted_value).trim();
                    if (row.key_name === 'CLOUDFLARE_ACCOUNT_ID' && val) accountId = val;
                    if (row.key_name === 'CLOUDFLARE_API_TOKEN' && val) apiToken = val;
                } catch { /* ignore malformed */ }
            }
        } catch { /* fallback to process.env */ }

        const value = { accountId, apiToken };
        this.cfCredsCache = { value, expiresAt: now + 60_000 };
        return value;
    }

    async uploadVideoToCloudflareStream({ tempFilePath, baseName, photographerId, photoTitle }) {
        const { accountId, apiToken } = await this.getCloudflareCredentials();
        if (!accountId || !apiToken) {
            throw new Error('Cloudflare Stream não configurado no servidor ClicFast (adicione CLOUDFLARE_ACCOUNT_ID e CLOUDFLARE_API_TOKEN no Cofre Admin ou no .env da EC2).');
        }

        // 1. Gera URL de upload direto (mesmo endpoint já validado em api/cloudflare-stream-url.js)
        const directRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/stream/direct_upload`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                maxDurationSeconds: 180,
                creator: photographerId || 'clicfast',
                requireSignedURLs: false,
                meta: { name: photoTitle, source: 'clicfast-ftp' },
            }),
        });

        const directData = await directRes.json().catch(() => ({}));
        if (!directRes.ok || !directData?.result?.uploadURL || !directData?.result?.uid) {
            const detail = directData?.errors?.[0]?.message || `HTTP ${directRes.status}`;
            throw new Error(`Erro ao gerar upload no Cloudflare Stream: ${detail}`);
        }

        const { uploadURL, uid } = directData.result;

        // 2. Envia vídeo via Blob sem duplicar arquivo inteiro na memória
        const blob = await fsSync.openAsBlob(tempFilePath);
        const formData = new FormData();
        formData.append('file', blob, baseName);

        const uploadRes = await fetch(uploadURL, {
            method: 'POST',
            body: formData,
        });

        if (!uploadRes.ok) {
            const errTxt = await uploadRes.text().catch(() => '');
            throw new Error(`Falha ao enviar vídeo para Cloudflare Stream (HTTP ${uploadRes.status}): ${errTxt.slice(0, 140)}`);
        }

        return { uid };
    }

    async withEventLock(lockKey, fn) {
        const prev = this.eventLocks.get(lockKey) || Promise.resolve();
        let release;
        const next = new Promise((r) => { release = r; });
        const chained = prev.then(() => next);
        this.eventLocks.set(lockKey, chained);
        await prev;
        try {
            return await fn();
        } finally {
            release();
            if (this.eventLocks.get(lockKey) === chained) {
                this.eventLocks.delete(lockKey);
            }
        }
    }

    async checkDuplicateAndReserveSequence({ eventId, photographerId, eventName, baseName, rawSize, hash16 }) {
        const lockKey = `${eventId}:${photographerId}`;
        return this.withEventLock(lockKey, async () => {
            const normName = baseName.trim().toLowerCase();
            const dotIdx = normName.lastIndexOf('.');
            const normStem = dotIdx > 0 ? normName.slice(0, dotIdx) : normName;

            const inflight = this.inflightSignatures.get(lockKey) || { names: new Set(), sizes: new Set(), hashes: new Set() };
            this.inflightSignatures.set(lockKey, inflight);

            // 1. Verifica duplicata em voo (rajada simultânea da câmera)
            if (inflight.hashes.has(hash16) || inflight.names.has(normName) || (rawSize > 0 && inflight.sizes.has(rawSize))) {
                return { duplicate: true, reason: 'Foto duplicada recebida simultaneamente.' };
            }

            // 2. Consulta fotos já existentes neste evento para este fotógrafo (Site + ClicFast)
            const { data: existingPhotos, error: existErr } = await this.supabase
                .from('photos')
                .select('id, title, description, file_size_bytes, file_url')
                .eq('event_id', eventId)
                .eq('photographer_id', photographerId);

            if (existErr) {
                throw new Error(`Erro ao validar duplicidade/sequência: ${existErr.message}`);
            }

            const rows = existingPhotos || [];
            let maxSeq = 0;

            for (const p of rows) {
                // Extrai maior prefixo numérico já usado (ex: "02-teste" -> 2)
                const titleStr = String(p.title || '').trim();
                const seqMatch = titleStr.match(/^(\d+)-/);
                if (seqMatch) {
                    const n = parseInt(seqMatch[1], 10);
                    if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
                }

                // Camada A: mesmo hash SHA-256 (mesmo se o arquivo tiver sido renomeado)
                if (typeof p.file_url === 'string' && p.file_url.includes(`sha256_${hash16}`)) {
                    return { duplicate: true, reason: 'Imagem idêntica já publicada neste evento (mesmo conteúdo).' };
                }

                // Camada B: mesmo nome de arquivo original (compatível com fotos enviadas pelo Site e pelo FTP)
                const desc = typeof p.description === 'string' ? p.description : '';
                if (desc.startsWith('ORIGINAL_FILENAME:')) {
                    const orig = desc.slice('ORIGINAL_FILENAME:'.length).trim().toLowerCase();
                    const origDot = orig.lastIndexOf('.');
                    const origStem = origDot > 0 ? orig.slice(0, origDot) : orig;
                    if (orig === normName || (normStem && origStem === normStem)) {
                        return { duplicate: true, reason: `Arquivo "${baseName}" já existe neste evento.` };
                    }
                }

                // Camada C: mesmo tamanho exato em bytes
                if (rawSize > 0 && Number(p.file_size_bytes) === rawSize) {
                    return { duplicate: true, reason: `Foto com mesmo tamanho (${rawSize} bytes) já existe neste evento.` };
                }
            }

            // 3. Reserva assinatura em voo e próximo número sequencial (ex: "01-teste", "02-teste")
            const hasInflight = inflight.hashes.size > 0;
            const prevReserved = hasInflight ? (this.eventLastSeq.get(lockKey) || 0) : 0;
            const nextSeq = Math.max(rows.length, maxSeq, prevReserved) + 1;
            this.eventLastSeq.set(lockKey, nextSeq);

            inflight.names.add(normName);
            if (rawSize > 0) inflight.sizes.add(rawSize);
            inflight.hashes.add(hash16);

            const cleanEventName = String(eventName || 'Evento').trim() || 'Evento';
            const seqTitle = `${String(nextSeq).padStart(2, '0')}-${cleanEventName}`;

            const releaseSignature = () => {
                inflight.names.delete(normName);
                inflight.sizes.delete(rawSize);
                inflight.hashes.delete(hash16);
            };

            return { duplicate: false, seqTitle, releaseSignature };
        });
    }

    getStats() {
        return {
            activeJobs: this.activeCount,
            queuedJobs: this.queue.length,
        };
    }

    enqueue(job) {
        return new Promise((resolve) => {
            this.queue.push({ job, resolve });
            this.drain();
        });
    }

    drain() {
        while (this.activeCount < this.concurrency && this.queue.length > 0) {
            const { job, resolve } = this.queue.shift();
            this.activeCount++;
            this.processJob(job)
                .then(resolve)
                .catch((err) => {
                    console.error('[ClicFast Processor Error]:', err);
                    resolve({ ok: false, error: err.message });
                })
                .finally(() => {
                    this.activeCount--;
                    this.drain();
                });
        }
    }

    async processJob({ tempFilePath, originalFileName, credential, event, clientIp }) {
        const startedAt = Date.now();
        const { base, stem, ext } = sanitizeFileName(originalFileName);
        let logId = null;
        let releaseSignature = null;

        try {
            // Ignora arquivos temporários/ocultos gerados por macOS/câmeras
            if (base.startsWith('.') || base.startsWith('._')) {
                return { ok: false, ignored: true };
            }

            const stat = await fs.stat(tempFilePath);
            const isVideo = VIDEO_EXTS.has(ext);
            const maxAllowedSize = isVideo ? MAX_VIDEO_SIZE_BYTES : MAX_IMAGE_SIZE_BYTES;
            const maxMbLabel = isVideo ? '200MB' : '35MB';

            if (!ALLOWED_EXTS.has(ext)) {
                await this.supabase.from('clicfast_upload_logs').insert({
                    credential_id: credential.id,
                    event_id: credential.event_id,
                    photographer_id: credential.photographer_id,
                    file_name: base,
                    file_size_bytes: stat.size,
                    status: 'rejected',
                    error_message: `Formato não suportado (${ext || 'sem extensão'}). Envie fotos (JPG, PNG, WebP) ou vídeos (MP4, MOV, WebM).`,
                    client_ip: clientIp,
                });
                return { ok: false, rejected: true };
            }

            if (stat.size === 0 || stat.size > maxAllowedSize) {
                await this.supabase.from('clicfast_upload_logs').insert({
                    credential_id: credential.id,
                    event_id: credential.event_id,
                    photographer_id: credential.photographer_id,
                    file_name: base,
                    file_size_bytes: stat.size,
                    status: 'rejected',
                    error_message: stat.size === 0 ? 'Arquivo vazio recebido.' : `Arquivo excede o limite de ${maxMbLabel}.`,
                    client_ip: clientIp,
                });
                return { ok: false, rejected: true };
            }

            // 0. Calcula SHA-256 em streaming (baixo uso de RAM) e valida duplicidade + reserva título sequencial ("01-NomeDoEvento")
            const hash16 = (await hashFileStreamSha256(tempFilePath)).slice(0, 16);

            const check = await this.checkDuplicateAndReserveSequence({
                eventId: credential.event_id,
                photographerId: credential.photographer_id,
                eventName: event?.name || 'Evento',
                baseName: base,
                rawSize: stat.size,
                hash16,
            });

            if (check.duplicate) {
                console.log(`[ClicFast] ⏭️ Duplicata ignorada: "${base}" (${check.reason})`);
                await this.supabase.from('clicfast_upload_logs').insert({
                    credential_id: credential.id,
                    event_id: credential.event_id,
                    photographer_id: credential.photographer_id,
                    file_name: base,
                    file_size_bytes: stat.size,
                    status: 'rejected',
                    error_message: `Duplicata ignorada: ${check.reason}`,
                    client_ip: clientIp,
                });
                return { ok: false, duplicate: true, reason: check.reason };
            }

            releaseSignature = check.releaseSignature;
            const photoTitle = check.seqTitle;

            // 1. Cria log em status 'processing'
            const { data: logRow } = await this.supabase
                .from('clicfast_upload_logs')
                .insert({
                    credential_id: credential.id,
                    event_id: credential.event_id,
                    photographer_id: credential.photographer_id,
                    file_name: base,
                    file_size_bytes: stat.size,
                    status: 'processing',
                    client_ip: clientIp,
                })
                .select('id')
                .single();
            logId = logRow?.id || null;

            // =====================================================================
            // FLUXO VÍDEO (MP4 / MOV / WebM -> Cloudflare Stream)
            // =====================================================================
            if (isVideo) {
                const { uid } = await this.uploadVideoToCloudflareStream({
                    tempFilePath,
                    baseName: base,
                    photographerId: credential.photographer_id,
                    photoTitle,
                });

                const { data: insertedVideo, error: videoErr } = await this.supabase
                    .from('photos')
                    .insert({
                        photographer_id: credential.photographer_id,
                        event_id: credential.event_id,
                        category_id: event?.category_id || null,
                        title: photoTitle,
                        description: `ORIGINAL_FILENAME:${base}`,
                        preview_url: `https://videodelivery.net/${uid}/thumbnails/thumbnail.gif`,
                        thumb_url: `https://videodelivery.net/${uid}/thumbnails/thumbnail.jpg`,
                        file_url: `https://iframe.videodelivery.net/${uid}`,
                        price: Number(credential.default_photo_price || 15),
                        resolution: 'HD',
                        file_size_bytes: stat.size,
                        is_public: true,
                        moderation_status: 'approved',
                        media_type: 'video',
                        video_uid: uid,
                        tags: ['clicfast', 'video'],
                    })
                    .select('id')
                    .single();

                if (videoErr || !insertedVideo?.id) {
                    throw new Error(videoErr?.message || 'Erro ao salvar vídeo na tabela photos.');
                }

                const elapsedMs = Date.now() - startedAt;
                if (logId) {
                    await this.supabase
                        .from('clicfast_upload_logs')
                        .update({
                            status: 'published',
                            photo_id: insertedVideo.id,
                            faces_indexed: 0,
                            processing_ms: elapsedMs,
                        })
                        .eq('id', logId);
                }

                const { data: latestCred } = await this.supabase
                    .from('event_ftp_credentials')
                    .select('photos_received_count')
                    .eq('id', credential.id)
                    .maybeSingle();

                await this.supabase
                    .from('event_ftp_credentials')
                    .update({
                        photos_received_count: (latestCred?.photos_received_count || 0) + 1,
                        last_upload_at: new Date().toISOString(),
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', credential.id);

                console.log(`[ClicFast] 🎬 Vídeo publicado "${base}" -> "${photoTitle}" uid=${uid} (${elapsedMs}ms)`);
                return { ok: true, mediaType: 'video', photoId: insertedVideo.id, videoUid: uid, elapsedMs };
            }

            // 2. Processa imagem com Sharp (rotação EXIF + original + preview com marca d'água + thumb)
            const processed = await processCameraImage(tempFilePath);

            // 3. Upload paralelo no AWS S3
            const uid = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
            const cleanPhotogId = String(credential.photographer_id).replace(/[^a-zA-Z0-9_-]/g, '');
            const cleanEventId = String(credential.event_id).replace(/[^a-zA-Z0-9_-]/g, '');

            const originalKey = `originals/${cleanPhotogId}/${cleanEventId}/${uid}-sha256_${hash16}-${stem}-original.jpg`;
            const previewKey = `previews/${cleanPhotogId}/${cleanEventId}/${uid}-${stem}-preview.webp`;
            const thumbKey = `thumbs/${cleanPhotogId}/${cleanEventId}/${uid}-${stem}-thumb.webp`;

            await Promise.all([
                this.s3.send(new PutObjectCommand({
                    Bucket: this.bucket,
                    Key: originalKey,
                    Body: processed.originalBuffer,
                    ContentType: 'image/jpeg',
                })),
                this.s3.send(new PutObjectCommand({
                    Bucket: this.bucket,
                    Key: previewKey,
                    Body: processed.previewBuffer,
                    ContentType: 'image/webp',
                    CacheControl: 'public, max-age=31536000',
                })),
                this.s3.send(new PutObjectCommand({
                    Bucket: this.bucket,
                    Key: thumbKey,
                    Body: processed.thumbBuffer,
                    ContentType: 'image/webp',
                    CacheControl: 'public, max-age=31536000',
                })),
            ]);

            const previewUrl = `https://${this.bucket}.s3.${this.region}.amazonaws.com/${previewKey}`;
            const thumbUrl = `https://${this.bucket}.s3.${this.region}.amazonaws.com/${thumbKey}`;

            // 4. Publica automaticamente no evento no Supabase (padrão "01-NomeDoEvento" + marcador interno para deduplicação)
            const { data: insertedPhoto, error: photoErr } = await this.supabase
                .from('photos')
                .insert({
                    photographer_id: credential.photographer_id,
                    event_id: credential.event_id,
                    category_id: event?.category_id || null,
                    title: photoTitle,
                    description: `ORIGINAL_FILENAME:${base}`,
                    preview_url: previewUrl,
                    thumb_url: thumbUrl,
                    file_url: originalKey,
                    price: Number(credential.default_photo_price || 15),
                    resolution: '4K',
                    width: processed.width,
                    height: processed.height,
                    file_size_bytes: stat.size,
                    is_public: true,
                    moderation_status: 'approved',
                    media_type: 'photo',
                    tags: ['clicfast'],
                })
                .select('id')
                .single();

            if (photoErr || !insertedPhoto?.id) {
                throw new Error(photoErr?.message || 'Erro ao salvar foto na tabela photos.');
            }

            const photoId = insertedPhoto.id;
            let facesIndexed = 0;

            // 5. Indexação automática no AWS Rekognition (rostos + labels + números de peito OCR)
            if (credential.auto_index_faces !== false) {
                try {
                    const [faceRes, labelRes, textRes] = await Promise.allSettled([
                        this.rekognition.send(new IndexFacesCommand({
                            CollectionId: this.collectionId,
                            Image: { Bytes: processed.rekognitionBuffer },
                            ExternalImageId: photoId,
                            DetectionAttributes: [],
                            MaxFaces: 20,
                            QualityFilter: 'AUTO',
                        })),
                        this.rekognition.send(new DetectLabelsCommand({
                            Image: { Bytes: processed.rekognitionBuffer },
                            MaxLabels: 20,
                            MinConfidence: 65,
                        })),
                        this.rekognition.send(new DetectTextCommand({
                            Image: { Bytes: processed.rekognitionBuffer },
                        })),
                    ]);

                    const faceRecords = faceRes.status === 'fulfilled' ? (faceRes.value.FaceRecords || []) : [];
                    facesIndexed = faceRecords.length;

                    if (faceRecords.length > 0) {
                        await this.supabase.from('face_encodings').insert(
                            faceRecords.map((rec, idx) => ({
                                photo_id: photoId,
                                face_index: idx,
                                rekognition_face_id: rec.Face.FaceId,
                                model_version: 'rekognition-v1',
                            }))
                        );
                    }

                    const visualLabels = labelRes.status === 'fulfilled'
                        ? (labelRes.value.Labels || []).map((l) => ({
                            Name: l.Name,
                            Confidence: Math.round(l.Confidence),
                            Categories: l.Categories?.map((c) => c.Name) || [],
                        }))
                        : [];

                    const numbersSet = new Set();
                    if (textRes.status === 'fulfilled') {
                        for (const item of textRes.value.TextDetections || []) {
                            if (item.Type === 'LINE' || item.Type === 'WORD') {
                                const matches = String(item.DetectedText || '').match(/\b\d{1,4}\b/g);
                                if (matches) matches.forEach((m) => numbersSet.add(m));
                            }
                        }
                    }

                    const updatePayload = { is_face_indexed: true, is_ai_indexed: true };
                    if (visualLabels.length > 0) updatePayload.visual_labels = visualLabels;
                    if (numbersSet.size > 0) updatePayload.detected_numbers = Array.from(numbersSet);

                    await this.supabase.from('photos').update(updatePayload).eq('id', photoId);
                } catch (rekErr) {
                    console.warn(`[ClicFast] Aviso Rekognition para photo=${photoId}:`, rekErr.message);
                }
            }

            const elapsedMs = Date.now() - startedAt;

            // 6. Atualiza log + contadores da credencial ClicFast
            if (logId) {
                await this.supabase
                    .from('clicfast_upload_logs')
                    .update({
                        status: 'published',
                        photo_id: photoId,
                        faces_indexed: facesIndexed,
                        processing_ms: elapsedMs,
                    })
                    .eq('id', logId);
            }

            // Incrementa contador de forma segura
            const { data: latestCred } = await this.supabase
                .from('event_ftp_credentials')
                .select('photos_received_count')
                .eq('id', credential.id)
                .maybeSingle();

            await this.supabase
                .from('event_ftp_credentials')
                .update({
                    photos_received_count: (latestCred?.photos_received_count || 0) + 1,
                    last_upload_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                })
                .eq('id', credential.id);

            console.log(`[ClicFast] ✅ Publicada "${base}" -> photo=${photoId} (${elapsedMs}ms, ${facesIndexed} rostos)`);
            return { ok: true, photoId, facesIndexed, elapsedMs };
        } catch (err) {
            const elapsedMs = Date.now() - startedAt;
            console.error(`[ClicFast] ❌ Falha em "${base}":`, err.message);
            if (logId) {
                await this.supabase
                    .from('clicfast_upload_logs')
                    .update({
                        status: 'failed',
                        error_message: String(err.message || 'Erro no processamento').slice(0, 300),
                        processing_ms: elapsedMs,
                    })
                    .eq('id', logId);
            }
            return { ok: false, error: err.message };
        } finally {
            if (typeof releaseSignature === 'function') releaseSignature();
            // Limpa sempre o arquivo temporário para o disco da EC2 nunca encher
            await fs.unlink(tempFilePath).catch(() => {});
        }
    }
}
