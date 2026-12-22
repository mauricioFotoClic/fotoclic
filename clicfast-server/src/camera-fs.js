import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { FileSystem } from 'ftp-srv';
import { isSupportedExtension } from './processor.js';

/**
 * FileSystem isolado e tolerante a câmeras profissionais (Canon, Sony, Nikon, Fuji).
 * - Aceita criação de subpastas (ex.: /DCIM/100CANON) sem erro.
 * - Rejeita IMEDIATAMENTE extensões não suportadas (ex.: RAW .ARW/.CR3/.NEF) antes de transferir bytes.
 * - Cada sessão escreve em sandbox temporário isolado e enfileira no ClicFastProcessor ao terminar.
 * - Não expõe arquivos de outros usuários nem permite exclusão remota.
 */
export class CameraSandboxFileSystem extends FileSystem {
    constructor(connection, { sessionRoot, credential, event, processor, clientIp }) {
        super(connection, { root: sessionRoot, cwd: '/' });
        this.sessionRoot = sessionRoot;
        this.credential = credential;
        this.event = event;
        this.processor = processor;
        this.clientIp = clientIp;
        fs.mkdirSync(sessionRoot, { recursive: true });
    }

    write(fileName, { append = false, start = undefined } = {}) {
        const baseName = path.basename(String(fileName || ''));
        const ext = path.extname(baseName).toLowerCase();

        // Ignora silenciosamente metadados ocultos (macOS/câmera) sem poluir logs
        if (!baseName.startsWith('.') && !baseName.startsWith('._') && !isSupportedExtension(ext)) {
            const msg = `Formato não suportado (${ext || 'sem extensão'}). Envie fotos (JPG, PNG, WebP) ou vídeos (MP4, MOV, WebM).`;
            this.processor.logImmediateRejection({
                credential: this.credential,
                fileName: baseName,
                clientIp: this.clientIp,
                reason: msg,
            }).catch(() => {});
            const err = new Error(msg);
            err.code = 553;
            throw err;
        }

        const { fsPath, clientPath } = this._resolvePath(fileName);
        fs.mkdirSync(path.dirname(fsPath), { recursive: true });

        const uniqueTempPath = path.join(
            this.sessionRoot,
            `upload_${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${baseName.replace(/[^a-zA-Z0-9._-]/g, '_')}`
        );

        const stream = fs.createWriteStream(uniqueTempPath, {
            flags: append ? 'a+' : 'w+',
            start,
        });

        stream.once('finish', () => {
            this.processor.enqueue({
                tempFilePath: uniqueTempPath,
                originalFileName: baseName,
                credential: this.credential,
                event: this.event,
                clientIp: this.clientIp,
            });
        });

        return { stream, clientPath };
    }

    mkdir(pathName) {
        const { fsPath } = this._resolvePath(pathName);
        return fsPromises.mkdir(fsPath, { recursive: true }).then(() => pathName);
    }

    delete() {
        // Modo seguro: câmeras/clientes FTP não apagam arquivos publicados
        return Promise.resolve();
    }
}

export function createSessionSandboxDir() {
    const dir = path.join(os.tmpdir(), 'fotoclic-clicfast', `sess_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}
