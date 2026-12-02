import {esc} from '../../core/dom.js';

export function countdownLabel(endsAt, now) {
  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
  if (!Number.isFinite(seconds)) return '0:00';
  const pad = value => String(value).padStart(2, '0');
  if (seconds <= 3600) return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`;
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds / 3600) % 24;
  return `${days ? days + 'd ' : ''}${pad(hours)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

export function announcementText(item, now) {
  const {text, countdown, schedule} = item;
  if (schedule && Number.isFinite(schedule.at) && schedule.at > 0 && schedule.at < 8.64e15 &&
      Number.isInteger(schedule.start) && Number.isInteger(schedule.end) &&
      schedule.start >= 0 && schedule.start <= schedule.end && schedule.end <= text.length) {
    const date = new Date(schedule.at);
    const label = date.toLocaleString([], {month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'});
    const time = `<time class="announcement-date" datetime="${date.toISOString()}">${esc(label)}</time>`;
    return schedule.start === text.length ? esc(text) + ' · ' + time : esc(text.slice(0, schedule.start)) + time + esc(text.slice(schedule.end));
  }
  if (!countdown || !Number.isFinite(countdown.endsAt) || Math.abs(countdown.endsAt) > 8.64e15 || !Number.isInteger(countdown.start) || !Number.isInteger(countdown.end) || countdown.start < 0 || countdown.end <= countdown.start || countdown.end > text.length) return esc(text);
  return esc(text.slice(0, countdown.start)) + `<time class="announcement-countdown${now >= countdown.endsAt ? ' is-finished' : ''}" role="timer" aria-live="off" aria-label="Time remaining" datetime="${new Date(countdown.endsAt).toISOString()}" data-announcement-countdown>${countdownLabel(countdown.endsAt, now)}</time>` + esc(text.slice(countdown.end));
}

export function tickAnnouncement(item, now, root = document) {
  if (!item?.countdown) return;
  const clock = root.querySelector('[data-announcement-countdown]');
  if (!clock) return;
  const label = countdownLabel(item.countdown.endsAt, now);
  if (clock.textContent !== label) {
    clock.textContent = label;
    clock.classList.toggle('is-finished', now >= item.countdown.endsAt);
  }
}
