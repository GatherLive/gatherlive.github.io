import type {AppContext} from './context.js';
import { $, esc } from '../core/dom.js';
import { brand, icon } from '../core/icons.js';
import {refreshFeedback} from '../core/refresh.js';
import {delayedProgress} from '../core/pending-view.js';
import { SiteNews } from '../features/news/index.js';
export function createAppUi(context: AppContext) {
    const S = context.state;
    const apiURL = (...args) => context.apiURL(...args);
    const activeUser = (...args) => context.activeUser(...args);
    let toastTimer;
    const app = $('#app');
    const siteNews = new SiteNews(apiURL);
    function toast(message, error = false) { clearTimeout(toastTimer); $('#toast').innerHTML = `<div class="toast ${error ? 'error' : ''}">${esc(message)}</div>`; toastTimer = setTimeout(() => $('#toast').innerHTML = '', 4200); }
    function nav() { return `<nav class="site-nav">${brand()}<div class="nav-right" aria-label="Account navigation">${activeUser() ? `<a class="quiet-button nav-quizzes" href="#dashboard">My quizzes</a><a class="quiet-button nav-settings" href="#settings" aria-label="Settings">${icon('settings',18)}<span class="settings-nav-label">Settings</span></a>` : ''}</div></nav>`; }
    function shell(content) { app.innerHTML = `<div class="shell">${nav()}</div>${siteNews.slot()}<div class="shell">${content}</div>`; siteNews.render(); }
    function loading(message = 'Loading…', title = '') {
        shell(`<main class="page page-pending">${title ? `<h1>${esc(title)}</h1>` : ''}<div class="loading-section" id="page-pending-status" role="status"></div></main>`);
        return delayedProgress($<HTMLElement>('#page-pending-status'),message);
    }
    function modal(title, body, actions = '', onSetup) {
        S.cancelUsageDelete?.(); S.cancelUsageDelete = null;
        $('#modal-root').innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><h2 id="modal-title">${esc(title)}</h2>${body}<div class="modal-actions"><button class="btn ghost" data-action="close-modal">Cancel</button>${actions}</div></section></div>`;
        S.previousFocus = document.activeElement as HTMLElement;S.previousFocusAction=S.previousFocus?.dataset?.action;
        requestAnimationFrame(() => $('.modal input, .modal button')?.focus());
        onSetup?.();
    }
    function closeModal() {
        S.cancelUsageDelete?.();
        S.cancelUsageDelete = null;
        $('#modal-root').innerHTML = '';
        const previous = S.previousFocus;
        const replacement = previous?.id ? document.getElementById(previous.id) : null;
        if (previous?.isConnected) previous.focus();
        else if (replacement) replacement.focus({preventScroll: true});
        else ([...document.querySelectorAll<HTMLButtonElement>('[data-action]')].find(button => button.dataset.action === S.previousFocusAction)
            || document.querySelector<HTMLButtonElement>('[data-action=room-settings]'))?.focus();
    }
    return { refreshFeedback,get toastTimer() { return toastTimer; }, get app() { return app; }, get siteNews() { return siteNews; }, toast, nav, shell, loading, modal, closeModal };
}
