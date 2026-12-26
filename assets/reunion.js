(() => {
  'use strict';

  const get = name => document.getElementById('reunion-' + name);
  const tool = get('tool');
  const plan = get('plan');
  const result = get('result');
  const labels = result.dataset;
  const pieces = get('pieces');
  const times = get('times');
  const cadence = get('cadence');
  const day = get('day');
  const hostDay = document.getElementById('host-day');
  const message = get('message');
  const rows = get('rows');
  const controls = tool.querySelectorAll('[data-piece]');
  const headers = Array.from(tool.querySelectorAll('th'), th => th.textContent);
  const DAY = 24 * 60;
  const pad = n => String(n).padStart(2, '0');
  const clock = minute => pad(Math.floor(minute / 60) % 24) + ':' + pad(minute % 60);
  const range = (start, end) => clock(start) + '–' + clock(end) + (end >= DAY ? ' +1' : '');
  let texts;

  function minutes(value) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
    const [hours, mins] = value.split(':').map(Number);
    return hours * 60 + mins;
  }

  // Work in elapsed minutes, independent of dates and the device's time zone.
  function schedule(start, end, length, gap) {
    if (end < start) end += DAY;
    const slots = [];
    for (let t = start; t + length <= end; t += length + gap) {
      slots.push(range(t, t + length));
    }
    return slots;
  }

  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  function showError(text) {
    pieces.hidden = true;
    result.textContent = text;
  }

  function update() {
    texts = {};
    controls.forEach(group => {
      group.querySelector('[role="status"]').textContent = '';
      group.querySelector('textarea').hidden = true;
    });
    const start = minutes(get('start').value);
    const end = minutes(get('end').value);
    const length = get('length').valueAsNumber;
    const gap = get('gap').valueAsNumber;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return showError(labels.time);
    if (!Number.isSafeInteger(length) || length < 1) return showError(labels.length);
    if (!Number.isSafeInteger(gap) || gap < 0) return showError(labels.gap);

    const slots = schedule(start, end, length, gap);
    const count = slots.length;
    if (!count) return showError(labels.empty);

    const finish = start + (count - 1) * (length + gap) + length;
    const summary = range(start, finish);
    const overnight = finish >= DAY;
    const note = overnight ? '\n' + day.textContent : '';
    day.hidden = hostDay.hidden = !overnight;
    result.textContent = (count === 1 ? labels.one : labels.many.replace('{count}', count))
      + ' · ' + summary + (overnight ? ' · ' + day.textContent : '');

    // A long day of very short slots would make individual times illegible on one sheet.
    // Give the exact interval on the sign, and always list every slot in the private log.
    const compact = count > 120;
    const lines = compact ? [summary] : slots;
    times.dataset.columns = lines.length <= 8 ? 1 : lines.length <= 24 ? 2 : lines.length <= 60 ? 3 : 4;
    times.replaceChildren(...lines.map(line => element('li', line)));
    cadence.hidden = !compact;
    cadence.textContent = compact ? cadence.dataset.template
      .replace('{step}', length + gap).replace('{length}', length) : '';
    texts.sign = lines.join('\n') + (compact ? '\n' + cadence.textContent : '') + note;

    message.textContent = message.dataset.template
      .replace('{length}', length).replace('{start}', clock(start))
      .replace('{end}', clock(finish) + (overnight ? ' ' + message.dataset.tomorrow : ''));
    texts.invite = message.textContent;

    rows.replaceChildren(...slots.map(slot => {
      const row = document.createElement('tr');
      row.append(element('td', slot), element('td', ''), element('td', ''), element('td', ''));
      return row;
    }));
    texts.host = [document.getElementById('host-title').textContent,
      document.getElementById('host-reminder').textContent, headers.join('\t'),
      ...slots.map(slot => slot + '\t__________\t__________\t________________')].join('\n') + note;
    pieces.hidden = false;
  }

  controls.forEach(group => {
    const piece = group.dataset.piece;
    const [copy, print] = group.querySelectorAll('button');
    const status = group.querySelector('[role="status"]');
    const manual = group.querySelector('textarea');
    copy.addEventListener('click', async () => {
      const text = texts[piece];
      if (!text) return;
      manual.hidden = true;
      try {
        await navigator.clipboard.writeText(text);
        if (texts[piece] === text) status.textContent = tool.dataset.copied;
      } catch {
        if (texts[piece] !== text) return;
        status.textContent = tool.dataset.manual;
        manual.value = text;
        manual.hidden = false;
        manual.focus();
        manual.select();
      }
    });
    print.addEventListener('click', () => {
      tool.dataset.print = piece;
      window.print();
    });
    group.hidden = false;
  });
  window.addEventListener('afterprint', () => { delete tool.dataset.print; });
  plan.addEventListener('input', update);
  update();
  plan.hidden = get('sign').hidden = false;
})();
