import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { FileSystem } from 'ftp-srv';

/**
 * FileSystem isolado e tolerante a câmeras profissionais (Canon, Sony, Nikon, Fuji).
 * - Aceita criação de subpastas (ex.: /DCIM/100CANON) sem erro.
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
        const { fsPath, clientPath } = this._resolvePath(fileName);
        fs.mkdirSync(path.dirname(fsPath), { recursive: true });

        const uniqueTempPath = path.join(
            this.sessionRoot,
            `upload_${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_')}`
        );

        const stream = fs.createWriteStream(uniqueTempPath, {
            flags: append ? 'a+' : 'w+',
            start,
        });

        stream.once('finish', () => {
            this.processor.enqueue({
                tempFilePath: uniqueTempPath,
                originalFileName: path.basename(fileName),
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
        // Modo seguro: câmeras/clientes FTP não apagam fotos publicadas
        return Promise.resolve();
    }
}

export function createSessionSandboxDir() {
    const dir = path.join(os.tmpdir(), 'fotoclic-clicfast', `sess_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}
