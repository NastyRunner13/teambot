import { X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useExit } from '../lib/motion';

const LEAVE: Keyframe[] = [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.98)' }];

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Before the dialog is closed below: it measures where it was.
  useExit(ref, LEAVE, 130);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    // showModal() focuses the first focusable element (the close button). React's autoFocus runs
    // earlier, while the dialog is still hidden, so dialogs mark their first field with data-autofocus.
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => {
      if (e.target !== e.currentTarget) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) onClose();
    }}>
      <div className="modal-head">
        <h2 id={titleId} className="grow">{title}</h2>
        <button className="btn ghost icon" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </dialog>
  );
}
