import crypto from 'crypto';
import {
    getServiceSupabase,
    getSecret,
    encryptSecret,
    decryptSecret,
} from './secrets-manager.js';

export const CLICFAST_ACTIONS = new Set([
    'clicfastGetStatus',
    'clicfastListMyCredentials',
    'clicfastEnableOrUpdate',
    'clicfastRotatePassword',
]);

// Alfabeto sem caracteres confusos (0/O, 1/I/l) para facilitar digitação na tela LCD da câmera
const CAMERA_SAFE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function generateCameraSafePassword(length = 10) {
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) {
        out += CAMERA_SAFE_CHARS[bytes[i] % CAMERA_SAFE_CHARS.length];
    }
    return out;
}

function generateFtpUsername() {
    return `fc_${crypto.randomBytes(4).toString('hex')}`;
}

async function verifyAuthenticatedPhotographer(req) {
    const authHeader = req.headers?.authorization || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!jwt) return { ok: false, status: 401, error: 'Autenticação obrigatória.' };

    const supabase = getServiceSupabase();
    const { data: authData, error: authErr } = await supabase.auth.getUser(jwt);
    if (authErr || !authData?.user) {
        return { ok: false, status: 401, error: 'Sessão inválida ou expirada.' };
    }

    const { data: profile } = await supabase
        .from('users')
        .select('id, email, name, role')
        .eq('id', authData.user.id)
        .maybeSingle();

    if (!profile || !['photographer', 'producer', 'admin'].includes(profile.role)) {
        return { ok: false, status: 403, error: 'Recurso disponível apenas para fotógrafos, produtores e administradores.' };
    }

    return { ok: true, user: profile };
}

async function verifyEventPermission(supabase, eventId, user, targetPhotographerId = null) {
    const { data: event, error } = await supabase
        .from('events')
        .select('id, name, photographer_id, producer_id, category_id')
        .eq('id', eventId)
        .maybeSingle();

    if (error || !event) {
        return { ok: false, status: 404, error: 'Evento não encontrado.' };
    }

    const effectivePhotographerId = (user.role === 'admin' && targetPhotographerId) ? targetPhotographerId : user.id;

    if (user.role === 'admin') {
        return { ok: true, event, photographerId: effectivePhotographerId };
    }

    if (event.photographer_id === user.id || event.producer_id === user.id) {
        return { ok: true, event, photographerId: user.id };
    }

    // Verifica se é fotógrafo colaborador aceito no evento
    const { data: collab } = await supabase
        .from('event_collaborators')
        .select('id, status')
        .eq('event_id', eventId)
        .eq('photographer_id', user.id)
        .eq('status', 'accepted')
        .maybeSingle();

    if (collab) {
        return { ok: true, event, photographerId: user.id };
    }

    return { ok: false, status: 403, error: 'Você não tem permissão para gerenciar o ClicFast deste evento.' };
}

async function getClicFastConnectionInfo() {
    const host = (await getSecret('CLICFAST_FTP_HOST', { defaultValue: 'ftp.fotoclic.com.br' })) || 'ftp.fotoclic.com.br';
    const portRaw = await getSecret('CLICFAST_FTP_PORT', { defaultValue: '21' });
    const port = Number(portRaw) || 21;
    return { host, port };
}

export async function handleClicFastAction(req, res, action) {
    const auth = await verifyAuthenticatedPhotographer(req);
    if (!auth.ok) {
        return res.status(auth.status).json({ error: auth.error });
    }

    const supabase = getServiceSupabase();
    const user = auth.user;
    const { host, port } = await getClicFastConnectionInfo();

    // 1. Lista resumo das credenciais ClicFast do fotógrafo (para badge nos cards de eventos)
    if (action === 'clicfastListMyCredentials') {
        const targetPhotographerId = (user.role === 'admin' && req.body?.photographerId) ? req.body.photographerId : user.id;
        const { data: rows, error } = await supabase
            .from('event_ftp_credentials')
            .select('event_id, is_enabled, photos_received_count, last_upload_at, default_photo_price')
            .eq('photographer_id', targetPhotographerId);

        if (error) throw error;

        const byEvent = {};
        for (const r of rows || []) {
            byEvent[r.event_id] = {
                is_enabled: r.is_enabled,
                photos_received_count: r.photos_received_count || 0,
                last_upload_at: r.last_upload_at,
                default_photo_price: Number(r.default_photo_price || 15),
            };
        }

        return res.status(200).json({ success: true, host, port, byEvent });
    }

    // Demais ações exigem eventId
    const eventId = req.body?.eventId || req.query?.eventId;
    if (!eventId) {
        return res.status(400).json({ error: 'eventId é obrigatório.' });
    }

    const perm = await verifyEventPermission(supabase, eventId, user, req.body?.photographerId);
    if (!perm.ok) {
        return res.status(perm.status).json({ error: perm.error });
    }

    const photographerId = perm.photographerId;

    // 2. Obter status, credenciais e últimos logs do evento
    if (action === 'clicfastGetStatus') {
        const { data: cred } = await supabase
            .from('event_ftp_credentials')
            .select('*')
            .eq('event_id', eventId)
            .eq('photographer_id', photographerId)
            .maybeSingle();

        if (!cred) {
            return res.status(200).json({
                success: true,
                configured: false,
                host,
                port,
                eventName: perm.event.name,
                credential: null,
                logs: [],
            });
        }

        const { data: logs } = await supabase
            .from('clicfast_upload_logs')
            .select('id, file_name, file_size_bytes, status, photo_id, faces_indexed, processing_ms, error_message, received_at')
            .eq('credential_id', cred.id)
            .order('received_at', { ascending: false })
            .limit(20);

        let plainPassword = '';
        try {
            plainPassword = decryptSecret(cred.ftp_password_encrypted);
        } catch {
            plainPassword = '';
        }

        return res.status(200).json({
            success: true,
            configured: true,
            host,
            port,
            eventName: perm.event.name,
            credential: {
                id: cred.id,
                event_id: cred.event_id,
                ftp_username: cred.ftp_username,
                ftp_password: plainPassword,
                is_enabled: cred.is_enabled,
                default_photo_price: Number(cred.default_photo_price || 15),
                auto_index_faces: cred.auto_index_faces !== false,
                photos_received_count: cred.photos_received_count || 0,
                last_upload_at: cred.last_upload_at,
                created_at: cred.created_at,
            },
            logs: logs || [],
        });
    }

    // 3. Ativar / Desativar / Atualizar preço padrão do ClicFast no evento
    if (action === 'clicfastEnableOrUpdate') {
        const isEnabled = req.body?.isEnabled !== undefined ? Boolean(req.body.isEnabled) : true;
        const parsedPrice = Number(req.body?.defaultPhotoPrice);
        const defaultPhotoPrice = Number.isFinite(parsedPrice) && parsedPrice >= 1 ? Number(parsedPrice.toFixed(2)) : 15.0;
        const autoIndexFaces = req.body?.autoIndexFaces !== undefined ? Boolean(req.body.autoIndexFaces) : true;

        const { data: existing } = await supabase
            .from('event_ftp_credentials')
            .select('*')
            .eq('event_id', eventId)
            .eq('photographer_id', photographerId)
            .maybeSingle();

        let savedCred = null;
        let plainPassword = '';

        if (existing) {
            const { data: updated, error: updErr } = await supabase
                .from('event_ftp_credentials')
                .update({
                    is_enabled: isEnabled,
                    default_photo_price: defaultPhotoPrice,
                    auto_index_faces: autoIndexFaces,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', existing.id)
                .select('*')
                .single();

            if (updErr) throw updErr;
            savedCred = updated;
            try {
                plainPassword = decryptSecret(updated.ftp_password_encrypted);
            } catch {
                plainPassword = '';
            }
        } else {
            const username = generateFtpUsername();
            plainPassword = generateCameraSafePassword(10);
            const encryptedPwd = encryptSecret(plainPassword);

            const { data: created, error: insErr } = await supabase
                .from('event_ftp_credentials')
                .insert({
                    event_id: eventId,
                    photographer_id: photographerId,
                    ftp_username: username,
                    ftp_password_encrypted: encryptedPwd,
                    is_enabled: isEnabled,
                    default_photo_price: defaultPhotoPrice,
                    auto_index_faces: autoIndexFaces,
                })
                .select('*')
                .single();

            if (insErr) throw insErr;
            savedCred = created;
        }

        return res.status(200).json({
            success: true,
            host,
            port,
            credential: {
                id: savedCred.id,
                event_id: savedCred.event_id,
                ftp_username: savedCred.ftp_username,
                ftp_password: plainPassword,
                is_enabled: savedCred.is_enabled,
                default_photo_price: Number(savedCred.default_photo_price || 15),
                auto_index_faces: savedCred.auto_index_faces !== false,
                photos_received_count: savedCred.photos_received_count || 0,
                last_upload_at: savedCred.last_upload_at,
                created_at: savedCred.created_at,
            },
        });
    }

    // 4. Gerar nova senha FTP imediatamente
    if (action === 'clicfastRotatePassword') {
        const { data: existing } = await supabase
            .from('event_ftp_credentials')
            .select('*')
            .eq('event_id', eventId)
            .eq('photographer_id', photographerId)
            .maybeSingle();

        if (!existing) {
            return res.status(404).json({ error: 'Ative o ClicFast neste evento antes de gerar uma nova senha.' });
        }

        const newPlainPassword = generateCameraSafePassword(10);
        const encryptedPwd = encryptSecret(newPlainPassword);

        const { data: updated, error: updErr } = await supabase
            .from('event_ftp_credentials')
            .update({
                ftp_password_encrypted: encryptedPwd,
                updated_at: new Date().toISOString(),
            })
            .eq('id', existing.id)
            .select('*')
            .single();

        if (updErr) throw updErr;

        return res.status(200).json({
            success: true,
            host,
            port,
            credential: {
                id: updated.id,
                event_id: updated.event_id,
                ftp_username: updated.ftp_username,
                ftp_password: newPlainPassword,
                is_enabled: updated.is_enabled,
                default_photo_price: Number(updated.default_photo_price || 15),
                auto_index_faces: updated.auto_index_faces !== false,
                photos_received_count: updated.photos_received_count || 0,
                last_upload_at: updated.last_upload_at,
                created_at: updated.created_at,
            },
        });
    }

    return res.status(400).json({ error: 'Ação ClicFast inválida.' });
}
