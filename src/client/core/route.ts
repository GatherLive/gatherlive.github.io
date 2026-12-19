const AUTH_HASH_RE = /(?:^|&)(?:access_token|refresh_token|error|error_description|error_code|type)=/;
const EDIT_STORAGE_KEY = 'gather.active-edit';
const RESULTS_STORAGE_KEY = 'gather.active-results';
const UUID_RE = /^[a-f0-9-]{36}$/i;

let routeListener: (() => unknown) | null = null;

/** Return normalized pathname without trailing slash (except root '/'). */
export function routePath(loc: Pick<Location, 'pathname'> = location): string {
    const clean = (loc.pathname || '/').replace(/\/+$/, '');
    return clean || '/';
}

/** Return normalized path plus search query (e.g. '/blog?page=1' or '/'). */
export function currentRoute(loc: Pick<Location, 'pathname' | 'search'> = location): string {
    return routePath(loc) + (loc.search || '');
}

/** Normalize an internal route (accepts '/join', 'join', legacy '#join/123456', or '#'). */
export function normalizeRoute(value?: string | null): string {
    if (typeof value !== 'string') return '/';
    let raw = value.trim();
    if (!raw || raw === '#' || raw === '#/' || raw === '/') return '/';
    if (raw.startsWith('#')) raw = raw.slice(1);
    if (!raw.startsWith('/')) raw = '/' + raw;
    const q = raw.indexOf('?');
    const path = (q < 0 ? raw : raw.slice(0, q)).replace(/\/+$/, '') || '/';
    const search = q < 0 ? '' : raw.slice(q);
    return path + search;
}

/** True when location.hash holds an auth callback fragment rather than a legacy route. */
export function isAuthHash(hash = location.hash): boolean {
    const raw = hash.startsWith('#') ? hash.slice(1) : hash;
    return !!raw && AUTH_HASH_RE.test(raw);
}

/** Convert legacy '#route' URLs into clean '/route' paths while keeping auth token hashes intact. */
export function upgradeLegacyHash(): boolean {
    if (!location.hash || isAuthHash(location.hash)) return false;
    const target = normalizeRoute(location.hash);
    history.replaceState(null, '', target);
    return true;
}

/** True when viewing the host dashboard ('/dashboard' or '/host'). */
export function isDashboardRoute(loc: Pick<Location, 'pathname'> = location): boolean {
    return /^\/(?:dashboard|host)(?:\/|$)/.test(routePath(loc));
}

/** Keep the active quiz ID out of the URL bar while surviving refreshes and Back/Forward. */
export function rememberEditId(id?: string | null) {
    try {
        if (id && UUID_RE.test(id)) sessionStorage.setItem(EDIT_STORAGE_KEY, id);
        else sessionStorage.removeItem(EDIT_STORAGE_KEY);
    } catch {}
}

export function activeEditId(): string {
    const fromState = history.state?.editId;
    if (typeof fromState === 'string' && UUID_RE.test(fromState)) return fromState;
    try {
        const stored = sessionStorage.getItem(EDIT_STORAGE_KEY) || '';
        return UUID_RE.test(stored) ? stored : '';
    } catch { return ''; }
}

/** Keep the active results reference out of the URL bar while surviving refreshes and Back/Forward. */
export function rememberResults(parts?: string[] | null) {
    try {
        if (Array.isArray(parts) && parts.length) sessionStorage.setItem(RESULTS_STORAGE_KEY, JSON.stringify(parts.slice(0, 4)));
        else sessionStorage.removeItem(RESULTS_STORAGE_KEY);
    } catch {}
}

export function activeResultsParts(): string[] {
    const fromState = history.state?.results;
    if (Array.isArray(fromState) && fromState.every(item => typeof item === 'string')) return fromState.slice(0, 4);
    try {
        const stored = JSON.parse(sessionStorage.getItem(RESULTS_STORAGE_KEY) || 'null');
        if (Array.isArray(stored) && stored.every(item => typeof item === 'string')) return stored.slice(0, 4);
    } catch {}
    return [];
}

/** Register the router callback invoked by navigate(). */
export function onNavigate(listener: (() => unknown) | null) {
    routeListener = listener;
}

/** Update the browser URL cleanly without invoking the router. */
export function setRoute(to: string, { replace = false, state = null }: { replace?: boolean; state?: unknown } = {}) {
    const target = normalizeRoute(to);
    const stateChanged = state !== null && JSON.stringify(history.state) !== JSON.stringify(state);
    if (target !== currentRoute() || location.hash || stateChanged) {
        history[replace ? 'replaceState' : 'pushState'](state, '', target);
    }
}

/** Update the browser URL and run the router for instant SPA navigation. */
export function navigate(to: string, options: { replace?: boolean; state?: unknown } = {}) {
    setRoute(to, options);
    return routeListener?.();
}
