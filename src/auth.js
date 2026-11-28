import crypto from 'node:crypto';
import fs from 'node:fs';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import {
  InvalidClientError,
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidRequestError,
  InvalidTokenError,
  OAuthError,
  ServerError,
  TooManyRequestsError,
  UnsupportedGrantTypeError
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { BUILTIN_OAUTH_PROVIDERS, atomicWriteFileSync } from './config.js';
import { getServerMessages, normalizeLanguage } from './i18n.js';
import { renderConsentPage } from './templates/consentPage.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const CLIENT_IDLE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DYNAMIC_CLIENTS = 500;
const DEFAULT_ACCESS_TOKEN_TTL_SEC = 6 * 60 * 60;
const REFRESH_GRACE_WINDOW_MS = 60 * 1000;
const MAX_CONFIRM_PIN_ATTEMPTS = 5;
const TOKEN_HASH_PREFIX = 'sha256:';

function hashTokenKey(token) {
  const raw = String(token || '');
  if (raw.startsWith(TOKEN_HASH_PREFIX) && /^sha256:[0-9a-f]{64}$/i.test(raw)) {
    return raw.toLowerCase();
  }
  return `${TOKEN_HASH_PREFIX}${crypto.createHash('sha256').update(raw, 'utf8').digest('hex')}`;
}

function resolveAccessTokenTtlSec() {
  const raw = process.env.MCP_ACCESS_TOKEN_TTL_SEC;
  if (raw !== undefined && String(raw).trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.max(60, Math.min(Math.floor(parsed), 90 * 24 * 60 * 60));
    }
  }
  return DEFAULT_ACCESS_TOKEN_TTL_SEC;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function base64UrlSha256(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('base64url');
}

export function getPublicOrigin(req, configManager) {
  if (process.env.MCP_PUBLIC_URL) {
    return new URL(process.env.MCP_PUBLIC_URL).origin;
  }
  const configuredUrl = configManager?.get?.()?.tunnel?.publicUrl;
  if (configuredUrl) {
    try {
      return new URL(configuredUrl).origin;
    } catch {
      // Ignore malformed persisted publicUrl and fall back to request headers.
    }
  }
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:3333')
    .split(',')[0]
    .trim();
  return `${proto}://${rawHost}`;
}

export function isLoopbackRedirect(uri) {
  try {
    const parsed = new URL(uri);
    return LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

export function redirectUriMatches(requested, registered) {
  if (requested === registered) return true;
  let reqUrl;
  let regUrl;
  try {
    reqUrl = new URL(requested);
    regUrl = new URL(registered);
  } catch {
    return false;
  }
  if (!LOOPBACK_HOSTS.has(reqUrl.hostname) || !LOOPBACK_HOSTS.has(regUrl.hostname)) {
    return false;
  }
  // RFC 8252 Section 7.3: loopback native clients may use dynamic ephemeral ports.
  return (
    reqUrl.protocol === regUrl.protocol &&
    reqUrl.hostname === regUrl.hostname &&
    reqUrl.pathname === regUrl.pathname &&
    reqUrl.search === regUrl.search
  );
}

function matchesOriginOrPrefix(parsedUri, allowedEntry) {
  if (!allowedEntry) return false;
  try {
    const allowedUrl = new URL(allowedEntry);
    if (parsedUri.origin !== allowedUrl.origin) return false;
    if (!allowedUrl.pathname || allowedUrl.pathname === '/') {
      return true;
    }
    return parsedUri.pathname === allowedUrl.pathname || parsedUri.pathname.startsWith(`${allowedUrl.pathname}/`);
  } catch {
    return false;
  }
}

function isAllowedDcrRedirectUri(uri, allowedEntries) {
  try {
    const parsed = new URL(uri);
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)) return true;
    if (parsed.protocol !== 'https:') return false;
    return allowedEntries.some((entry) => matchesOriginOrPrefix(parsed, entry));
  } catch {
    return false;
  }
}

export function isGoogleRedirectUri(uri) {
  try {
    const host = new URL(String(uri || '')).hostname.toLowerCase();
    return (
      host === 'google.com' ||
      host.endsWith('.google.com') ||
      host === 'googleusercontent.com' ||
      host.endsWith('.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

export function resolveProtectedResourcePath(subpath) {
  const clean = String(subpath || '').split('?')[0].replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/mcp') return '/mcp';
  if (clean === '/mcp/gemini') return '/mcp/gemini';
  const slotMatch = /^\/mcp\/gemini\/([a-zA-Z0-9_-]{1,32})$/.exec(clean);
  if (slotMatch) return `/mcp/gemini/${slotMatch[1]}`;
  return null;
}

function inferProviderLabelFromUri(uri) {
  try {
    const host = new URL(uri).hostname.toLowerCase();
    if (host.includes('googleusercontent.com') || host.includes('google.com')) return 'Gemini';
    if (host.includes('claude.ai') || host.includes('anthropic.com')) return 'Claude';
    if (host.includes('chatgpt.com') || host.includes('openai.com')) return 'ChatGPT';
    if (LOOPBACK_HOSTS.has(host)) return 'Cliente Local';
    return host;
  } catch {
    return 'Cliente OAuth';
  }
}

function extractClientCredentials(req) {
  const authHeader = req.headers.authorization;
  let clientId = req.body?.client_id;
  let clientSecret = req.body?.client_secret;

  if ((!clientId || !clientSecret) && typeof authHeader === 'string' && authHeader.startsWith('Basic ')) {
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep !== -1) {
      const basicId = decodeURIComponent(decoded.slice(0, sep));
      const basicSecret = decodeURIComponent(decoded.slice(sep + 1));
      if (!clientId) clientId = basicId;
      if (!clientSecret) clientSecret = basicSecret;
    }
  }
  return { clientId, clientSecret };
}

/**
 * Implements provider-agnostic MCP OAuth 2.1 Authorization Server + Static Bearer API Key verification.
 */
export class McpOAuthService {
  constructor(configManager, options = {}) {
    this.configManager = configManager;
    this.logger = typeof options.logger === 'function' ? options.logger : () => {};
    this.stateFile = configManager.authFile;
    this.pendingAuths = new Map();
    this.authCodes = new Map();
    this.recentRefreshRotations = new Map();
    this.state = this.#loadState();
    this.clientsStore = {
      getClient: (clientId) => this.getClient(clientId),
      registerClient: (clientInfo) => this.registerClient(clientInfo)
    };
  }

  #isClientGemini(client, redirectUri) {
    if (redirectUri && isGoogleRedirectUri(redirectUri)) return true;
    if (Array.isArray(client?.redirect_uris) && client.redirect_uris.some(isGoogleRedirectUri)) return true;
    return /^google\b|gemini/i.test(String(client?.client_name || '').trim());
  }

  #loadState() {
    let data = { clients: {}, accessTokens: {}, refreshTokens: {} };
    if (fs.existsSync(this.stateFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
        data = {
          clients: parsed.clients || {},
          accessTokens: parsed.accessTokens || {},
          refreshTokens: parsed.refreshTokens || {}
        };
      } catch {
        data = { clients: {}, accessTokens: {}, refreshTokens: {} };
      }
    }
    let migrated = false;
    const migrateMap = (mapObj) => {
      const next = {};
      for (const [key, info] of Object.entries(mapObj || {})) {
        if (!info) continue;
        const hashedKey = hashTokenKey(key);
        if (hashedKey !== key) migrated = true;
        next[hashedKey] = info;
      }
      return next;
    };
    data.accessTokens = migrateMap(data.accessTokens);
    data.refreshTokens = migrateMap(data.refreshTokens);
    this.#pruneExpired(data);
    if (migrated && fs.existsSync(this.stateFile)) {
      try {
        atomicWriteFileSync(this.stateFile, JSON.stringify(data, null, 2));
      } catch {
        // Ignore write error during migration; in-memory state is already hashed.
      }
    }
    return data;
  }

  #pruneExpired(target = this.state) {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [token, info] of Object.entries(target.accessTokens)) {
      if (!info || info.expiresAt <= nowSec) delete target.accessTokens[token];
    }
    for (const [token, info] of Object.entries(target.refreshTokens)) {
      if (!info || info.expiresAt <= nowSec) delete target.refreshTokens[token];
    }

    const clientsWithTokens = new Set(
      [...Object.values(target.accessTokens), ...Object.values(target.refreshTokens)]
        .filter(Boolean)
        .map((record) => record.clientId)
    );
    const nowMs = Date.now();
    for (const [clientId, client] of Object.entries(target.clients)) {
      const lastUsedAt = Number(client?._lastUsedAt);
      if (!Number.isFinite(lastUsedAt) || nowMs - lastUsedAt <= CLIENT_IDLE_TTL_MS) continue;
      if (!clientsWithTokens.has(clientId)) delete target.clients[clientId];
    }
  }

  #saveState() {
    this.#pruneExpired();
    atomicWriteFileSync(this.stateFile, JSON.stringify(this.state, null, 2));
  }

  getAllowedStaticOrigins() {
    const builtin = BUILTIN_OAUTH_PROVIDERS.map((p) => p.origin);
    const custom = this.configManager.get().oauth?.allowedRedirectOrigins || [];
    return Array.from(new Set([...builtin, ...custom]));
  }

  getStaticClient() {
    const { client_id, client_secret } = this.configManager.get().staticClient;
    return {
      client_id,
      client_secret,
      client_name: 'Conector OAuth Estático (Multi-Proveedor)',
      redirect_uris: this.getAllowedStaticOrigins(),
      grant_types: ['authorization_code', 'refresh_token', 'client_credentials'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_post',
      isStatic: true
    };
  }

  getClient(clientId) {
    if (!clientId) return undefined;
    const staticClient = this.getStaticClient();
    if (clientId === staticClient.client_id) {
      return staticClient;
    }
    return this.state.clients[clientId];
  }

  registerClient(clientInfo) {
    const redirectUris = Array.isArray(clientInfo.redirect_uris) ? clientInfo.redirect_uris : [];
    const allowedEntries = this.getAllowedStaticOrigins();
    if (!redirectUris.length || redirectUris.some((uri) => !isAllowedDcrRedirectUri(uri, allowedEntries))) {
      throw new InvalidClientMetadataError(
        'redirect_uris solo puede incluir HTTPS de proveedores permitidos o HTTP en loopback.'
      );
    }

    this.#pruneExpired();
    if (Object.keys(this.state.clients).length >= MAX_DYNAMIC_CLIENTS) {
      throw new InvalidClientMetadataError('El servidor alcanzó el límite de clientes OAuth registrados.');
    }
    const isGemini = this.#isClientGemini(clientInfo);
    this.state.clients[clientInfo.client_id] = {
      ...clientInfo,
      _isGemini: isGemini,
      _lastUsedAt: Date.now()
    };
    this.#saveState();
    this.logger('info', 'auth', `DCR /register: ${clientInfo.client_name || clientInfo.client_id}${isGemini ? ' [Gemini]' : ''}`);
    return clientInfo;
  }

  isRedirectAllowedForClient(client, requestedUri) {
    if (!requestedUri) return false;
    let parsed;
    try {
      parsed = new URL(requestedUri);
    } catch {
      return false;
    }

    if (client.isStatic) {
      if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)) return true;
      const allowedEntries = this.getAllowedStaticOrigins();
      return allowedEntries.some((entry) => matchesOriginOrPrefix(parsed, entry));
    }
    return Array.isArray(client.redirect_uris) && client.redirect_uris.some((reg) => redirectUriMatches(requestedUri, reg));
  }

  async verifyAccessToken(token) {
    const apiKeyRecord = this.configManager.findApiKeyByToken?.(token);
    if (apiKeyRecord) {
      return {
        token,
        clientId: `apikey:${apiKeyRecord.id}`,
        clientName: apiKeyRecord.name,
        scopes: apiKeyRecord.scopes || ['mcp:tools'],
        isGemini: /^google\b|gemini/i.test(String(apiKeyRecord.name || '').trim()),
        expiresAt: Math.floor(Date.now() / 1000) + 86400
      };
    }

    const tokenKey = hashTokenKey(token);
    const record = this.state.accessTokens[tokenKey];
    if (!record) {
      throw new InvalidTokenError('Token inválido o revocado.');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (record.expiresAt <= nowSec) {
      delete this.state.accessTokens[tokenKey];
      this.#saveState();
      throw new InvalidTokenError('Token expirado.');
    }
    const registeredClient = this.state.clients[record.clientId];
    let clientName = record.clientName;
    if (!clientName || clientName === record.clientId) {
      if (registeredClient?.client_name) {
        clientName = registeredClient.client_name;
      } else if (registeredClient?.redirect_uris?.[0]) {
        clientName = inferProviderLabelFromUri(registeredClient.redirect_uris[0]);
      } else if (record.isGemini) {
        clientName = 'Gemini';
      } else {
        clientName = record.clientId;
      }
    }
    const isGemini = Boolean(
      record.isGemini ||
      registeredClient?._isGemini ||
      /^google\b|gemini/i.test(String(clientName || '').trim()) ||
      (Array.isArray(registeredClient?.redirect_uris) && registeredClient.redirect_uris.some(isGoogleRedirectUri))
    );
    return {
      token,
      clientId: record.clientId,
      clientName,
      scopes: record.scopes || [],
      isGemini,
      expiresAt: record.expiresAt,
      ...(record.resource ? { resource: new URL(record.resource) } : {})
    };
  }

  revokeAllTokens({ clearDynamicClients = false } = {}) {
    this.state.accessTokens = {};
    this.state.refreshTokens = {};
    if (clearDynamicClients) {
      this.state.clients = {};
    }
    this.authCodes.clear();
    this.pendingAuths.clear();
    this.recentRefreshRotations.clear();
    this.#saveState();
  }

  listOAuthClients() {
    this.#pruneExpired();
    const staticClient = this.getStaticClient();
    const tokenStats = new Map();

    const ensureStats = (clientId) => {
      if (!tokenStats.has(clientId)) {
        tokenStats.set(clientId, {
          accessTokenCount: 0,
          refreshTokenCount: 0,
          maxExpiresAt: 0,
          clientName: '',
          isGemini: false
        });
      }
      return tokenStats.get(clientId);
    };

    for (const info of Object.values(this.state.accessTokens)) {
      if (!info?.clientId) continue;
      const st = ensureStats(info.clientId);
      st.accessTokenCount += 1;
      if (Number(info.expiresAt) > st.maxExpiresAt) st.maxExpiresAt = Number(info.expiresAt);
      if (info.clientName && !st.clientName) st.clientName = info.clientName;
      if (info.isGemini) st.isGemini = true;
    }

    for (const info of Object.values(this.state.refreshTokens)) {
      if (!info?.clientId) continue;
      const st = ensureStats(info.clientId);
      st.refreshTokenCount += 1;
      if (Number(info.expiresAt) > st.maxExpiresAt) st.maxExpiresAt = Number(info.expiresAt);
      if (info.clientName && !st.clientName) st.clientName = info.clientName;
      if (info.isGemini) st.isGemini = true;
    }

    const allClientIds = new Set([
      ...Object.keys(this.state.clients || {}),
      ...tokenStats.keys()
    ]);

    const items = [];
    for (const clientId of allClientIds) {
      const isStatic = clientId === staticClient.client_id;
      const client = isStatic ? staticClient : this.state.clients[clientId];
      const st = tokenStats.get(clientId) || {
        accessTokenCount: 0,
        refreshTokenCount: 0,
        maxExpiresAt: 0,
        clientName: '',
        isGemini: false
      };
      const redirectUris = Array.isArray(client?.redirect_uris) ? [...client.redirect_uris] : [];
      let clientName = client?.client_name || st.clientName || '';
      if (!clientName || clientName === clientId) {
        if (redirectUris[0]) {
          clientName = inferProviderLabelFromUri(redirectUris[0]);
        } else if (isStatic) {
          clientName = staticClient.client_name || 'Static OAuth Client';
        } else {
          clientName = clientId;
        }
      }
      const isGemini = Boolean(
        st.isGemini ||
        client?._isGemini ||
        redirectUris.some(isGoogleRedirectUri)
      );
      const lastUsedMs = Number(client?._lastUsedAt || 0);
      const issuedAtSec = Number(client?.client_id_issued_at || 0);
      items.push({
        clientId,
        clientName,
        isStatic,
        isGemini,
        redirectUris,
        accessTokenCount: st.accessTokenCount,
        refreshTokenCount: st.refreshTokenCount,
        lastUsedAt: lastUsedMs > 0 ? new Date(lastUsedMs).toISOString() : null,
        issuedAt: issuedAtSec > 0 ? new Date(issuedAtSec * 1000).toISOString() : null,
        nextExpiryAt: st.maxExpiresAt > 0 ? new Date(st.maxExpiresAt * 1000).toISOString() : null
      });
    }

    items.sort((a, b) => {
      const activeA = a.accessTokenCount + a.refreshTokenCount;
      const activeB = b.accessTokenCount + b.refreshTokenCount;
      if (activeA !== activeB) return activeB - activeA;
      const timeA = a.lastUsedAt ? Date.parse(a.lastUsedAt) : 0;
      const timeB = b.lastUsedAt ? Date.parse(b.lastUsedAt) : 0;
      if (timeA !== timeB) return timeB - timeA;
      return a.clientName.localeCompare(b.clientName);
    });

    return items;
  }

  revokeClient(clientId, { removeClient = false } = {}) {
    const cleanId = String(clientId || '').trim();
    if (!cleanId) {
      throw new Error('clientId requerido.');
    }
    const staticClient = this.getStaticClient();
    const isStatic = cleanId === staticClient.client_id;
    let revokedAccessTokens = 0;
    let revokedRefreshTokens = 0;

    for (const [token, info] of Object.entries(this.state.accessTokens)) {
      if (info?.clientId === cleanId) {
        delete this.state.accessTokens[token];
        revokedAccessTokens += 1;
      }
    }
    for (const [token, info] of Object.entries(this.state.refreshTokens)) {
      if (info?.clientId === cleanId) {
        delete this.state.refreshTokens[token];
        revokedRefreshTokens += 1;
      }
    }
    for (const [code, info] of this.authCodes.entries()) {
      if (info?.clientId === cleanId) this.authCodes.delete(code);
    }
    for (const [reqId, info] of this.pendingAuths.entries()) {
      if (info?.clientId === cleanId) this.pendingAuths.delete(reqId);
    }
    for (const [oldTok, entry] of this.recentRefreshRotations.entries()) {
      if (entry?.clientId === cleanId) this.recentRefreshRotations.delete(oldTok);
    }

    let removedClient = false;
    if (removeClient && !isStatic && this.state.clients[cleanId]) {
      delete this.state.clients[cleanId];
      removedClient = true;
    }

    this.#saveState();
    return {
      clientId: cleanId,
      revokedAccessTokens,
      revokedRefreshTokens,
      removedClient
    };
  }

  pruneUnusedClients() {
    this.#pruneExpired();
    const clientsWithTokens = new Set([
      ...Object.values(this.state.accessTokens).map((t) => t?.clientId).filter(Boolean),
      ...Object.values(this.state.refreshTokens).map((t) => t?.clientId).filter(Boolean)
    ]);
    let removedCount = 0;
    for (const clientId of Object.keys(this.state.clients || {})) {
      if (!clientsWithTokens.has(clientId)) {
        delete this.state.clients[clientId];
        removedCount += 1;
      }
    }
    if (removedCount > 0) {
      this.#saveState();
    }
    return { removedCount };
  }

  activeSessionCount() {
    this.#pruneExpired();
    return Object.keys(this.state.accessTokens).length;
  }

  #markClientUsed(clientId) {
    const client = this.state.clients[clientId];
    if (client) client._lastUsedAt = Date.now();
  }

  #issueTokenPair({ clientId, clientName, scopes, resource, includeRefresh = true, isGemini = false }) {
    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = crypto.randomBytes(32).toString('base64url');
    const accessTtl = resolveAccessTokenTtlSec();

    this.state.accessTokens[hashTokenKey(accessToken)] = {
      clientId,
      clientName: clientName || clientId,
      scopes,
      resource,
      isGemini: Boolean(isGemini),
      expiresAt: nowSec + accessTtl
    };

    const payload = {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: accessTtl,
      scope: scopes.join(' ')
    };

    if (includeRefresh) {
      const refreshToken = crypto.randomBytes(32).toString('base64url');
      const refreshTtl = Math.max(30 * 24 * 60 * 60, accessTtl * 2);
      this.state.refreshTokens[hashTokenKey(refreshToken)] = {
        clientId,
        clientName: clientName || clientId,
        scopes,
        resource,
        isGemini: Boolean(isGemini),
        expiresAt: nowSec + refreshTtl
      };
      payload.refresh_token = refreshToken;
    }

    this.#markClientUsed(clientId);
    this.#saveState();
    return payload;
  }

  #renderConsentPage({ requestId, client, redirectUri, errorMessage, lang, langSwitchQuery = '' }) {
    const cfg = this.configManager.get();
    const effectiveLang = normalizeLanguage(lang || cfg.ui?.language);
    const providerLabel = inferProviderLabelFromUri(redirectUri);

    return renderConsentPage({
      lang: effectiveLang,
      requestId,
      client,
      providerLabel,
      redirectUri,
      activeWorkspace: cfg.activeWorkspace,
      permissions: cfg.permissions,
      operatorEnabled: Boolean(cfg.operator?.enabled),
      errorMessage,
      langSwitchQuery
    });
  }

  createAuthRouter() {
    const router = express.Router();

    const metadataCors = cors();
    const sendAuthServerMetadata = (req, res) => {
      const origin = getPublicOrigin(req, this.configManager);
      res.status(200).json({
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        registration_endpoint: `${origin}/register`,
        revocation_endpoint: `${origin}/revoke`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic', 'none'],
        revocation_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        scopes_supported: ['mcp:tools']
      });
    };

    router.use('/.well-known/oauth-protected-resource', metadataCors, (req, res, next) => {
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return next();
      }
      const resourcePath = resolveProtectedResourcePath(req.path);
      if (!resourcePath) {
        return res.status(404).json({ error: 'not_found' });
      }
      const origin = getPublicOrigin(req, this.configManager);
      return res.status(200).json({
        resource: `${origin}${resourcePath}`,
        authorization_servers: [origin],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp:tools'],
        resource_name: resourcePath.startsWith('/mcp/gemini')
          ? 'PC Workspace & Operator MCP (Gemini)'
          : 'PC Workspace & Operator MCP'
      });
    });
    router.options('/.well-known/oauth-authorization-server', metadataCors);
    router.get('/.well-known/oauth-authorization-server', metadataCors, sendAuthServerMetadata);
    router.options('/.well-known/openid-configuration', metadataCors);
    router.get('/.well-known/openid-configuration', metadataCors, sendAuthServerMetadata);

    const registerLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 20,
      standardHeaders: true,
      legacyHeaders: false,
      message: new TooManyRequestsError('Demasiados registros de clientes OAuth. Intenta más tarde.').toResponseObject()
    });
    router.use('/register', registerLimiter, clientRegistrationHandler({ clientsStore: this.clientsStore }));

    const authLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 80,
      standardHeaders: true,
      legacyHeaders: false,
      message: new TooManyRequestsError('Demasiados intentos de autorización').toResponseObject()
    });

    router.get('/authorize', authLimiter, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const { client_id, redirect_uri, response_type, code_challenge, code_challenge_method, scope, state, resource } = req.query;

      const client = this.getClient(String(client_id || ''));
      if (!client) {
        return res.status(400).json(new InvalidClientError('client_id inválido o no registrado.').toResponseObject());
      }

      const resolvedRedirect = redirect_uri ? String(redirect_uri) : (client.redirect_uris?.length === 1 && !client.isStatic ? client.redirect_uris[0] : '');
      if (!this.isRedirectAllowedForClient(client, resolvedRedirect)) {
        return res.status(400).json(new InvalidRequestError('redirect_uri no autorizado.').toResponseObject());
      }

      const sendRedirectError = (errorCode, message) => {
        const url = new URL(resolvedRedirect);
        url.searchParams.set('error', errorCode);
        url.searchParams.set('error_description', message);
        if (state) url.searchParams.set('state', String(state));
        return res.redirect(302, url.href);
      };

      if (response_type !== 'code') {
        return sendRedirectError('unsupported_response_type', 'Solo se soporta response_type=code.');
      }

      const requirePkce = !client.isStatic;
      if (code_challenge) {
        if (code_challenge_method !== 'S256') {
          return sendRedirectError('invalid_request', 'code_challenge_method debe ser S256.');
        }
      } else if (requirePkce) {
        return sendRedirectError('invalid_request', 'PKCE code_challenge (S256) es obligatorio.');
      }

      const isGemini = this.#isClientGemini(client, resolvedRedirect);
      const providerLabel = inferProviderLabelFromUri(resolvedRedirect);
      const clientName = (isGemini && (client.isStatic || !client.client_name))
        ? 'Gemini'
        : (client.isStatic ? providerLabel : (client.client_name || providerLabel));

      const requestId = crypto.randomBytes(24).toString('base64url');
      this.pendingAuths.set(requestId, {
        clientId: client.client_id,
        clientName,
        isGemini,
        redirectUri: resolvedRedirect,
        codeChallenge: code_challenge ? String(code_challenge) : undefined,
        scopes: scope ? String(scope).split(/\s+/).filter(Boolean) : ['mcp:tools'],
        state: state ? String(state) : undefined,
        resource: resource ? String(resource) : undefined,
        failedAttempts: 0,
        expiresAt: Date.now() + 10 * 60 * 1000
      });

      const consentLang = normalizeLanguage(req.query.lang || this.configManager.get().ui?.language);
      const queryIndex = req.originalUrl.indexOf('?');
      const langSwitchQuery = queryIndex >= 0 ? req.originalUrl.slice(queryIndex + 1) : '';

      res.status(200).type('html').send(
        this.#renderConsentPage({
          requestId,
          client,
          redirectUri: resolvedRedirect,
          lang: consentLang,
          langSwitchQuery
        })
      );
    });

    const confirmLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: new TooManyRequestsError('Demasiados intentos de confirmación con PIN. Intenta más tarde.').toResponseObject()
    });

    router.post('/authorize/confirm', confirmLimiter, express.urlencoded({ extended: false }), (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const { request_id, pin, decision, lang } = req.body || {};
      const effectiveLang = normalizeLanguage(lang || this.configManager.get().ui?.language);
      const consentMsgs = getServerMessages(effectiveLang).consent;
      const pending = this.pendingAuths.get(String(request_id || ''));
      if (!pending || pending.expiresAt < Date.now()) {
        this.pendingAuths.delete(String(request_id || ''));
        return res.status(400).send(consentMsgs.expired);
      }

      const redirectUrl = new URL(pending.redirectUri);
      if (decision !== 'allow') {
        this.pendingAuths.delete(String(request_id));
        redirectUrl.searchParams.set('error', 'access_denied');
        redirectUrl.searchParams.set('error_description', consentMsgs.deniedByUser);
        if (pending.state) redirectUrl.searchParams.set('state', pending.state);
        return res.redirect(302, redirectUrl.href);
      }

      const expectedPin = this.configManager.get().pin;
      if (!timingSafeMatch(String(pin || '').trim(), expectedPin)) {
        pending.failedAttempts = (pending.failedAttempts || 0) + 1;
        this.logger(
          'warn',
          'auth',
          `PIN incorrecto en /authorize/confirm para ${pending.clientName || pending.clientId} (intento ${pending.failedAttempts}/${MAX_CONFIRM_PIN_ATTEMPTS}).`
        );
        if (pending.failedAttempts >= MAX_CONFIRM_PIN_ATTEMPTS) {
          this.pendingAuths.delete(String(request_id));
          return res.status(403).type('text/plain').send(consentMsgs.expired);
        }
        const client = this.getClient(pending.clientId) || { client_id: pending.clientId };
        return res.status(403).type('html').send(
          this.#renderConsentPage({
            requestId: String(request_id),
            client,
            redirectUri: pending.redirectUri,
            lang: effectiveLang,
            errorMessage: consentMsgs.invalidPin
          })
        );
      }

      this.pendingAuths.delete(String(request_id));
      const code = crypto.randomBytes(32).toString('base64url');
      this.authCodes.set(code, {
        clientId: pending.clientId,
        clientName: pending.clientName,
        isGemini: Boolean(pending.isGemini),
        redirectUri: pending.redirectUri,
        codeChallenge: pending.codeChallenge,
        scopes: pending.scopes,
        resource: pending.resource,
        expiresAt: Date.now() + 5 * 60 * 1000
      });
      this.logger('ok', 'auth', `OAuth autorizado con PIN para ${pending.clientName || pending.clientId}${pending.isGemini ? ' [Gemini]' : ''}`);

      redirectUrl.searchParams.set('code', code);
      if (pending.state) redirectUrl.searchParams.set('state', pending.state);
      return res.redirect(302, redirectUrl.href);
    });

    const tokenCors = cors();
    const tokenLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: new TooManyRequestsError('Límite de peticiones de token excedido').toResponseObject()
    });

    router.options('/token', tokenCors);
    router.post('/token', tokenCors, tokenLimiter, express.urlencoded({ extended: false }), express.json(), (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const { clientId, clientSecret } = extractClientCredentials(req);
        const client = this.getClient(clientId);
        if (!client) {
          throw new InvalidClientError('client_id inválido.');
        }
        if (client.client_secret) {
          if (!clientSecret || !timingSafeMatch(clientSecret, client.client_secret)) {
            throw new InvalidClientError('client_secret inválido.');
          }
          if (client.client_secret_expires_at && client.client_secret_expires_at < Math.floor(Date.now() / 1000)) {
            throw new InvalidClientError('client_secret expirado.');
          }
        }

        const grantType = req.body?.grant_type;
        if (grantType === 'authorization_code') {
          const code = String(req.body?.code || '');
          const codeData = this.authCodes.get(code);
          if (!codeData || codeData.expiresAt < Date.now()) {
            this.authCodes.delete(code);
            throw new InvalidGrantError('Código de autorización inválido o expirado.');
          }
          if (codeData.clientId !== client.client_id) {
            throw new InvalidGrantError('El código no pertenece a este cliente.');
          }
          if (req.body?.redirect_uri && String(req.body.redirect_uri) !== codeData.redirectUri) {
            throw new InvalidGrantError('redirect_uri no coincide.');
          }
          if (codeData.codeChallenge) {
            const verifier = String(req.body?.code_verifier || '');
            if (!verifier || base64UrlSha256(verifier) !== codeData.codeChallenge) {
              throw new InvalidGrantError('code_verifier inválido.');
            }
          } else if (!client.client_secret) {
            throw new InvalidGrantError('Falta validación PKCE para cliente público.');
          }

          this.authCodes.delete(code);
          const tokens = this.#issueTokenPair({
            clientId: client.client_id,
            clientName: codeData.clientName,
            scopes: codeData.scopes,
            resource: req.body?.resource ? String(req.body.resource) : codeData.resource,
            isGemini: Boolean(codeData.isGemini || this.#isClientGemini(client, codeData.redirectUri))
          });
          this.logger('ok', 'auth', `Token OAuth emitido (authorization_code) para ${codeData.clientName || client.client_id}`);
          return res.status(200).json(tokens);
        }

        if (grantType === 'refresh_token') {
          const refreshToken = String(req.body?.refresh_token || '');
          const nowMs = Date.now();
          for (const [oldToken, entry] of this.recentRefreshRotations.entries()) {
            if (!entry || entry.expiresAt <= nowMs) {
              this.recentRefreshRotations.delete(oldToken);
            }
          }

          const refreshKey = hashTokenKey(refreshToken);
          const existing = this.state.refreshTokens[refreshKey];
          const nowSec = Math.floor(nowMs / 1000);
          if (!existing) {
            const recent = this.recentRefreshRotations.get(refreshKey);
            if (recent && recent.expiresAt > nowMs) {
              if (recent.clientId !== client.client_id) {
                throw new InvalidGrantError('El refresh_token no pertenece a este cliente.');
              }
              return res.status(200).json(recent.tokens);
            }
            throw new InvalidGrantError('refresh_token inválido o expirado.');
          }
          if (existing.expiresAt <= nowSec) {
            delete this.state.refreshTokens[refreshKey];
            this.#saveState();
            throw new InvalidGrantError('refresh_token inválido o expirado.');
          }
          if (existing.clientId !== client.client_id) {
            throw new InvalidGrantError('El refresh_token no pertenece a este cliente.');
          }
          delete this.state.refreshTokens[refreshKey];
          const tokens = this.#issueTokenPair({
            clientId: client.client_id,
            clientName: existing.clientName,
            scopes: existing.scopes,
            resource: req.body?.resource ? String(req.body.resource) : existing.resource,
            isGemini: Boolean(existing.isGemini || this.#isClientGemini(client))
          });
          this.recentRefreshRotations.set(refreshKey, {
            clientId: client.client_id,
            tokens,
            expiresAt: nowMs + REFRESH_GRACE_WINDOW_MS
          });
          this.logger('info', 'auth', `Token OAuth renovado (refresh_token) para ${existing.clientName || client.client_id}`);
          return res.status(200).json(tokens);
        }

        if (grantType === 'client_credentials') {
          // Solo el cliente estático (cuyo secreto vive en config.json) puede usar este grant.
          // Los clientes de /register (DCR) son públicos en internet y deben pasar por el PIN.
          if (!client.isStatic) {
            throw new InvalidClientError('client_credentials solo está permitido para el cliente estático.');
          }
          if (!client.client_secret) {
            throw new InvalidClientError('client_credentials requiere un cliente confidencial con client_secret.');
          }
          const rawScope = req.body?.scope ? String(req.body.scope) : 'mcp:tools';
          const scopes = rawScope.split(/\s+/).filter(Boolean);
          const tokens = this.#issueTokenPair({
            clientId: client.client_id,
            clientName: client.client_name || 'Client Credentials',
            scopes: scopes.length ? scopes : ['mcp:tools'],
            resource: req.body?.resource ? String(req.body.resource) : undefined,
            includeRefresh: false,
            isGemini: false
          });
          return res.status(200).json(tokens);
        }

        throw new UnsupportedGrantTypeError('grant_type no soportado.');
      } catch (error) {
        if (error instanceof OAuthError) {
          this.logger('warn', 'auth', `Rechazo en /token (${req.body?.grant_type || '?'}): ${error.message}`);
          const status = error instanceof ServerError ? 500 : 400;
          return res.status(status).json(error.toResponseObject());
        }
        return res.status(500).json(new ServerError('Error interno en /token').toResponseObject());
      }
    });

    router.options('/revoke', tokenCors);
    router.post('/revoke', tokenCors, express.urlencoded({ extended: false }), (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const { clientId, clientSecret } = extractClientCredentials(req);
      const client = this.getClient(clientId);
      if (!client || (client.client_secret && !timingSafeMatch(clientSecret, client.client_secret))) {
        return res.status(400).json(new InvalidClientError('Cliente inválido.').toResponseObject());
      }
      const token = String(req.body?.token || '');
      const tokenKey = hashTokenKey(token);
      if (this.state.accessTokens[tokenKey]?.clientId === client.client_id) {
        delete this.state.accessTokens[tokenKey];
      }
      if (this.state.refreshTokens[tokenKey]?.clientId === client.client_id) {
        delete this.state.refreshTokens[tokenKey];
      }
      if (this.recentRefreshRotations.get(tokenKey)?.clientId === client.client_id) {
        this.recentRefreshRotations.delete(tokenKey);
      }
      for (const [oldTok, entry] of this.recentRefreshRotations.entries()) {
        if (
          entry?.clientId === client.client_id &&
          (entry.tokens?.access_token === token || entry.tokens?.refresh_token === token)
        ) {
          this.recentRefreshRotations.delete(oldTok);
        }
      }
      this.#saveState();
      return res.status(200).json({});
    });

    return router;
  }

  requireBearerMiddleware({ resourcePath } = {}) {
    return (req, res, next) => {
      const rawReqPath = (req.originalUrl || req.url || '/mcp').split('?')[0];
      const effectivePath = resourcePath || resolveProtectedResourcePath(rawReqPath) || '/mcp';
      const resourceMetadataUrl = `${getPublicOrigin(req, this.configManager)}/.well-known/oauth-protected-resource${effectivePath}`;
      return requireBearerAuth({
        verifier: this,
        requiredScopes: ['mcp:tools'],
        resourceMetadataUrl
      })(req, res, () => {
        const clientId = req.auth?.clientId || 'anonymous';
        const clientName = req.auth?.clientName || clientId;
        const staticId = this.configManager.get().staticClient?.client_id;
        const isGeminiRoute = effectivePath.startsWith('/mcp/gemini');
        // DCR clients and API keys already have unique clientIds; for the shared static client,
        // scope the parallel session key by provider/clientName so Claude, Gemini and ChatGPT stay isolated.
        req.mcpClientId = clientId;
        req.mcpClientLabel = clientName;
        req.mcpIsGemini = Boolean(req.auth?.isGemini || isGeminiRoute);
        req.mcpSessionKey = clientId === staticId
          ? (isGeminiRoute
              ? 'static:gemini'
              : `static:${clientName.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}`)
          : clientId;
        next();
      });
    };
  }
}
