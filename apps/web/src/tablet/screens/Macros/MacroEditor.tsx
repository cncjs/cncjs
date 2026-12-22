import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import api from 'app/api';
import i18n from 'app/lib/i18n';
import macroVariables from 'app/widgets/Macro/variables';
import { ConfirmDialog, InlineMessage, Sheet, TouchButton, showToast } from '../../ui';
import { type MacroRecord, insertAtCaret, validateMacro } from './macroLogic';
import styles from './MacroEditor.styl';

type VariableItem = string | { type: string; text: string };

export interface MacroEditorProps {
  /** The macro to edit, or null for a new one. */
  macro: MacroRecord | null;
  /** A macro is running: nothing is saved or deleted meanwhile. */
  blocked: boolean;
  onClose: () => void;
  /** Called after a successful save or delete; the screen reloads its list. */
  onChanged: () => void;
}

/** Server error body `{ msg }` / `{ message }` of a rejected api call (the superagent response), or a fallback. */
const serverMessage = (res: unknown, fallback: string): string => {
  const body = res && typeof res === 'object' ? (res as { body?: { msg?: unknown; message?: unknown } }).body : undefined;
  const text = body && (body.message || body.msg);
  return typeof text === 'string' && text ? text : fallback;
};

/** Create / edit sheet for one macro: name, G-code, variables picker (inserted at the caret), delete with confirm. */
const MacroEditor = ({ macro, blocked, onClose, onChanged }: MacroEditorProps) => {
  const [name, setName] = useState(macro ? macro.name : '');
  const [content, setContent] = useState(macro ? macro.content : '');
  const [touched, setTouched] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<{ start: number; end: number } | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The editor sheet is not mounted while the picker is open (like the macro sheet behind its confirm), so the
  // textarea is new afterwards: put the focus and the caret back behind the inserted text.
  useLayoutEffect(() => {
    const textarea = contentRef.current;
    if (!picking && textarea && caret.current) {
      textarea.focus();
      textarea.setSelectionRange(caret.current.start, caret.current.end);
    }
  }, [picking]);

  const checked = validateMacro(name, content);
  const canSave = !blocked && checked.ok && !busy;
  const nameInvalid = touched && !checked.ok && checked.field === 'name';
  const contentInvalid = touched && !checked.ok && checked.field === 'content';
  const title = macro ? i18n._('Edit Macro') : i18n._('New Macro');

  const openPicker = () => {
    const textarea = contentRef.current;
    caret.current = textarea
      ? { start: textarea.selectionStart, end: textarea.selectionEnd }
      : { start: content.length, end: content.length };
    setPicking(true);
  };

  const pick = (snippet: string) => {
    const at = caret.current || { start: content.length, end: content.length };
    const next = insertAtCaret(content, at.start, at.end, snippet);
    caret.current = { start: next.caret, end: next.caret };
    setContent(next.text);
    setError(null);
    setPicking(false);
  };

  const save = async () => {
    // Checked again here, not only when rendering: a macro may have started since.
    setTouched(true);
    if (!canSave || !checked.ok) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = { name: checked.name, content: checked.content };
      if (macro) {
        await api.macros.update(macro.id, body);
      } else {
        await api.macros.create(body);
      }
    } catch (res) {
      if (alive.current) {
        setBusy(false);
        setError(i18n._('The macro could not be saved: {{- message}}', {
          message: serverMessage(res, i18n._('the server did not answer')),
        }));
      }
      return;
    }
    showToast(i18n._('Macro "{{- name}}" saved', { name: checked.name }), 'ok');
    onChanged();
    onClose();
  };

  const remove = async () => {
    if (!macro || blocked) {
      setConfirmingDelete(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.macros.delete(macro.id);
    } catch (res) {
      if (alive.current) {
        setBusy(false);
        setConfirmingDelete(false);
        setError(i18n._('The macro could not be deleted: {{- message}}', {
          message: serverMessage(res, i18n._('the server did not answer')),
        }));
      }
      return;
    }
    showToast(i18n._('Macro "{{- name}}" deleted', { name: macro.name }), 'ok');
    onChanged();
    onClose();
  };

  return (
    <>
      <Sheet
        open={!picking && !confirmingDelete}
        placement="full"
        title={title}
        hideClose
        onClose={onClose}
        data-testid="tablet-macro-edit"
        footer={(
          <>
            {macro && (
              <TouchButton
                className={styles.delete}
                variant="danger" icon="trash"
                disabled={blocked || busy}
                data-testid="tablet-macro-edit-delete"
                onClick={() => setConfirmingDelete(true)}
              >
                {i18n._('Delete')}
              </TouchButton>
            )}
            <TouchButton data-testid="tablet-macro-edit-cancel" onClick={onClose}>
              {i18n._('Cancel')}
            </TouchButton>
            <TouchButton
              variant="primary"
              disabled={!canSave}
              data-testid="tablet-macro-edit-save"
              onClick={save}
            >
              {busy ? i18n._('Saving') : i18n._('Save')}
            </TouchButton>
          </>
        )}
      >
        <div className={styles.form}>
          <div>
            <label className={styles.label} htmlFor="tablet-macro-edit-name">{i18n._('Macro Name')}</label>
            <input
              id="tablet-macro-edit-name"
              type="text"
              enterKeyHint="next"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className={`${styles.field} ${styles.name}${nameInvalid ? ` ${styles.invalid}` : ''}`}
              aria-invalid={nameInvalid}
              data-testid="tablet-macro-edit-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setTouched(true);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (contentRef.current) {
                    contentRef.current.focus();
                  }
                }
              }}
              onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
            />
            {nameInvalid && <p className={styles.fieldError} data-testid="tablet-macro-edit-name-invalid">{i18n._('Enter a name.')}</p>}
          </div>
          <div className={styles.codeBox}>
            <div className={styles.codeHead}>
              <label className={styles.label} htmlFor="tablet-macro-edit-content">{i18n._('Macro Commands')}</label>
              <TouchButton
                variant="ghost" icon="plus"
                data-testid="tablet-macro-edit-variables" onClick={openPicker}
              >
                {i18n._('Macro Variables')}
              </TouchButton>
            </div>
            <textarea
              id="tablet-macro-edit-content"
              ref={contentRef}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              className={`${styles.field} ${styles.content}${contentInvalid ? ` ${styles.invalid}` : ''}`}
              aria-invalid={contentInvalid}
              data-testid="tablet-macro-edit-content"
              value={content}
              onChange={(event) => {
                setContent(event.target.value);
                setTouched(true);
                setError(null);
              }}
              onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
            />
            {contentInvalid && <p className={styles.fieldError} data-testid="tablet-macro-edit-content-invalid">{i18n._('Enter the G-code or commands of the macro.')}</p>}
          </div>
          {blocked && (
            <InlineMessage tone="warn" data-testid="tablet-macro-edit-blocked">
              {i18n._('A macro is running. Macros can be saved or deleted when it has finished.')}
            </InlineMessage>
          )}
          {error && <InlineMessage tone="danger" data-testid="tablet-macro-edit-error">{error}</InlineMessage>}
        </div>
      </Sheet>
      <Sheet
        open={picking}
        placement="full"
        title={i18n._('Macro Variables')}
        onClose={() => setPicking(false)}
        data-testid="tablet-macro-vars"
      >
        <div className={styles.picker}>
          {(macroVariables as VariableItem[]).map((item, index) => {
            if (typeof item === 'object') {
              // eslint-disable-next-line react/no-array-index-key
              return <h3 key={index} className={styles.group}>{item.text}</h3>;
            }
            return (
              <button
                // eslint-disable-next-line react/no-array-index-key
                key={index} type="button"
                className={styles.variable} data-testid="tablet-macro-var"
                onClick={() => pick(item)}
              >
                {item.replace(/\n$/, '')}
              </button>
            );
          })}
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirmingDelete}
        title={i18n._('Delete macro?')}
        message={i18n._('"{{- name}}" will be deleted for good, on the desktop UI as well.', { name: macro ? macro.name : '' })}
        confirmLabel={i18n._('Delete')}
        tone="danger"
        data-testid="tablet-macro-delete-confirm"
        onConfirm={remove}
        onCancel={() => setConfirmingDelete(false)}
      />
    </>
  );
};

export default MacroEditor;
