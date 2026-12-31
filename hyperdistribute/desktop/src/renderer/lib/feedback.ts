// desktop/src/renderer/lib/feedback.ts
//
// The feedback of the user interface: the toast and the confirmation
// dialog.
//
// Both work on the DOM of the page, so they are kept out of the components
// that use them. Every component that shows a message or asks a question
// imports the same functions - the dialogs are then the same everywhere.

import { computed, ref } from 'vue';
import { Modal, Toast } from 'bootstrap';
import { t } from './i18n';

// The toast of the page. The markup lives in the view, the text is put
// into it from here.
export function showToast(message: string, isError = false): void {
  const toastEl = document.getElementById('appToast');
  if (!toastEl) return;
  const content = document.getElementById('toastContent');
  if (content) {
    content.textContent = message;
    content.className = isError ? 'text-danger w-100' : 'text-success w-100';
  }
  const toast = new Toast(toastEl, { delay: 5000 });
  toast.show();
}

// The text of an error: the IPC bridge reports the reason of a failure in
// the message of the error.
export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  const text = String(err ?? '').trim();
  return text && text !== '[object Object]' ? text : t('common.unknownError');
}

// Escapes the text that is put into the markup of a dialog.
export function escapeHtml(str: string): string {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Puts a text on the clipboard and tells the user that it worked.
export async function copyToClipboard(text: string, label: string): Promise<void> {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(t('toast.copied', { label }));
  } catch (err) {
    showToast(t('toast.couldNotCopy', { error: String((err as Error)?.message || err) }), true);
  }
}

// Every confirmation dialog gets its own id - a fixed id would produce
// duplicate ids in the document as soon as two dialogs exist.
let confirmModalCounter = 0;

// The dialogs that are open right now. They are removed from the document
// when they are closed.
const openModals: HTMLElement[] = [];

// True while a confirmation dialog is open. The actions that would start a
// second one (like the restore from the drive) are disabled in that time.
// A counter, not a flag: two dialogs can be open at the same time and the
// actions stay disabled until the last one is closed.
//
// The counter lives in the module, so every component that asks a question
// shares it - a dialog that is opened by the card is seen by the dialog of
// the channel info as well.
const openConfirmDialogs = ref(0);

// True while at least one confirmation dialog is open.
export const confirmDialogOpen = computed(() => openConfirmDialogs.value > 0);

// A confirmation dialog with an optional second choice. The second button
// is only shown when a second action is given.
export function confirmAction(
  title: string,
  message: string,
  onConfirm: () => void,
  onConfirmAlt?: () => void,
  altLabel?: string,
  confirmLabel = t('common.confirm')
): void {
  const safeTitle = escapeHtml(title);
  // Newlines are kept as line breaks - without them the whole message would
  // collapse into a single line.
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br>');
  const safeConfirmLabel = escapeHtml(confirmLabel);
  const safeAltLabel = altLabel ? escapeHtml(altLabel) : '';
  const modalId = `confirmModal-${++confirmModalCounter}`;
  const altButton = onConfirmAlt && safeAltLabel
    ? `<button type="button" class="btn btn-outline-danger" id="${modalId}-alt">${safeAltLabel}</button>`
    : '';
  const modalHtml = `
    <div class="modal fade" id="${modalId}" tabindex="-1" data-bs-theme="dark">
      <div class="modal-dialog modal-sm">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">${safeTitle}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <p>${safeMessage}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${escapeHtml(t('common.cancel'))}</button>
            ${altButton}
            <button type="button" class="btn btn-danger" id="${modalId}-yes">${safeConfirmLabel}</button>
          </div>
        </div>
      </div>
    </div>
  `;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = modalHtml;
  const modalEl = wrapper.firstElementChild as HTMLElement;
  document.body.appendChild(modalEl);
  openModals.push(modalEl);
  const modal = new Modal(modalEl);
  const yesBtn = modalEl.querySelector(`#${modalId}-yes`) as HTMLButtonElement;
  const altBtn = onConfirmAlt && safeAltLabel
    ? (modalEl.querySelector(`#${modalId}-alt`) as HTMLButtonElement)
    : null;

  // A second click must not run the action twice: the buttons are disabled
  // before the action starts and the dialog only reacts once.
  let taken = false;
  const runOnce = (action: () => void) => {
    if (taken) return;
    taken = true;
    yesBtn.disabled = true;
    if (altBtn) altBtn.disabled = true;
    modal.hide();
    action();
  };

  yesBtn.addEventListener('click', () => runOnce(onConfirm));
  if (altBtn && onConfirmAlt) {
    altBtn.addEventListener('click', () => runOnce(onConfirmAlt));
  }
  modalEl.addEventListener('hidden.bs.modal', () => {
    openConfirmDialogs.value = Math.max(0, openConfirmDialogs.value - 1);
    if (modalEl.parentNode) document.body.removeChild(modalEl);
    const idx = openModals.indexOf(modalEl);
    if (idx > -1) openModals.splice(idx, 1);
  });
  openConfirmDialogs.value += 1;
  modal.show();
}

// Removes the dialogs that are still open. The view calls it when it goes
// away - a dialog that stays in the document would be left behind.
export function removeOpenConfirmModals(): void {
  openModals.forEach((modalEl) => {
    if (modalEl && modalEl.parentNode) {
      modalEl.remove();
    }
  });
  openModals.length = 0;
  openConfirmDialogs.value = 0;
}

// Opens a dialog that may still be closing.
//
// A dialog that is closed runs an animation for a moment. A "show" during
// that animation is dropped by the dialog library - the dialog stays closed
// and the click looks like it did nothing. The dialog is opened as soon as it
// is really closed. If the closing never finishes, it is opened anyway after
// a moment - a dialog that can never be opened is worse than a slow one.
let pendingModalOpen = 0;

export function showModalWhenReady(modal: Modal, modalEl: HTMLElement): void {
  const isOpen = modalEl.classList.contains('show');
  const isVisible = modalEl.style.display !== 'none'
    && getComputedStyle(modalEl).display !== 'none';
  if (isVisible && !isOpen) {
    pendingModalOpen += 1;
    const token = pendingModalOpen;
    let opened = false;
    const openNow = () => {
      if (opened || token !== pendingModalOpen) return;
      opened = true;
      modal.show();
    };
    modalEl.addEventListener('hidden.bs.modal', openNow, { once: true });
    window.setTimeout(openNow, 600);
    return;
  }
  modal.show();
}
