// desktop/src/renderer/types/bootstrap.d.ts
//
// Bootstrap does not ship its own type declarations for the JavaScript
// bundle. The dialogs of the page use it directly, so the two classes that
// are used are declared here - without this declaration every import of
// "bootstrap" would be an error of the type checker.
//
// Only the parts that the renderer really uses are declared: the dialog,
// the toast and the options that are passed to them.

declare module 'bootstrap' {
  // The options of a dialog.
  export interface ModalOptions {
    backdrop?: boolean | 'static';
    focus?: boolean;
    keyboard?: boolean;
  }

  // A dialog of the page.
  export class Modal {
    constructor(element: Element, options?: ModalOptions);
    show(): void;
    hide(): void;
    toggle(): void;
    dispose(): void;
  }

  // The options of a toast.
  export interface ToastOptions {
    autohide?: boolean;
    delay?: number;
  }

  // The small message in the corner of the page.
  export class Toast {
    constructor(element: Element, options?: ToastOptions);
    show(): void;
    hide(): void;
    dispose(): void;
  }
}
