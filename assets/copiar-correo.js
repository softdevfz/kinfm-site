(() => {
  'use strict';

  function selectAddress(node) {
    const selection = window.getSelection && window.getSelection();
    if (!selection) return;
    if (typeof selection.selectAllChildren === 'function') {
      selection.selectAllChildren(node);
      return;
    }
    if (typeof document.createRange === 'function') {
      const range = document.createRange();
      range.selectNodeContents(node);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  for (const box of document.querySelectorAll('[data-mail-fallback]')) {
    const address = box.querySelector('[data-mail-address]');
    const button = box.querySelector('[data-mail-copy]');
    const status = box.querySelector('[data-mail-status]');
    if (!address || !button || !status) continue;
    button.hidden = false;
    button.addEventListener('click', async () => {
      const text = address.textContent.trim();
      status.textContent = '';
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
          throw new Error('Clipboard unavailable');
        }
        await navigator.clipboard.writeText(text);
        status.textContent = button.dataset.mailCopied;
      } catch {
        selectAddress(address);
        status.textContent = button.dataset.mailManual;
      }
    });
  }
})();
