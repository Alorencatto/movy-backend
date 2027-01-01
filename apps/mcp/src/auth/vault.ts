import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Stored strictly in the local vault.
 * Password and accessToken are NEVER persisted here.
 */
export interface VaultSessionData {
  refreshToken: string;
  apiBaseUrl: string;
  userId: string;
  email: string;
  name?: string;
  roles: string[];
  savedAt: string;
}

export interface TokenVault {
  load(): Promise<VaultSessionData | null>;
  save(data: VaultSessionData): Promise<void>;
  clear(): Promise<void>;
}

interface EncryptedEnvelope {
  v: 1;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

export function getDefaultVaultPath(): string {
  const custom = process.env.MOVY_MCP_VAULT_PATH?.trim();
  if (custom) {
    return custom;
  }
  const configHome = process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config');
  return join(configHome, 'movy-mcp', 'session.enc.json');
}

export class EncryptedFileTokenVault implements TokenVault {
  private readonly filePath: string;
  private readonly keyMaterial: string;

  constructor(filePath: string = getDefaultVaultPath(), keyMaterial?: string) {
    this.filePath = filePath;
    this.keyMaterial =
      keyMaterial ??
      process.env.MOVY_MCP_VAULT_KEY ??
      `movy-mcp-vault:${userInfo().username}@${hostname()}:${homedir()}`;
  }

  async load(): Promise<VaultSessionData | null> {
    if (!existsSync(this.filePath)) {
      return null;
    }

    const raw = readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw) as EncryptedEnvelope;
    if (parsed.v !== 1 || !parsed.salt || !parsed.iv || !parsed.tag || !parsed.ciphertext) {
      return null;
    }

    const key = scryptSync(this.keyMaterial, Buffer.from(parsed.salt, 'base64'), 32);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.ciphertext, 'base64')),
      decipher.final(),
    ]);

    const data = JSON.parse(decrypted.toString('utf8')) as Record<string, unknown>;
    if (typeof data.refreshToken !== 'string' || typeof data.apiBaseUrl !== 'string') {
      return null;
    }

    return {
      refreshToken: data.refreshToken,
      apiBaseUrl: data.apiBaseUrl,
      userId: String(data.userId ?? ''),
      email: String(data.email ?? ''),
      name: typeof data.name === 'string' ? data.name : undefined,
      roles: Array.isArray(data.roles) ? data.roles.map(String) : [],
      savedAt: typeof data.savedAt === 'string' ? data.savedAt : new Date().toISOString(),
    };
  }

  async save(data: VaultSessionData): Promise<void> {
    // Explicitly pick only allowed fields so password/accessToken can never leak onto disk.
    const sanitized: VaultSessionData = {
      refreshToken: data.refreshToken,
      apiBaseUrl: data.apiBaseUrl,
      userId: data.userId,
      email: data.email,
      ...(data.name ? { name: data.name } : {}),
      roles: [...data.roles],
      savedAt: data.savedAt,
    };

    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = scryptSync(this.keyMaterial, salt, 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(sanitized), 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    const envelope: EncryptedEnvelope = {
      v: 1,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };

    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.filePath, JSON.stringify(envelope, null, 2), { mode: 0o600 });
    try {
      chmodSync(this.filePath, 0o600);
    } catch {
      // Ignore chmod failure on platforms that do not support POSIX modes.
    }
  }

  async clear(): Promise<void> {
    if (existsSync(this.filePath)) {
      rmSync(this.filePath, { force: true });
    }
  }
}

export class MemoryTokenVault implements TokenVault {
  private data: VaultSessionData | null = null;

  async load(): Promise<VaultSessionData | null> {
    return this.data ? { ...this.data, roles: [...this.data.roles] } : null;
  }

  async save(data: VaultSessionData): Promise<void> {
    this.data = {
      refreshToken: data.refreshToken,
      apiBaseUrl: data.apiBaseUrl,
      userId: data.userId,
      email: data.email,
      ...(data.name ? { name: data.name } : {}),
      roles: [...data.roles],
      savedAt: data.savedAt,
    };
  }

  async clear(): Promise<void> {
    this.data = null;
  }
}
