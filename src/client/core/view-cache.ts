import type {AppState} from '../app/context.js';
import type {DataRecord} from '../../shared/types.js';

type Entry<T = unknown> = {value: T; at: number; stale?: boolean};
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
        if (maxAge > 0 && cached && !cached.stale) return Promise.resolve(cached.value);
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

    markStale(prefix = '') {
        for (const [key, entry] of this.values) if (key.startsWith(prefix)) entry.stale = true;
        for (const key of this.active.keys()) if (key.startsWith(prefix)) this.active.delete(key);
    }

    invalidate(prefix = '') {
        for (const key of this.values.keys()) if (key.startsWith(prefix)) this.values.delete(key);
        for (const key of this.active.keys()) if (key.startsWith(prefix)) this.active.delete(key);
    }
}

export type DashboardTab = 'quizzes' | 'rooms' | 'reports';
export type RoomsSnapshot = {rooms: DataRecord[]; hosted?: Record<string, {lastHostedAt: number}>};
export type ReportsSnapshot = {reports: DataRecord[]; total: number; page: number; pageSize?: number};
export type DashboardTabSnapshot = {tab: DashboardTab; reportPage: number};

export const accountViews = new ViewCache();
export const accountScope = (state: AppState) => JSON.stringify([state.config.supabaseUrl || '',state.session?.user?.id || '']);
export const accountViewScope = (state: AppState) => accountScope(state) + ':' + (state.accountEpoch ?? 0);

const SNAPSHOT_KEYS = {
    quizzes: 'gather.quiz-list.v1',
    rooms: 'gather.rooms-list.v1',
    reports: 'gather.reports-list.v1',
    tab: 'gather.dashboard-tab.v1'
} as const;
export type SnapshotKind = keyof typeof SNAPSHOT_KEYS;

function clearSnapshot(kind: SnapshotKind) {
    try { localStorage.removeItem(SNAPSHOT_KEYS[kind]); } catch {}
}

function readSnapshot<T>(kind: SnapshotKind, scope: string, valid: (value: unknown) => value is T): Entry<T> | undefined {
    try {
        const entry = JSON.parse(localStorage.getItem(SNAPSHOT_KEYS[kind]) || 'null');
        if (!entry || entry.scope !== scope) return;
        if (!Number.isFinite(entry.at) || entry.at > Date.now() || Date.now() - entry.at > LIST_CACHE_MS || !valid(entry.value)) {
            clearSnapshot(kind);
            return;
        }
        return {value: entry.value, at: entry.at, stale: entry.stale === true};
    } catch {}
}

function saveSnapshot(kind: SnapshotKind, scope: string, value: unknown) {
    try {
        const json = JSON.stringify({scope, at: Date.now(), value});
        if (json.length <= 160_000) localStorage.setItem(SNAPSHOT_KEYS[kind], json);
        else clearSnapshot(kind);
    } catch {}
}

export function markSnapshotStale(kind: 'quizzes' | 'rooms' | 'reports') {
    try {
        const raw = localStorage.getItem(SNAPSHOT_KEYS[kind]);
        if (!raw) return;
        const entry = JSON.parse(raw);
        if (entry && typeof entry === 'object') {
            entry.stale = true;
            localStorage.setItem(SNAPSHOT_KEYS[kind], JSON.stringify(entry));
        }
    } catch {}
}

export function clearQuizSnapshot() { clearSnapshot('quizzes'); }
export function clearRoomsSnapshot() { clearSnapshot('rooms'); }
export function clearReportsSnapshot() { clearSnapshot('reports'); }
export function clearDashboardSnapshots() {
    for (const kind of Object.keys(SNAPSHOT_KEYS) as SnapshotKind[]) clearSnapshot(kind);
}

export function readQuizSnapshot<T>(scope: string): Entry<T> | undefined {
    return readSnapshot(
        'quizzes',
        scope,
        (value): value is T => Array.isArray(value) && value.length <= 300
    );
}
export function saveQuizSnapshot(scope: string, value: unknown[]) {
    if (value.length <= 300) saveSnapshot('quizzes', scope, value);
    else clearSnapshot('quizzes');
}

export function readRoomsSnapshot(scope: string): Entry<RoomsSnapshot> | undefined {
    return readSnapshot(
        'rooms',
        scope,
        (value): value is RoomsSnapshot => !!value && typeof value === 'object' && Array.isArray((value as RoomsSnapshot).rooms)
    );
}
export function saveRoomsSnapshot(scope: string, value: RoomsSnapshot) {
    saveSnapshot('rooms', scope, value);
}

export function readReportsSnapshot(scope: string): Entry<ReportsSnapshot> | undefined {
    return readSnapshot(
        'reports',
        scope,
        (value): value is ReportsSnapshot => !!value && typeof value === 'object' && Array.isArray((value as ReportsSnapshot).reports) && Number.isInteger((value as ReportsSnapshot).page) && Number.isInteger((value as ReportsSnapshot).total)
    );
}
export function saveReportsSnapshot(scope: string, value: ReportsSnapshot) {
    if (Array.isArray(value?.reports) && value.reports.length <= 100) saveSnapshot('reports', scope, value);
    else clearSnapshot('reports');
}

export function readDashboardTab(scope: string): DashboardTabSnapshot | undefined {
    return readSnapshot(
        'tab',
        scope,
        (value): value is DashboardTabSnapshot => !!value && typeof value === 'object'
            && ['quizzes', 'rooms', 'reports'].includes((value as DashboardTabSnapshot).tab)
            && Number.isInteger((value as DashboardTabSnapshot).reportPage)
            && (value as DashboardTabSnapshot).reportPage >= 0
    )?.value;
}
export function saveDashboardTab(scope: string, tab: string, reportPage = 0) {
    if (!['quizzes', 'rooms', 'reports'].includes(tab)) return;
    saveSnapshot('tab', scope, {tab, reportPage: Math.max(0, Math.floor(Number(reportPage) || 0))});
}
