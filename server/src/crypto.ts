import crypto from 'crypto';
import { JWT_SECRET } from './authConfig';
import { redactSecrets } from './logRedaction';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // Standard for AES-GCM
const AUTH_TAG_LENGTH = 16;

const PLACEHOLDER_ENCRYPTION_SECRETS = new Set([
    'your_encryption_secret_here',
    'your_jwt_secret_key_here',
    'a-very-secret-and-secure-key-that-you-should-change',
    'crystal_default_jwt_secret_dev_key',
    'changeme',
]);

export class DecryptionError extends Error {
    constructor(message = 'Failed to decrypt stored credential.') {
        super(message);
        this.name = 'DecryptionError';
    }
}

export const validateEncryptionConfig = (env: NodeJS.ProcessEnv = process.env): void => {
    const configured = env.ENCRYPTION_SECRET?.trim();
    if (env.NODE_ENV === 'production') {
        if (configured) {
            if (configured.length < 16 || PLACEHOLDER_ENCRYPTION_SECRETS.has(configured)) {
                throw new Error('ENCRYPTION_SECRET must not be a placeholder and must be at least 16 characters in production.');
            }
        } else {
            console.warn(
                '⚠️  [CRYPTO WARNING] ENCRYPTION_SECRET is not set in production; falling back to JWT_SECRET. ' +
                'Set a dedicated ENCRYPTION_SECRET so rotating JWT_SECRET does not break decryption of stored secrets.'
            );
        }
    }
};

validateEncryptionConfig();

const getEncryptionKey = (): Buffer => {
    const secret = (process.env.ENCRYPTION_SECRET || process.env.JWT_SECRET || JWT_SECRET).trim();
    return crypto.createHash('sha256').update(secret).digest();
};

export const encryptSecret = (text: string): string => {
    if (!text || typeof text !== 'string') return '';
    const iv = crypto.randomBytes(IV_LENGTH);
    const key = getEncryptionKey();
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    
    return `${iv.toString('hex')}:${authTag}:${encrypted}`;
};

export const decryptSecretStrict = (cipherText: string): string => {
    if (!cipherText || typeof cipherText !== 'string') return '';
    if (!cipherText.includes(':')) {
        // Unencrypted legacy string
        return cipherText;
    }

    const parts = cipherText.split(':');
    if (parts.length !== 3) {
        throw new DecryptionError('Encrypted secret format is invalid.');
    }

    const [ivHex, authTagHex, encryptedHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
        throw new DecryptionError('Encrypted secret IV or authentication tag has an invalid length.');
    }

    try {
        const key = getEncryptionKey();
        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
        decipher.setAuthTag(authTag);

        let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
    } catch {
        throw new DecryptionError('Unable to authenticate or decrypt stored secret.');
    }
};

export const decryptSecret = (cipherText: string): string => {
    try {
        return decryptSecretStrict(cipherText);
    } catch (err) {
        console.error('Failed to decrypt secret:', redactSecrets(err));
        return '';
    }
};

export const sanitizeConnection = (connection: any): any => {
    if (!connection || typeof connection !== 'object') return connection;
    const sanitized = { ...connection };
    if (sanitized.clientCertificate) {
        // Store encrypted version in DB if needed, but do not expose raw PEM key to client
        if (!sanitized.clientCertificate.includes(':')) {
            sanitized.encryptedClientCertificate = encryptSecret(sanitized.clientCertificate);
        } else {
            sanitized.encryptedClientCertificate = sanitized.clientCertificate;
        }
        sanitized.clientCertificate = '[SERVER_CONFIGURED_ENCRYPTED]';
    }
    return sanitized;
};

/**
 * Files at rest (tax documents). Layout: 12-byte IV, 16-byte auth tag, then the ciphertext. `context` is bound in as
 * additional data, so a file copied to another owner or name on disk will not decrypt.
 */
export const encryptBuffer = (data: Buffer, context: string): Buffer => {
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, getEncryptionKey(), iv, { authTagLength: AUTH_TAG_LENGTH });
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
};

export const decryptBuffer = (blob: Buffer, context: string): Buffer | null => {
    if (blob.length < IV_LENGTH + AUTH_TAG_LENGTH) return null;
    try {
        const decipher = crypto.createDecipheriv(ALGORITHM, getEncryptionKey(), blob.subarray(0, IV_LENGTH), { authTagLength: AUTH_TAG_LENGTH });
        decipher.setAAD(Buffer.from(context, 'utf8'));
        decipher.setAuthTag(blob.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH));
        return Buffer.concat([decipher.update(blob.subarray(IV_LENGTH + AUTH_TAG_LENGTH)), decipher.final()]);
    } catch {
        return null;
    }
};
