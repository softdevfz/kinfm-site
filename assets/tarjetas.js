(() => {
  'use strict';
  const get = id => document.getElementById('cards-' + id);
  const PER_SHEET = 8;
  const now = get('now'), pick = get('pick'), left = get('left'), status = get('status');
  const mine = get('mine'), list = mine.querySelector('ul'), input = get('custom');
  const decks = [...document.querySelectorAll('.cards-deck[data-deck]')];
  const seen = new Set();
  const first = pick.textContent;

  const texts = deck => [...deck.querySelectorAll('.cards-text')].map(node => node.textContent);
  const active = () => [...decks.filter(deck => deck.querySelector('input').checked), mine].flatMap(texts);

  function refresh() {
    for (const deck of decks) deck.classList.toggle('cards-off', !deck.querySelector('input').checked);
    mine.hidden = !list.children.length;
    get('blank').hidden = !get('more').checked;
    const cards = active().length, all = cards + (get('more').checked ? PER_SHEET : 0);
    get('count').textContent = get('count').dataset.count.replace('{n}', cards).replace('{pages}', Math.ceil(all / PER_SHEET));
    get('print').disabled = !all;
    remaining();
  }
  function remaining() {
    left.textContent = left.dataset.left.replace('{n}', active().filter(text => !seen.has(text)).length);
  }
  pick.addEventListener('click', () => {
    const all = active(), pool = all.filter(text => !seen.has(text));
    if (!pool.length) {
      now.textContent = all.length ? now.dataset.done : now.dataset.empty;
      seen.clear();
      pick.textContent = first;
    } else {
      const text = pool[Math.floor(Math.random() * pool.length)];
      seen.add(text);
      now.textContent = text;
      pick.textContent = pick.dataset.again;
    }
    remaining();
  });
  function add() {
    const text = input.value.trim().replace(/\s+/g, ' ');
    const same = [...decks, mine].flatMap(texts).some(other => other.toLowerCase() === text.toLowerCase());
    if (!text || same) { status.textContent = text ? status.dataset.duplicate : status.dataset.blank; input.focus(); return; }
    const card = decks[0].querySelector('li').cloneNode(true);
    card.querySelector('.cards-text').textContent = text;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = status.dataset.remove;
    remove.setAttribute('aria-label', status.dataset.remove + ': ' + text);
    remove.addEventListener('click', () => { card.remove(); seen.delete(text); refresh(); input.focus(); });
    card.append(remove);
    list.append(card);
    input.value = '';
    status.textContent = status.dataset.added;
    refresh();
    input.focus();
  }
  get('add').addEventListener('click', add);
  input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); add(); } });
  get('print').addEventListener('click', () => window.print());
  for (const box of [...decks.map(deck => deck.querySelector('input')), get('more')]) {
    box.hidden = false;
    box.addEventListener('change', refresh);
  }
  document.getElementById('draw').hidden = get('controls').hidden = get('jump').hidden = false;
  refresh();
})();
