(() => {
  'use strict';
  const get = name => document.getElementById('recipe-' + name);
  const steps = get('steps');
  const add = get('add');
  const editor = get('editor');
  const status = get('status');
  const manual = get('text');
  const notes = get('notes');
  let revision = 0;

  // Never leave an old copy on screen after an edit or a change of order.
  function edited() {
    revision++;
    status.textContent = manual.value = '';
    manual.hidden = true;
  }
  editor.addEventListener('input', edited);

  function numberSteps() {
    Array.from(steps.children).forEach((step, index) => {
      const title = steps.dataset.step + ' ' + (index + 1);
      step.querySelector('h3').textContent = title;
      step.querySelector('[data-up]').disabled = index === 0;
      step.querySelector('[data-down]').disabled = index === steps.children.length - 1;
      step.querySelectorAll('button').forEach(button => {
        button.setAttribute('aria-label', button.textContent + ' · ' + title);
      });
    });
    edited();
  }

  function addStep() {
    const step = get('step').content.firstElementChild.cloneNode(true);
    const heading = step.querySelector('h3');
    step.querySelector('[data-up]').addEventListener('click', () => {
      steps.insertBefore(step, step.previousElementSibling);
      numberSteps();
      heading.focus();
    });
    step.querySelector('[data-down]').addEventListener('click', () => {
      steps.insertBefore(step.nextElementSibling, step);
      numberSteps();
      heading.focus();
    });
    step.querySelector('[data-remove]').addEventListener('click', () => {
      if (lines(step).length && !window.confirm(steps.dataset.confirm)) return;
      const next = step.nextElementSibling || step.previousElementSibling;
      step.remove();
      numberSteps();
      (next ? next.querySelector('h3') : add).focus();
    });
    steps.append(step);
    numberSteps();
    return step;
  }
  add.addEventListener('click', () => addStep().querySelector('textarea').focus());

  function lines(group) {
    const result = [];
    group.querySelectorAll('textarea').forEach(field => {
      const value = field.value.trim();
      if (value) result.push(field.previousElementSibling.textContent + ' — ' + value);
    });
    return result;
  }

  // Both outputs follow the live order. Omit empty fields, including unchecked amounts.
  function recipe() {
    const blocks = [lines(get('details'))];
    for (const section of [...steps.children, get('story')]) {
      const entries = lines(section);
      if (entries.length) blocks.push([section.querySelector('h3').textContent, ...entries]);
    }
    return blocks.filter(block => block.length).map(block => block.join('\n'));
  }

  get('copy').addEventListener('click', async () => {
    const blocks = recipe();
    if (!blocks.length) {
      status.textContent = status.dataset.empty;
      return;
    }
    const text = [get('title').textContent, ...blocks].join('\n\n');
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

  // The browser's Print command also gets full-length text, never a clipped textarea.
  let blank = false;
  window.addEventListener('beforeprint', () => {
    const blocks = blank ? [] : recipe();
    notes.replaceChildren();
    for (const block of blocks) {
      const paragraph = document.createElement('p');
      paragraph.textContent = block;
      notes.append(paragraph);
    }
    get('blank').hidden = blocks.length > 0;
  });
  window.addEventListener('afterprint', () => {
    blank = false;
    get('blank').hidden = false;
    notes.replaceChildren();
  });
  get('print').addEventListener('click', () => {
    blank = false;
    window.print();
  });
  get('tool').querySelectorAll('[data-blank]').forEach(button => {
    button.addEventListener('click', () => {
      blank = true;
      window.print();
    });
    button.hidden = false;
  });
  addStep();
  editor.hidden = false;
  get('tool').classList.add('interactive');
})();
