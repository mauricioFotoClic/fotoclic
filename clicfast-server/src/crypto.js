import crypto from 'crypto';

function getMasterKeyBuffer() {
    const dedicated = (process.env.VAULT_MASTER_KEY || '').trim();
    const seed = dedicated || `${(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()}::fotoclic-vault-aes256-v1`;
    if (!seed || seed.startsWith('::')) {
        throw new Error('VAULT_MASTER_KEY ou SUPABASE_SERVICE_ROLE_KEY ausente para descriptografia.');
    }
    return crypto.createHash('sha256').update(seed, 'utf8').digest();
}

export function decryptSecret(encryptedPayload) {
    if (!encryptedPayload || typeof encryptedPayload !== 'string') return '';
    const parts = encryptedPayload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
        throw new Error('Formato de senha criptografada inválido.');
    }
    const key = getMasterKeyBuffer();
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function safeEqual(a, b) {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}
