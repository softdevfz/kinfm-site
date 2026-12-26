(() => {
  'use strict';
  const get = id => document.getElementById('ann-' + id);
  const view = get('view');
  const rows = get('rows');
  const title = get('title');
  const status = get('status');
  const manual = get('text');
  const copy = get('copy');
  const print = get('print');
  const turns = [];
  let revision = 0;

  function refresh() {
    revision++;
    manual.value = status.textContent = '';
    manual.hidden = true;
    const full = view.value === 'all';
    const visible = turns.filter(({select}) =>
      full || select.value === view.value || select.value === 'compare');
    document.getElementById('total').textContent = turns.length;
    title.textContent = title.dataset.title + ' · ' + view.selectedOptions[0].textContent;
    get('empty').hidden = visible.length > 0;
    copy.disabled = print.disabled = !visible.length;
    rows.replaceChildren();
    for (const [index, {row, scene, select}] of visible.entries()) {
      const role = select.selectedOptions[0].textContent;
      const cue = (index + 1) + '. ' + scene + ' · ' + role;
      row.querySelector('.ann-cue').textContent = cue;
      row.querySelector('.ann-edit').hidden = !full;
      row.querySelector('[data-up]').disabled = index === 0;
      row.querySelector('[data-down]').disabled = index === visible.length - 1;
      const shared = ['both', 'compare'].includes(select.value);
      const voices = full && shared ? ['a', 'b'] : [full ? select.value : view.value];
      row.querySelector('.print-note').textContent = voices.map(voice =>
        voice.toUpperCase() + ' · ' + rows.dataset.file).join('\n');
      rows.append(row);
    }
  }

  function move(turn, offset) {
    const index = turns.indexOf(turn);
    turns.splice(index, 1);
    turns.splice(index + offset, 0, turn);
    refresh();
    turn.row.querySelector('.ann-cue').focus();
  }

  function prepare(box) {
    const row = get('row').content.firstElementChild.cloneNode(true);
    const scene = box.closest('section').querySelector('h3').textContent;
    const question = box.nextElementSibling.querySelector('span').textContent;
    const select = row.querySelector('select');
    const turn = {row, scene, select};
    select.value = box.value;
    row.querySelector('.ann-line').textContent = question;
    select.setAttribute('aria-label', row.querySelector('label span').textContent + ' · ' + question);
    for (const button of row.querySelectorAll('button')) {
      button.setAttribute('aria-label', button.textContent + ' · ' + question);
    }
    select.addEventListener('change', () => {
      box.nextElementSibling.querySelector('strong').textContent = select.selectedOptions[0].textContent;
      refresh();
      select.focus();
    });
    row.querySelector('[data-up]').addEventListener('click', () => move(turn, -1));
    row.querySelector('[data-down]').addEventListener('click', () => move(turn, 1));
    row.querySelector('[data-remove]').addEventListener('click', () => {
      const index = turns.indexOf(turn);
      box.checked = false;
      turns.splice(index, 1);
      refresh();
      const neighbor = turns[index] || turns[index - 1];
      (neighbor ? neighbor.row.querySelector('.ann-cue') : box).focus();
    });
    box.addEventListener('change', () => {
      if (box.checked) turns.push(turn);
      else turns.splice(turns.indexOf(turn), 1);
      view.value = 'all';
      refresh();
    });
    if (box.checked) turns.push(turn);
    box.hidden = false;
  }

  // Copy the same cues, prompts and recording notes that will appear on paper.
  copy.addEventListener('click', async () => {
    const blocks = [title.textContent, get('names').textContent, get('consent').textContent,
      get('guide').textContent];
    for (const row of rows.children) {
      blocks.push(['.ann-cue', '.ann-line', '.print-note'].map(s => row.querySelector(s).textContent).join('\n'));
    }
    const text = blocks.join('\n\n');
    const current = revision;
    try {
      await navigator.clipboard.writeText(text);
      if (revision !== current) return;
      status.textContent = status.dataset.copied;
      manual.hidden = true;
      manual.value = '';
    } catch {
      if (revision !== current) return;
      status.textContent = status.dataset.manual;
      manual.value = text;
      manual.hidden = false;
      manual.focus();
      manual.select();
    }
  });
  print.addEventListener('click', () => window.print());
  view.addEventListener('change', refresh);
  for (const box of get('scenes').querySelectorAll('input')) prepare(box);
  refresh();
  get('script').hidden = get('hint').hidden = false;
  get('tool').querySelector('.guide-bar').hidden = false;
  get('tool').classList.add('interactive');
})();
