(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const tool = byId('photo-tool');
  const topics = tool.querySelectorAll('input[name="topic"]');
  const prompts = tool.querySelectorAll('[data-prompts]');
  const invitations = tool.querySelectorAll('[data-invitation]');
  const fields = tool.querySelectorAll('textarea');
  const pending = byId('photo-pending');
  const status = byId('photo-status');
  const copyStatus = byId('copy-status');
  let invitation;

  function choose(index) {
    prompts.forEach((panel, i) => {
      panel.hidden = invitations[i].hidden = i !== index;
    });
    invitation = invitations[index];
    copyStatus.textContent = '';
  }
  topics.forEach((radio, index) => {
    radio.addEventListener('change', () => choose(index));
    if (radio.checked) choose(index);
  });

  // Only the prewritten request and canonical URL can reach the clipboard.
  byId('photo-copy').addEventListener('click', async () => {
    const message = invitation;
    try {
      await navigator.clipboard.writeText(message.textContent);
      if (message === invitation) copyStatus.textContent = copyStatus.dataset.copied;
    } catch {
      if (message !== invitation) return;
      copyStatus.textContent = copyStatus.dataset.manual;
      window.getSelection()?.selectAllChildren(message);
    }
  });

  // A normal block can flow over page breaks, unlike a scrollable textarea.
  function preparePrint() {
    const blank = tool.classList.contains('print-blank');
    fields.forEach(field => {
      field.nextElementSibling.textContent = blank ? '' : field.value;
    });
  }
  function endPrint() {
    tool.classList.remove('print-blank');
    fields.forEach(field => { field.nextElementSibling.textContent = ''; });
  }
  window.addEventListener('beforeprint', preparePrint);
  window.addEventListener('afterprint', endPrint);
  tool.querySelectorAll('[data-blank]').forEach(button => {
    button.addEventListener('click', () => {
      tool.classList.add('print-blank');
      window.print();
    });
  });
  byId('photo-print').addEventListener('click', () => {
    tool.classList.remove('print-blank');
    window.print();
  });
  byId('photo-clear').addEventListener('click', () => {
    fields.forEach(field => { field.value = ''; });
    pending.checked = false;
    endPrint();
    status.textContent = status.dataset.cleared;
  });
  tool.addEventListener('input', () => { status.textContent = ''; });

  tool.querySelectorAll('fieldset, [data-enhance], [data-blank], textarea, #photo-pending')
    .forEach(control => { control.hidden = false; });
  tool.classList.add('interactive');
})();
