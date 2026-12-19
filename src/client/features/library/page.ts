import type {AppContext} from '../../app/context.js';
import { $, esc, dateLabel, patchPanel } from '../../core/dom.js';
import {
    accountScope,
    accountViews,
    accountViewScope,
    readDashboardTab,
    readQuizSnapshot,
    readReportsSnapshot,
    readRoomsSnapshot,
    saveDashboardTab,
    saveQuizSnapshot,
    saveReportsSnapshot,
} from '../../core/view-cache.js';
import {delayedProgress} from '../../core/pending-view.js';
import {quizMetadata, type QuizSummary} from './metadata.js';
import type {DataRecord} from '../../../shared/types.js';
import {visibleQuizzes,hostedAt,mergeHostedQuizzes} from './filters.js';
import {libraryControls,libraryFooter,libraryTagControl} from './controls.js';
import { quizTags } from '../../core/tags.js';
import { icon } from '../../core/icons.js';
import { isDashboardRoute } from '../../core/route.js';
export function createFeaturesLibraryPage(context: AppContext) {
    const S = context.state;
    const db = (...args) => context.db(...args);
    const loadOpenRooms = (...args) => context.loadOpenRooms(...args);
    const shell = (...args) => context.shell(...args);
    const isOpenRoom = (...args) => context.isOpenRoom(...args);
    const openRoomCards = (...args) => context.openRoomCards(...args);
    let quizScope = '', reportRequest = 0, storedScope = '';
    const active = () => isDashboardRoute();
    const reportsKey = (scope: string, page: number) => 'reports:'+scope+':'+page;
    /** Seed dashboard tab, quizzes, open rooms and saved reports once per account view from persisted snapshots. */
    function hydrateSnapshots(scope: string, rawScope: string) {
        if (storedScope === scope) return;
        storedScope = scope;
        const savedTab = readDashboardTab(rawScope);
        if (savedTab) {
            S.dashboardTab = savedTab.tab;
            S.reportPage = savedTab.reportPage;
        }
        const quizSnap = readQuizSnapshot<QuizSummary[]>(rawScope);
        if (quizSnap && !accountViews.read('quizzes:' + scope)) {
            accountViews.seed('quizzes:' + scope, { ...quizSnap, stale: true, value: quizMetadata(quizSnap.value) });
        }
        const quizEntry = accountViews.read<QuizSummary[]>('quizzes:' + scope);
        if (quizEntry && !S.quizzes.length) {
            S.quizzes = quizEntry.value.slice();
            quizScope = scope;
        }
        const roomsSnap = readRoomsSnapshot(rawScope);
        if (roomsSnap && !accountViews.read('rooms:' + scope)) {
            accountViews.seed('rooms:' + scope, { ...roomsSnap, stale: true });
            mergeHostedQuizzes(S, roomsSnap.value.hosted);
            S.openRooms = (Array.isArray(roomsSnap.value.rooms) ? roomsSnap.value.rooms : []).filter(isOpenRoom);
        }
        const reportsSnap = readReportsSnapshot(rawScope);
        if (reportsSnap && !accountViews.read(reportsKey(scope, reportsSnap.value.page || 0))) {
            accountViews.seed(reportsKey(scope, reportsSnap.value.page || 0), { ...reportsSnap, stale: true });
        }
        const activeReports = accountViews.read<DataRecord>(reportsKey(scope, S.reportPage || 0)) || reportsSnap;
        if (activeReports && !S.reports.length) {
            if ((activeReports.value.page || 0) === (S.reportPage || 0)) applyReports(activeReports.value);
            else S.reportTotal ??= activeReports.value.total ?? null;
        }
    }
    async function dashboard(force = false) {
        const owner=context.activeUser()?.id,scope=accountViewScope(S),rawScope=accountScope(S),version=context.routeVersion;
        if(!owner)return;
        hydrateSnapshots(scope,rawScope);
        const tab=S.dashboardTab;
        const stillHere=()=>active()&&scope===accountViewScope(S)&&version===context.routeVersion&&S.dashboardTab===tab;
        let cached = false;
        if(tab==='quizzes'){
            const entry=accountViews.read<QuizSummary[]>('quizzes:'+scope);
            if(entry){S.quizzes=entry.value.slice();quizScope=scope;}
            cached=quizScope===scope;
        }else if(tab==='rooms')cached=!!accountViews.read('rooms:'+scope);
        else if(tab==='reports'){
            const entry=accountViews.read<DataRecord>(reportsKey(scope,S.reportPage||0));
            if(entry){applyReports(entry.value);cached=true;}
        }
        renderDashboard(cached?'ready':'pending');
        const cancel=delayedProgress($<HTMLElement>('#library-loading'),tab==='quizzes'?'Loading quizzes…':tab==='rooms'?'Loading open rooms…':'Loading results…');
        try {
            if(tab==='quizzes')await refreshQuizzes(force===true);
            else if(tab==='rooms'){
                const ok=await loadOpenRooms(true,force===true);
                if(!ok&&!cached)throw new Error('Could not load open rooms.');
            }else if(tab==='reports')await loadSavedReports(S.reportPage||0,true,force===true);
            if(stillHere()&&$('#library-loading'))renderDashboard();
        } catch (error) {
            if(!stillHere()||error.name==='AbortError')return;
            if(cached){
                if(force===true||navigator.onLine!==false)context.toast(error.message,true);
            }else renderDashboard('error',error.message || 'Please try again.');
        } finally {cancel();}
    }
    function tagsForList() {
        const tags = [...new Map(S.quizzes.flatMap(quizTags).map(tag => [tag.toLocaleLowerCase(), tag])).values()].sort((a,b)=>a.localeCompare(b));
        if(S.filter && !tags.some(tag => tag.toLocaleLowerCase() === S.filter.toLocaleLowerCase())) S.filter = '';
        return tags;
    }
    function renderDashboard(status: 'ready' | 'pending' | 'error' = 'ready', error = '') {
        const tags = tagsForList();
        const body = status==='pending'?'<div id="library-loading" class="loading-section" role="status"></div>'
            : status==='error'?`<div class="error-note" role="status">${esc(error)}</div><button class="btn" data-action="reload-dashboard">Try again</button>`
            : S.dashboardTab==='quizzes'?`${libraryControls(S,tags)}<div id="quiz-list">${quizCards()}</div>${libraryFooter()}`
            : S.dashboardTab==='rooms'?`<div id="open-rooms">${openRoomCards()}</div>`:`<div id="saved-reports">${reportList()}</div>`;
        shell(`<main class="page library-page"><div class="page-head"><div><h1>${S.dashboardTab === 'rooms' ? 'Open rooms' : S.dashboardTab === 'reports' ? 'Results' : 'My quizzes'}</h1></div><button class="btn primary" data-action="new-quiz">${icon('plus', 16)} New quiz</button></div><div class="tabs dashboard-tabs"><button class="tab ${S.dashboardTab === 'quizzes' ? 'active' : ''}" data-action="dashboard-tab" data-tab="quizzes">My quizzes <span class="muted" id="quiz-list-count">${status==='pending'&&S.dashboardTab==='quizzes'?'':S.quizzes.length}</span></button><button class="tab ${S.dashboardTab === 'rooms' ? 'active' : ''}" data-action="dashboard-tab" data-tab="rooms">Open rooms <span class="muted" id="open-room-count">${S.openRooms.filter(isOpenRoom).length}</span></button><button class="tab ${S.dashboardTab === 'reports' ? 'active' : ''}" data-action="dashboard-tab" data-tab="reports">Results <span class="muted" id="report-list-count">${S.reportTotal??S.reports.length}</span></button></div>${body}</main>`);
    }
    function quizCards() {
        const quizzes=visibleQuizzes(S.quizzes,{tag:S.filter,search:S.search,sort:S.quizSort,status:S.quizHostFilter,history:S.hostedQuizzes});
        if (!quizzes.length)
            return `<div class="empty"><div class="empty-icon">${icon('quiz', 27)}</div><h2>${S.quizzes.length ? 'No matches' : 'No quizzes yet'}</h2><p>${S.quizzes.length ? 'Try another search.' : ''}</p></div>`;
        return `<div class="quiz-grid">${quizzes.map(q => {
            const count = Array.isArray(q.questions) ? q.questions.length : q.questionCount;
            const canHost = count != null ? count > 0 : !!q.firstQuestion;
            return `<article class="quiz-card card ${hostedAt(q,S.hostedQuizzes)?'quiz-hosted':''}"><div class="row between"><div class="quiz-illustration">${icon('quiz', 21)}</div><div class="row" style="align-self:flex-start;gap:1px"><button class="icon-btn" data-action="duplicate-quiz" data-id="${esc(q.id)}" aria-label="Duplicate ${esc(q.title)}" title="Duplicate">${icon('copy', 15)}</button><button class="icon-btn" data-action="delete-quiz" data-id="${esc(q.id)}" aria-label="Delete ${esc(q.title)}" title="Delete">${icon('trash', 15)}</button></div></div><button type="button" class="quiz-card-title" data-action="edit-quiz" data-id="${esc(q.id)}"><h3>${esc(q.title)}</h3></button><div class="quiz-meta">${hostedAt(q,S.hostedQuizzes)?`<span class="hosted-label">${icon('check',12)} Hosted</span>`:''}${count != null ? `<span>${count} question${count===1?'':'s'}</span><span>·</span>` : ''}<span>${dateLabel(q.updated_at)}</span>${quizTags(q).slice(0,3).map(tag=>`<span class="quiz-tag">${esc(tag)}</span>`).join('')}${quizTags(q).length>3?`<span class="muted small">+${quizTags(q).length-3}</span>`:''}</div><div class="quiz-card-footer"><button type="button" class="quiet-button" style="padding-left:0" data-action="edit-quiz" data-id="${esc(q.id)}">Edit ${icon('arrow', 13)}</button><button class="btn small primary" data-action="host-quiz" data-id="${esc(q.id)}" ${canHost ? '' : 'disabled'}>${icon('play', 13)} Host</button></div></article>`;
        }).join('')}</div>`;
    }
    function reportList() {
        if (!S.reports.length)
            return `<div class="empty"><div class="empty-icon">${icon('trophy', 27)}</div><h2>No results yet</h2></div>`;
        return `<div class="table-wrap"><table class="report-table" role="table"><caption class="sr-only">Saved quiz results</caption><thead role="rowgroup"><tr role="row"><th id="saved-report-quiz" scope="col" role="columnheader">Quiz</th><th id="saved-report-date" scope="col" role="columnheader">Date</th><th id="saved-report-players" scope="col" role="columnheader">Participants</th><th id="saved-report-actions" scope="col" role="columnheader">Results</th></tr></thead><tbody role="rowgroup">${S.reports.map(r => `<tr role="row"><td role="cell" headers="saved-report-quiz">${esc(r.quiz_title || 'Untitled quiz')}<span class="report-mobile-meta">${dateLabel(r.created_at)} · ${esc(r.participantCount??'—')} participants</span></td><td role="cell" headers="saved-report-date">${dateLabel(r.created_at)}</td><td role="cell" headers="saved-report-players">${esc(r.participantCount??'—')}</td><td role="cell" headers="saved-report-actions"><div class="report-row-actions"><span class="report-kind">${r.isDetailed ? 'Detailed' : r.isBasic ? 'Basic' : 'Summary'}</span><button class="quiet-button" data-action="report-view" data-id="${esc(r.id)}" aria-label="View ${esc(r.quiz_title)} results">View ${icon('arrow', 13)}</button><button class="icon-btn" data-action="report-csv" data-id="${esc(r.id)}" title="Download CSV" aria-label="Download ${esc(r.quiz_title)} CSV">${icon('download', 15)}</button><button class="icon-btn report-delete" data-action="delete-report" data-id="${esc(r.id)}" title="Delete saved results" aria-label="Delete ${esc(r.quiz_title || 'quiz')} results">${icon('trash', 15)}</button></div></td></tr>`).join('')}</tbody></table></div>${(S.reportTotal||0)>25?`<div class="saved-results-pager"><span>${(S.reportPage||0)*25+1}–${Math.min(((S.reportPage||0)+1)*25,S.reportTotal)} of ${S.reportTotal}</span><button class="btn small" data-action="saved-reports-page" data-page="${(S.reportPage||0)-1}" ${!S.reportPage?'disabled':''}>Previous</button><button class="btn small" data-action="saved-reports-page" data-page="${(S.reportPage||0)+1}" ${((S.reportPage||0)+1)*25>=S.reportTotal?'disabled':''}>Next</button></div>`:''}`;
    }
    async function loadSavedReports(page=0,render=true,force=false){
        const scope=accountViewScope(S),version=context.routeVersion,id=++reportRequest,key=reportsKey(scope,page);
        const entry=accountViews.read<DataRecord>(key);
        const data=await accountViews.load<DataRecord>(key,
            ()=>context.backend('/api/account/results?page='+Math.max(0,page),null,'GET',true,{signal:AbortSignal.timeout(12000)}),force?0:undefined);
        if(scope!==accountViewScope(S)||version!==context.routeVersion||id!==reportRequest||S.dashboardTab!=='reports')return;
        if(page>0&&!data.reports.length)return loadSavedReports(data.total?Math.ceil(data.total/data.pageSize)-1:0,render,force);
        applyReports(data);
        if(entry?.value!==data||readReportsSnapshot(accountScope(S))?.value?.page!==data.page){
            saveReportsSnapshot(accountScope(S),{reports:data.reports,total:data.total,page:data.page,pageSize:data.pageSize});
        }
        if(S.dashboardTab==='reports')saveDashboardTab(accountScope(S),S.dashboardTab,data.page);
        if(render&&active()){
            const list=$('#saved-reports'), count=$('#report-list-count');
            if(list){
                patchPanel(list,reportList());
                if(count)count.textContent=String(S.reportTotal??S.reports.length);
            }else renderDashboard();
        }
    }
    function applyReports(data: DataRecord){
        S.hostedQuizzes||={};for(const row of data.reports)if(row.quiz_id){const previous=S.hostedQuizzes[row.quiz_id]?.lastHostedAt||0,at=Date.parse(row.created_at)||0;if(at>previous)S.hostedQuizzes[row.quiz_id]={lastHostedAt:at};}
        S.reports=data.reports;S.reportTotal=data.total;S.reportPage=data.page;
    }
    async function loadSavedReport(id){
        const owner=context.activeUser()?.id;
        if(!owner||!/^[a-f0-9-]{36}$/i.test(id||''))throw new Error('Choose saved results.');
        const scope=accountViewScope(S);
        const report=await accountViews.load<DataRecord>('report:'+scope+':'+id,async()=>
            (await db(`giveaway_reports?id=eq.${id}&owner_id=eq.${encodeURIComponent(owner)}&select=*`,{signal:AbortSignal.timeout(12000)}))?.[0],undefined,
            record=>record?.results?.basic?.version===1&&!Array.isArray(record.results.questions));
        if(scope!==accountViewScope(S))throw new Error('Your account changed. Please try again.');
        if(!report)throw new Error('These saved results were removed. Refresh the list.');
        return report;
    }
    async function refreshQuizzes(force = false){
        const owner=context.activeUser()?.id,scope=accountViewScope(S),key='quizzes:'+scope;
        if(!owner)return;
        const entry=accountViews.read(key);
        const fields='id,title,collection,created_at,updated_at,last_hosted_at,tags:settings->tags,questionCount:settings->libraryQuestionCount,firstQuestion:questions->0->>type';
        const query=`giveaway_quizzes?owner_id=eq.${encodeURIComponent(owner)}&order=updated_at.desc&select=`;
        const quizzes=await accountViews.load<QuizSummary[]>(key,async()=>{
            try {return quizMetadata(await db(query+encodeURIComponent(fields),{signal:AbortSignal.timeout(12000)}));}
            catch(error){
                if(error.status!==400)throw error;
                return quizMetadata(await db(query+'*',{signal:AbortSignal.timeout(12000)}));
            }
        },force?0:undefined);
        if(scope!==accountViewScope(S))return;
        if(entry?.value!==quizzes)saveQuizSnapshot(accountScope(S),quizzes);
        S.quizzes=quizzes.slice();
        quizScope=scope;
        if(S.dashboardTab!=='quizzes'||!active())return;
        const list=$('#quiz-list'), tags=$('#library-tag-filter'), count=$('#quiz-list-count');
        if(!list){renderDashboard();return;}
        const oldTags=tags?.innerHTML, nextTags=libraryTagControl(S,tagsForList());
        if(tags&&oldTags!==nextTags&&document.activeElement?.id!=='quiz-tag-filter')tags.innerHTML=nextTags;
        patchPanel(list,quizCards());
        if(count)count.textContent=String(quizzes.length);
        context.syncQuizFilters();
    }
    return { actions:{'refresh-quizzes':()=>refreshQuizzes(true)},loadSavedReports,loadSavedReport, dashboard, renderDashboard, quizCards, reportList };
}
