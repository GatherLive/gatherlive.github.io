import {esc} from '../../core/dom.js';

const MINUTE = 60_000, DAY = 86_400_000;
type Hour = {hour: number; offset: number; times: number[]};
type Day = {date: Date; hours: Hour[]};
const dayKey = (date: Date) => [date.getFullYear(), date.getMonth(), date.getDate()].join('/');
const pad = (value: number) => String(value).padStart(2, '0');

function availableDays(now: number, expiry: number) {
    const days = new Map<string, Day>();
    // Walk absolute minutes so daylight saving gaps/folds match participants' actual local time.
    for (let at = (Math.floor(now / MINUTE) + 1) * MINUTE; at < expiry; at += MINUTE) {
        const date = new Date(at), key = dayKey(date);
        let day = days.get(key);
        if (!day) { day = {date, hours: []}; days.set(key, day); }
        let hour = day.hours.at(-1);
        if (!hour || hour.hour !== date.getHours() || hour.offset !== date.getTimezoneOffset()) {
            hour = {hour: date.getHours(), offset: date.getTimezoneOffset(), times: []};
            day.hours.push(hour);
        }
        hour.times.push(at);
    }
    return days;
}

export function announcementDatePicker(open: boolean) {
    return `<details class="announcement-date-picker"${open ? ' open' : ''}><summary>Date and time</summary>
      <div class="announcement-time-fields">
        <div class="field"><label for="announcement-day">Date</label><select id="announcement-day"></select></div>
        <div class="field"><label for="announcement-hour">Hour</label><select id="announcement-hour"></select></div>
        <div class="field"><label for="announcement-minute">Minute</label><select id="announcement-minute"></select></div>
      </div><p class="hint">Use {time} in the message. Participants see it in their time zone.</p>
    </details>`;
}

export function bindAnnouncementDate(form: HTMLFormElement, bounds: () => {now: number; expiry: number}, existing?: number) {
    const day = form.querySelector<HTMLSelectElement>('#announcement-day');
    if (!day) return null;
    const hour = form.querySelector<HTMLSelectElement>('#announcement-hour');
    const minute = form.querySelector<HTMLSelectElement>('#announcement-minute');
    let stamp = '', days = new Map<string, Day>();
    const dateFormat = new Intl.DateTimeFormat(undefined, {weekday: 'short', month: 'short', day: 'numeric'});
    const zoneFormat = new Intl.DateTimeFormat(undefined, {timeZoneName: 'shortOffset'});
    function renderMinutes(preferred?: number) {
        const selected = days.get(day.value)?.hours[Number(hour.value)];
        minute.innerHTML = selected?.times.map(at => `<option value="${at}">${pad(new Date(at).getMinutes())}</option>`).join('') ?? '';
        if (selected?.times.includes(preferred)) minute.value = String(preferred);
    }
    function renderHours(preferred?: number) {
        const hours = days.get(day.value)?.hours ?? [];
        hour.innerHTML = hours.map(({hour, times}, index) => {
            const zone = hours.filter(value => value.hour === hour).length > 1
                ? ' · ' + (zoneFormat.formatToParts(new Date(times[0])).find(part => part.type === 'timeZoneName')?.value ?? '') : '';
            return `<option value="${index}">${pad(hour)}${esc(zone)}</option>`;
        }).join('');
        const match = hours.findIndex(value => value.times.includes(preferred));
        if (match !== -1) hour.value = String(match);
        hour.closest<HTMLElement>('.field').hidden = !hours.length;
        minute.closest<HTMLElement>('.field').hidden = !hours.length;
        renderMinutes(preferred);
    }
    function refresh(preferred = Number(minute.value) || undefined) {
        const {now, expiry} = bounds();
        const key = Math.floor(now / MINUTE) + ':' + expiry;
        if (stamp === key) return;
        stamp = key;
        days = availableDays(now, Number.isFinite(expiry) ? Math.min(expiry, now + 7 * DAY) : now);
        day.innerHTML = '<option value="">No date</option>' + [...days].map(([value, {date}]) =>
            `<option value="${value}">${esc(dateFormat.format(date))}</option>`).join('');
        const selected = preferred ? days.get(dayKey(new Date(preferred))) : null;
        if (selected?.hours.some(value => value.times.includes(preferred))) day.value = dayKey(selected.date);
        renderHours(preferred);
    }
    day.onchange = () => renderHours();
    hour.onchange = () => renderMinutes();
    refresh(existing);
    return {
        form, refresh,
        value() {
            const value = Number(minute.value), {now, expiry} = bounds();
            if (!day.value) return undefined;
            if (!(value > now && value < expiry)) throw new Error('Choose a future time before the room expires.');
            return value;
        }
    };
}
