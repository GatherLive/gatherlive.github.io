import type {AccountSession, AccountUser} from '../../../shared/types.js';
import {normalizeRoute} from '../../core/route.js';

const OAUTH_PENDING_KEY = 'gather.auth.google.v1';
const AUTH_RETURN_PATTERN = /^\/settings(?:\/(?:account|usage|about))?$/;

type AuthRequest = (path: string, body?: unknown, method?: string, token?: string) => Promise<any>;
type ExchangeGoogle = (payload: { code: string; codeVerifier: string; redirectUri: string; nonce: string }) => Promise<any>;

interface PendingGoogleAuth {
    verifier: string;
    state: string;
    nonce: string;
    redirectUri: string;
    mode: 'login' | 'signup';
    returnTo: string;
}

export type OAuthCallbackResult =
    | { status: 'none' }
    | { status: 'session'; session: AccountSession; targetHash: string; cleanUrl: string }
    | { status: 'error'; message: string; mode: 'login' | 'signup'; cleanUrl: string };

/** Validate post-login hash destinations so OAuth redirects stay on approved internal pages. */
export function safeAuthReturn(value?: string | null) {
    if (typeof value !== 'string') return '/dashboard';
    const path = normalizeRoute(value);
    return AUTH_RETURN_PATTERN.test(path) ? path : '/dashboard';
}

/** Detect identity providers linked to the signed-in account. */
export function authProviders(user?: AccountUser | null) {
    const providers = new Set<string>([
        ...(user?.app_metadata?.providers || []),
        ...(user?.app_metadata?.provider ? [user.app_metadata.provider] : []),
        ...(user?.identities?.map(item => item?.provider).filter((item): item is string => typeof item === 'string') || []),
    ]);
    return { google: providers.has('google'), email: providers.has('email') };
}

function readPendingAuth(): PendingGoogleAuth | null {
    try {
        const raw = sessionStorage.getItem(OAUTH_PENDING_KEY);
        sessionStorage.removeItem(OAUTH_PENDING_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (typeof parsed?.verifier !== 'string' || typeof parsed?.state !== 'string' || typeof parsed?.nonce !== 'string' || typeof parsed?.redirectUri !== 'string') {
            return null;
        }
        return {
            verifier: parsed.verifier,
            state: parsed.state,
            nonce: parsed.nonce,
            redirectUri: parsed.redirectUri,
            mode: parsed.mode === 'signup' ? 'signup' : 'login',
            returnTo: safeAuthReturn(parsed.returnTo),
        };
    } catch {
        return null;
    }
}

function base64Url(bytes: Uint8Array) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hexBytes(bytes: Uint8Array) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function cleanCallbackPath(loc: Pick<Location, 'pathname' | 'search'> = location) {
    const params = new URLSearchParams(loc.search);
    for (const key of ['code', 'state', 'scope', 'authuser', 'hd', 'prompt', 'error', 'error_code', 'error_description']) params.delete(key);
    const query = params.toString();
    const pathname = loc.pathname.replace(/^\/+/, '/');
    return `${pathname}${query ? `?${query}` : ''}`;
}

function oauthErrorMessage(code: string, description: string) {
    if (code === 'otp_expired' || /otp|email link/i.test(description)) {
        return 'This email link is invalid or has expired. Request a new link or sign in with email.';
    }
    if (code === 'access_denied' || /denied|cancel/i.test(description)) {
        return 'Google sign-in was cancelled. Try again or use email.';
    }
    return 'Could not sign in with Google. Please try again.';
}

/** Build the Google OAuth 2.0 PKCE URL while storing state and verifier in sessionStorage. */
export async function startGoogleAuth(clientId?: string, returnTo?: string, mode = 'login') {
    const cleanClientId = (clientId || '').trim();
    if (!cleanClientId) throw new Error('Google sign-in is unavailable. Check the server configuration.');
    if (!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle?.digest) {
        throw new Error('Google sign-in requires a secure browser connection.');
    }

    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const challengeDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = base64Url(new Uint8Array(challengeDigest));
    const state = base64Url(crypto.getRandomValues(new Uint8Array(24)));
    const nonce = hexBytes(crypto.getRandomValues(new Uint8Array(32)));
    const nonceDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce));
    const hashedNonce = hexBytes(new Uint8Array(nonceDigest));
    const redirectUri = location.origin + '/';

    const pending: PendingGoogleAuth = {
        verifier,
        state,
        nonce,
        redirectUri,
        mode: mode === 'signup' ? 'signup' : 'login',
        returnTo: safeAuthReturn(returnTo),
    };
    try {
        sessionStorage.setItem(OAUTH_PENDING_KEY, JSON.stringify(pending));
    } catch {
        throw new Error('Allow browser storage to sign in with Google.');
    }

    const params = new URLSearchParams({
        client_id: cleanClientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        nonce: hashedNonce,
        prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/** Handle Google OAuth PKCE callbacks (?code=) as well as Supabase email/recovery hash tokens. */
export async function consumeOAuthCallback({ authRequest, exchangeGoogle }: { authRequest: AuthRequest; exchangeGoogle: ExchangeGoogle }): Promise<OAuthCallbackResult> {
    const search = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.slice(1));
    const code = search.get('code');
    const returnedState = search.get('state') || '';
    const accessToken = hash.get('access_token');
    const oauthError = search.get('error') || hash.get('error') || '';
    const errorDescription = search.get('error_description') || hash.get('error_description') || '';

    if (!code && !accessToken && !oauthError && !errorDescription) return { status: 'none' };

    const pending = readPendingAuth();
    const mode: 'login' | 'signup' = pending?.mode || 'login';
    const cleanUrl = cleanCallbackPath();

    if (oauthError || errorDescription) {
        return { status: 'error', message: oauthErrorMessage(oauthError, errorDescription), mode, cleanUrl };
    }

    if (code) {
        if (!pending || !returnedState || pending.state !== returnedState) {
            return { status: 'error', message: 'Google sign-in could not be verified. Please try again.', mode, cleanUrl };
        }
        try {
            const data = await exchangeGoogle({
                code,
                codeVerifier: pending.verifier,
                redirectUri: pending.redirectUri,
                nonce: pending.nonce,
            });
            if (!data?.access_token) throw new Error('Could not complete Google sign-in.');
            const user = data.user || await authRequest('user', null, 'GET', data.access_token);
            const expires_at = data.expires_at ?? Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600);
            return { status: 'session', session: { ...data, user, expires_at }, targetHash: pending.returnTo, cleanUrl };
        } catch (error: any) {
            return { status: 'error', message: error?.message || 'Could not sign in with Google. Please try again.', mode, cleanUrl };
        }
    }

    if (accessToken) {
        try {
            const user = await authRequest('user', null, 'GET', accessToken);
            const recovery = hash.get('type') === 'recovery';
            const expires_at = Math.floor(Date.now() / 1000) + Number(hash.get('expires_in') || 3600);
            return {
                status: 'session',
                session: { access_token: accessToken, refresh_token: hash.get('refresh_token') || '', expires_at, user },
                targetHash: recovery ? '/reset' : safeAuthReturn(pending?.returnTo),
                cleanUrl,
            };
        } catch (error: any) {
            return { status: 'error', message: error?.message || 'Could not complete sign-in. Please try again.', mode, cleanUrl };
        }
    }

    return { status: 'none' };
}
