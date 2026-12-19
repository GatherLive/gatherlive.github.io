const AUTH_HASH_RE = /(?:^|&)(?:access_token|refresh_token|error|error_description|error_code|type)=/;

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

/** Register the router callback invoked by navigate(). */
export function onNavigate(listener: (() => unknown) | null) {
    routeListener = listener;
}

/** Update the browser URL cleanly without invoking the router. */
export function setRoute(to: string, { replace = false } = {}) {
    const target = normalizeRoute(to);
    if (target !== currentRoute() || location.hash) {
        history[replace ? 'replaceState' : 'pushState'](null, '', target);
    }
}

/** Update the browser URL and run the router for instant SPA navigation. */
export function navigate(to: string, { replace = false } = {}) {
    setRoute(to, { replace });
    return routeListener?.();
}
