(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const guide = byId('interview');
  const boxes = new Map(Array.from(guide.querySelectorAll('[data-choice]'),
    box => [box.nextElementSibling.textContent, box]));
  const openers = Array.from(guide.querySelectorAll('.quick [data-choice]'));
  const chosen = new Map();
  const list = byId('picked');
  const input = byId('custom-question');
  const feedback = byId('feedback');
  const copy = byId('copy');
  const print = byId('print');
  const manual = byId('manual');
  const text = byId('copy-text');

  function refresh() {
    const count = chosen.size;
    byId('total').textContent = count;
    byId('empty').hidden = count > 0;
    copy.disabled = print.disabled = !count;
    manual.hidden = true;
    text.value = '';
    feedback.textContent = feedback.dataset.count + ' · ' + count;
    byId('quick-add').setAttribute('aria-disabled', String(openers.every(box => box.checked)));
  }

  function select(question) {
    if (chosen.has(question)) return;
    const box = boxes.get(question);
    if (box) box.checked = true;
    const row = document.createElement('li');
    chosen.set(question, row);
    row.textContent = question;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = list.dataset.remove;
    remove.setAttribute('aria-label', list.dataset.remove + ' · ' + question);
    remove.addEventListener('click', () => {
      const neighbor = row.nextElementSibling || row.previousElementSibling;
      deselect(question);
      (neighbor ? neighbor.querySelector('button') : input).focus();
    });
    row.append(remove);
    list.append(row);
  }

  function deselect(question) {
    const row = chosen.get(question);
    if (!row) return;
    row.remove();
    chosen.delete(question);
    const box = boxes.get(question);
    if (box) box.checked = false;
    refresh();
  }

  function addCustom() {
    const question = input.value.trim();
    if (!question || chosen.has(question)) {
      feedback.textContent = question ? feedback.dataset.duplicate : feedback.dataset.blank;
    } else {
      select(question);
      input.value = '';
      refresh();
    }
    input.focus();
  }

  for (const [question, box] of boxes) {
    box.checked = false;
    box.addEventListener('change', () => {
      if (box.checked) {
        select(question);
        refresh();
      } else {
        deselect(question);
      }
    });
  }
  byId('quick-add').addEventListener('click', () => {
    for (const box of openers) select(box.nextElementSibling.textContent);
    refresh();
  });
  const all = Array.from(boxes.keys());
  for (const button of guide.querySelectorAll('[data-pack]')) {
    button.addEventListener('click', () => {
      for (const n of button.dataset.pack.split(' ')) select(all[n]);
      byId('list').focus({preventScroll: true});  // Focus alone stops halfway down a long list.
      byId('list').scrollIntoView();
      refresh();
    });
  }
  // Without a share sheet the link opens WhatsApp. It never carries the reader's own list.
  byId('quick-share').addEventListener('click', event => {
    if (!navigator.share) return;
    event.preventDefault();
    navigator.share({text: new URL(byId('quick-share').href).searchParams.get('text')}).catch(() => {});
  });
  byId('add').addEventListener('click', addCustom);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) addCustom();
  });

  copy.addEventListener('click', async () => {
    const lines = Array.from(chosen.keys(), (q, i) => (i + 1) + '. ' + q).join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      feedback.textContent = feedback.dataset.copied;
    } catch {
      manual.hidden = false;
      text.value = lines;
      text.focus();
      text.select();
    }
  });
  print.addEventListener('click', () => {
    guide.classList.add('print-list');
    window.print();
  });
  window.addEventListener('afterprint', () => guide.classList.remove('print-list'));
  byId('print-all').addEventListener('click', () => {
    guide.classList.remove('print-list');
    window.print();
  });

  // Keep the unenhanced page readable and printable even if this script is unavailable.
  for (const box of boxes.values()) box.hidden = false;
  for (const id of ['list', 'quick-add', 'hint', 'packs']) byId(id).hidden = false;
  guide.querySelector('.guide-bar').hidden = false;
  guide.classList.add('interactive');
})();
