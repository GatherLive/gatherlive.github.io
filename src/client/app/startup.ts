import type {AppContext} from './context.js';
import { esc } from '../core/dom.js';
import { currentRoute, normalizeRoute, upgradeLegacyHash } from '../core/route.js';
import { consumeOAuthCallback } from '../features/auth/oauth.js';
export function createAppStartup(context: AppContext) {
    const S = context.state;
    const request = (...args) => context.request(...args);
    const authRequest = (...args) => context.authRequest(...args);
    const saveSession = (...args) => context.saveSession(...args);
    const refreshToken = (...args) => context.refreshToken(...args);
    const scheduleRefresh = (...args) => context.scheduleRefresh(...args);
    const route = (...args) => context.route(...args);
    const shell = (...args) => context.shell(...args);
    async function boot() {
        try {
            const inline = window.GATHER_CONFIG || {};
            let runtime: import('../../shared/types.js').PublicConfig = {}, sameOriginBackend = false;
            const completeRemote = !!(inline.apiUrl && inline.supabaseUrl && inline.supabaseKey);
            const preferLocal = !inline.apiUrl || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
            if (!completeRemote || preferLocal) {
                try {
                    runtime = await request(new URL('/api/config', location.origin)) || {};
                    sameOriginBackend = !!(runtime.supabaseUrl && runtime.supabaseKey);
                }
                catch { }
            }
            if (!sameOriginBackend && !completeRemote && inline.apiUrl) {
                try {
                    runtime = await request(`${inline.apiUrl.replace(/\/$/, '')}/api/config`) || {};
                }
                catch { }
            }
            S.config = { ...runtime, ...Object.fromEntries(Object.entries(inline).filter(([, v]) => v !== '' && v != null)) };
            if (sameOriginBackend)
                S.config.apiUrl = '';
            S.config.apiUrl = (S.config.apiUrl || '').replace(/\/$/, '');
            S.config.supabaseUrl = (S.config.supabaseUrl || '').replace(/\/$/, '');
            window.GATHER_CONFIG = { ...S.config };
            const callback = await consumeOAuthCallback({
                authRequest,
                exchangeGoogle: payload => context.backend('/api/auth/google', payload, 'POST', false),
            });
            if (callback.status === 'session') {
                saveSession(callback.session);
                S.authMessage = '';
                S.authError = '';
                history.replaceState(null, '', normalizeRoute(callback.targetHash));
            } else if (callback.status === 'error') {
                S.authError = callback.message;
                S.authMessage = '';
                S.authMode = callback.mode;
                history.replaceState(null, '', callback.mode === 'signup' ? '/host/signup' : '/host');
            } else {
                upgradeLegacyHash();
            }
            if (S.session) {
                if ((S.session.expires_at || 0) * 1000 < Date.now() + 30000) {
                    const oldPath=currentRoute();
                    void refreshToken().catch(() => {
                        if (!S.session && currentRoute()===oldPath) void route();
                    });
                } else scheduleRefresh();
            }
            context.siteNews.start();
            await route();
        }
        catch (error) {
            shell(`<main class="page"><h1 style="font-size:32px">Unable to connect</h1><div class="error-note">${esc(error.message)}</div><a class="btn primary" href="/">Back home</a></main>`);
        }
    }
    return { boot };
}
