import 'dotenv/config';
import http from 'http';
import fs from 'fs';
import fsPromises from 'fs/promises';
import FtpSrv from 'ftp-srv';
import { createClient } from '@supabase/supabase-js';
import { decryptSecret, safeEqual } from './crypto.js';
import { ClicFastProcessor } from './processor.js';
import { CameraSandboxFileSystem, createSessionSandboxDir } from './camera-fs.js';

const FTP_PORT = Number(process.env.CLICFAST_FTP_PORT || 21);
const HEALTH_PORT = Number(process.env.CLICFAST_HEALTH_PORT || 8080);
const PASV_URL = (process.env.CLICFAST_PASV_URL || '127.0.0.1').trim();
const PASV_MIN = Number(process.env.CLICFAST_PASV_MIN || 50000);
const PASV_MAX = Number(process.env.CLICFAST_PASV_MAX || 50100);
const CONCURRENCY = Number(process.env.CLICFAST_CONCURRENCY || 3);

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('[ClicFast] ERRO CRÍTICO: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios.');
    process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
});

const processor = new ClicFastProcessor(supabase, { concurrency: CONCURRENCY });

// Proteção simples contra força bruta por IP (máx 15 falhas a cada 10 minutos)
const failedLoginMap = new Map();
function isIpBlocked(ip) {
    const rec = failedLoginMap.get(ip);
    if (!rec) return false;
    if (Date.now() > rec.resetAt) {
        failedLoginMap.delete(ip);
        return false;
    }
    return rec.count >= 15;
}
function recordFailedLogin(ip) {
    const now = Date.now();
    const rec = failedLoginMap.get(ip) || { count: 0, resetAt: now + 10 * 60_000 };
    if (now > rec.resetAt) {
        rec.count = 0;
        rec.resetAt = now + 10 * 60_000;
    }
    rec.count += 1;
    failedLoginMap.set(ip, rec);
}

// TLS opcional (FTPS) caso certificado Let's Encrypt seja montado na EC2
let tlsOptions = false;
if (process.env.CLICFAST_TLS_KEY_PATH && process.env.CLICFAST_TLS_CERT_PATH) {
    if (fs.existsSync(process.env.CLICFAST_TLS_KEY_PATH) && fs.existsSync(process.env.CLICFAST_TLS_CERT_PATH)) {
        tlsOptions = {
            key: fs.readFileSync(process.env.CLICFAST_TLS_KEY_PATH),
            cert: fs.readFileSync(process.env.CLICFAST_TLS_CERT_PATH),
        };
        console.log('[ClicFast] 🔒 TLS/FTPS explícito habilitado!');
    }
}

const ftpServer = new FtpSrv({
    url: `ftp://0.0.0.0:${FTP_PORT}`,
    pasv_url: PASV_URL,
    pasv_min: PASV_MIN,
    pasv_max: PASV_MAX,
    anonymous: false,
    greeting: ['FotoClic ClicFast FTP Server Ready — Envie suas fotos em 4K!'],
    tls: tlsOptions,
});

ftpServer.on('login', async ({ connection, username, password }, resolve, reject) => {
    const clientIp = connection.ip || 'unknown';

    try {
        if (isIpBlocked(clientIp)) {
            console.warn(`[ClicFast] 🚫 IP temporariamente bloqueado por excesso de falhas: ${clientIp}`);
            return reject(new Error('Muitas tentativas inválidas. Aguarde alguns minutos.'));
        }

        const cleanUser = String(username || '').trim();
        const cleanPass = String(password || '').trim();

        const { data: cred, error: credErr } = await supabase
            .from('event_ftp_credentials')
            .select('*')
            .eq('ftp_username', cleanUser)
            .maybeSingle();

        if (credErr || !cred) {
            recordFailedLogin(clientIp);
            return reject(new Error('Usuário ou senha ClicFast inválidos.'));
        }

        if (!cred.is_enabled) {
            return reject(new Error('O ClicFast está pausado para este evento no painel FotoClic.'));
        }

        const expectedPassword = decryptSecret(cred.ftp_password_encrypted);
        if (!safeEqual(cleanPass, expectedPassword)) {
            recordFailedLogin(clientIp);
            return reject(new Error('Usuário ou senha ClicFast inválidos.'));
        }

        const { data: event } = await supabase
            .from('events')
            .select('id, name, category_id')
            .eq('id', cred.event_id)
            .maybeSingle();

        if (!event) {
            return reject(new Error('Evento associado a este acesso não existe mais.'));
        }

        const sessionRoot = createSessionSandboxDir();
        const sandboxFs = new CameraSandboxFileSystem(connection, {
            sessionRoot,
            credential: cred,
            event,
            processor,
            clientIp,
        });

        connection.once('close', () => {
            // Limpa pasta da sessão após 15s (dando folga caso alguma foto esteja finalizando leitura)
            setTimeout(() => {
                fsPromises.rm(sessionRoot, { recursive: true, force: true }).catch(() => {});
            }, 15_000);
        });

        console.log(`[ClicFast] 📸 Câmera conectada: user=${cleanUser} event="${event.name}" ip=${clientIp}`);
        return resolve({ fs: sandboxFs });
    } catch (err) {
        console.error('[ClicFast Login Error]:', err.message);
        return reject(new Error('Erro interno na autenticação ClicFast.'));
    }
});

// Servidor HTTP leve de Health Check (para monitoramento e Central de Saúde)
const startedAt = Date.now();
const healthServer = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/') {
        const stats = processor.getStats();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
            ok: true,
            service: 'fotoclic-clicfast',
            ftpPort: FTP_PORT,
            pasvUrl: PASV_URL,
            tlsEnabled: Boolean(tlsOptions),
            uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
            ...stats,
        }));
    }
    res.writeHead(404);
    res.end('Not Found');
});

ftpServer.listen().then(() => {
    console.log(`[ClicFast] ⚡ Servidor FTP rodando em 0.0.0.0:${FTP_PORT} (PASV: ${PASV_URL} portas ${PASV_MIN}-${PASV_MAX})`);
});

healthServer.listen(HEALTH_PORT, '0.0.0.0', () => {
    console.log(`[ClicFast] 🏥 Health Check HTTP ativo na porta ${HEALTH_PORT}`);
});
