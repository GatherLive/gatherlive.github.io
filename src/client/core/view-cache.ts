import type {AppState} from '../app/context.js';

type Entry<T = unknown> = {value: T; at: number};
type Flight = {promise: Promise<unknown>};

export const VIEW_FRESH_MS = 25_000;
export const LIST_CACHE_MS = 5 * 60_000;

export class ViewCache {
    private values = new Map<string, Entry>();
    private active = new Map<string, Flight>();
    constructor(private limit = 32) {}

    read<T>(key: string, maxAge = LIST_CACHE_MS): Entry<T> | undefined {
        const entry = this.values.get(key);
        if (entry && Date.now() - entry.at <= maxAge) return entry as Entry<T>;
    }

    seed(key: string, entry: Entry) {
        this.values.delete(key);
        this.values.set(key, entry);
        if (this.values.size > this.limit) this.values.delete(this.values.keys().next().value);
    }

    load<T>(key: string, fetch: () => Promise<T>, maxAge = VIEW_FRESH_MS, retain: (value: T) => boolean = () => true): Promise<T> {
        const cached = this.read<T>(key,maxAge);
        if (maxAge > 0 && cached) return Promise.resolve(cached.value);
        const current = this.active.get(key);
        if (current) return current.promise as Promise<T>;
        const flight: Flight = {promise: Promise.resolve()};
        flight.promise = Promise.resolve().then(fetch).then(value => {
            if (this.active.get(key) !== flight) throw new DOMException('This view changed.', 'AbortError');
            if (retain(value)) this.seed(key,{value,at:Date.now()});
            else this.values.delete(key);
            return value;
        }).finally(() => {
            if (this.active.get(key) === flight) this.active.delete(key);
        });
        this.active.set(key,flight);
        return flight.promise as Promise<T>;
    }

    invalidate(prefix = '') {
        for (const key of this.values.keys()) if (key.startsWith(prefix)) this.values.delete(key);
        for (const key of this.active.keys()) if (key.startsWith(prefix)) this.active.delete(key);
    }
}

// Only quiz-list fields are persisted. These other reads live in the signed-in tab.
export const accountViews = new ViewCache();
export const accountScope = (state: AppState) => JSON.stringify([state.config.supabaseUrl || '',state.session?.user?.id || '']);
export const accountViewScope = (state: AppState) => accountScope(state) + ':' + (state.accountEpoch ?? 0);
const QUIZ_LIST_KEY = 'gather.quiz-list.v1';
export function clearQuizSnapshot() {
    try { localStorage.removeItem(QUIZ_LIST_KEY); } catch {}
}
export function readQuizSnapshot<T>(scope: string): Entry<T> | undefined {
    try {
        const entry = JSON.parse(localStorage.getItem(QUIZ_LIST_KEY) || 'null');
        if (!entry || entry.scope !== scope) return;
        if (!Number.isFinite(entry.at) || entry.at > Date.now() || Date.now() - entry.at > LIST_CACHE_MS || !Array.isArray(entry.value)) {
            clearQuizSnapshot();
            return;
        }
        return {value:entry.value,at:entry.at};
    } catch {}
}
export function saveQuizSnapshot(scope: string, value: unknown[]) {
    // Bound JSON stored by this feature even on accounts with a raised quiz limit.
    try {
        const json = JSON.stringify({scope,at:Date.now(),value});
        if (json.length <= 160_000 && value.length <= 300) localStorage.setItem(QUIZ_LIST_KEY,json);
        else clearQuizSnapshot();
    } catch {}
}
