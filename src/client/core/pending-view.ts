import {esc} from './dom.js';

export const LOADING_DELAY = 450;

export function delayedProgress(target: HTMLElement | null, message: string) {
    if (!target) return () => {};
    const timer = window.setTimeout(() => {
        if (target.isConnected) target.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(message)}`;
    }, LOADING_DELAY);
    return () => window.clearTimeout(timer);
}
