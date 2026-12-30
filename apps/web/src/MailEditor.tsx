import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
// The application disables synthesized font styles. Load real local italic
// faces with this lazy editor so italic and bold-italic match the sent markup.
import '@fontsource/dm-sans/latin-400-italic.css';
import '@fontsource/dm-sans/latin-700-italic.css';
import {
  Bold,
  Italic,
  Underline,
  List,
  ListOrdered,
  Link2,
  Unlink,
  Undo2,
  Redo2,
  RemoveFormatting,
  Check,
  X,
} from 'lucide-react';
import {
  MAIL_HTML_MAX_BYTES,
  MAIL_TEXT_MAX_BYTES,
  mailTextBytes,
  mailTextToHtml,
  safeEditorHtml,
  safeMailLink,
} from './mail-text';

type Body = { text: string; html?: string };
type Selection = { from: number; to: number; wasLink: boolean };

export default function MailEditor({
  value,
  onChange,
  disabled = false,
  invalid = false,
}: {
  value: Body;
  onChange: (body: Body) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const id = useId();
  const change = useRef(onChange);
  change.current = onChange;
  const lastEmitted = useRef<Body>(value);
  const [initialContent] = useState(() =>
    value.html === undefined ? mailTextToHtml(value.text) : safeEditorHtml(value.html),
  );
  const linkInput = useRef<HTMLInputElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const [linkSelection, setLinkSelection] = useState<Selection | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [linkError, setLinkError] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [toolbarIndex, setToolbarIndex] = useState(0);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          HTMLAttributes: { target: null, rel: null },
          isAllowedUri: (url) => !!safeMailLink(url),
        },
      }),
    ],
    content: initialContent,
    parseOptions: { preserveWhitespace: 'full' },
    editable: !disabled,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': 'Message',
        'aria-multiline': 'true',
        'aria-describedby': `${id}-help`,
        class: 'mail-rich-text',
        spellcheck: 'true',
      },
      transformPastedHTML: (html) =>
        mailTextBytes(html) <= MAIL_HTML_MAX_BYTES ? safeEditorHtml(html) : '',
      handleDOMEvents: {
        // ProseMirror parses HTML before handlePaste, so bound clipboard input
        // at the native event boundary before a document is constructed.
        paste: (_view, event) => {
          const html = event.clipboardData?.getData('text/html') || '';
          if (
            mailTextBytes(html) > MAIL_HTML_MAX_BYTES ||
            mailTextBytes(event.clipboardData?.getData('text/plain') || '') > MAIL_TEXT_MAX_BYTES
          ) {
            event.preventDefault();
            setPasteError(
              'This paste is too large. Paste a smaller section or use paste as plain text.',
            );
            return true;
          }
          try {
            if (html) safeEditorHtml(html, true);
          } catch {
            event.preventDefault();
            setPasteError(
              'This formatting is too complex to paste. Paste as plain text or use a smaller section.',
            );
            return true;
          }
          setPasteError('');
          return false;
        },
      },
    },
    onTransaction: ({ transaction }) => {
      // Numeric selection ranges belong to the original document. Editing or
      // undoing while the link form is open cancels that pending insertion.
      if (transaction.docChanged) setLinkSelection(null);
    },
    onUpdate: ({ editor: activeEditor }) => {
      setPasteError('');
      const next = {
        text: activeEditor.getText({ blockSeparator: '\n\n' }),
        html: activeEditor.getHTML(),
      };
      lastEmitted.current = next;
      change.current(next);
    },
  });
  const format = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current
        ? {
            bold: current.isActive('bold'),
            italic: current.isActive('italic'),
            underline: current.isActive('underline'),
            bullet: current.isActive('bulletList'),
            ordered: current.isActive('orderedList'),
            link: current.isActive('link'),
            undo: current.can().undo(),
            redo: current.can().redo(),
            empty: current.isEmpty,
          }
        : null,
  });
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled, false);
    editor.setOptions({
      editorProps: {
        ...editor.options.editorProps,
        attributes: {
          role: 'textbox',
          'aria-label': 'Message',
          'aria-multiline': 'true',
          'aria-disabled': disabled ? 'true' : 'false',
          'aria-invalid': invalid ? 'true' : 'false',
          'aria-describedby': `${id}-help${invalid ? ' mail-body-limit' : ''}`,
          class: 'mail-rich-text',
          spellcheck: 'true',
          tabindex: '0',
        },
      },
    });
    if (disabled) setLinkSelection(null);
  }, [editor, disabled, invalid, id]);
  useEffect(() => {
    if (
      !editor ||
      (lastEmitted.current.text === value.text && lastEmitted.current.html === value.html)
    )
      return;
    lastEmitted.current = value;
    const html = value.html === undefined ? mailTextToHtml(value.text) : safeEditorHtml(value.html);
    if (editor.getHTML() !== html) {
      setLinkSelection(null);
      editor.commands.setContent(html, {
        emitUpdate: false,
        parseOptions: { preserveWhitespace: 'full' },
      });
    }
  }, [editor, value.text, value.html]);
  useEffect(() => {
    if (linkSelection) linkInput.current?.focus();
  }, [linkSelection]);
  const locked = disabled || !editor;
  const closeLink = () => {
    setLinkSelection(null);
    if (editor && linkSelection) editor.chain().focus().setTextSelection(linkSelection).run();
  };
  const applyLink = () => {
    if (!editor || !linkSelection || locked) return;
    const input = linkUrl.trim();
    const href = safeMailLink(/^[a-z][a-z\d+.-]*:/i.test(input) ? input : 'https://' + input);
    if (!href) {
      setLinkError('Enter a valid https://, http:// or mailto: link.');
      return;
    }
    const chain = editor.chain().focus().setTextSelection(linkSelection);
    if (linkSelection.from === linkSelection.to && !linkSelection.wasLink) {
      chain
        .insertContent({
          type: 'text',
          text: linkText.trim() || href,
          marks: [{ type: 'link', attrs: { href } }],
        })
        .run();
    } else chain.extendMarkRange('link').setLink({ href }).run();
    setLinkSelection(null);
  };
  const controls: {
    label: string;
    icon: ReactNode;
    active?: boolean;
    unavailable?: boolean;
    run: () => void;
  }[] = [
    {
      label: 'Bold',
      icon: <Bold />,
      active: format?.bold,
      run: () => {
        editor?.chain().focus().toggleBold().run();
      },
    },
    {
      label: 'Italic',
      icon: <Italic />,
      active: format?.italic,
      run: () => {
        editor?.chain().focus().toggleItalic().run();
      },
    },
    {
      label: 'Underline',
      icon: <Underline />,
      active: format?.underline,
      run: () => {
        editor?.chain().focus().toggleUnderline().run();
      },
    },
    {
      label: 'Bulleted list',
      icon: <List />,
      active: format?.bullet,
      run: () => {
        editor?.chain().focus().toggleBulletList().run();
      },
    },
    {
      label: 'Numbered list',
      icon: <ListOrdered />,
      active: format?.ordered,
      run: () => {
        editor?.chain().focus().toggleOrderedList().run();
      },
    },
    {
      label: 'Insert link',
      icon: <Link2 />,
      active: format?.link,
      run: () => {
        if (!editor) return;
        const selection = editor.state.selection;
        setLinkUrl(editor.getAttributes('link').href || '');
        setLinkText('');
        setLinkError('');
        setLinkSelection({
          from: selection.from,
          to: selection.to,
          wasLink: editor.isActive('link'),
        });
      },
    },
    {
      label: 'Remove link',
      icon: <Unlink />,
      unavailable: !format?.link,
      run: () => {
        editor?.chain().focus().extendMarkRange('link').unsetLink().run();
      },
    },
    {
      label: 'Clear formatting',
      icon: <RemoveFormatting />,
      run: () => {
        editor?.chain().focus().unsetAllMarks().clearNodes().run();
      },
    },
    {
      label: 'Undo',
      icon: <Undo2 />,
      unavailable: !format?.undo,
      run: () => {
        editor?.chain().focus().undo().run();
      },
    },
    {
      label: 'Redo',
      icon: <Redo2 />,
      unavailable: !format?.redo,
      run: () => {
        editor?.chain().focus().redo().run();
      },
    },
  ];
  return (
    <div className="mail-editor-field">
      <span className="mail-editor-label">Message</span>
      <div
        className={`mail-editor${disabled ? ' is-disabled' : ''}${invalid ? ' is-invalid' : ''}`}
      >
        <div
          className="mail-editor-toolbar"
          role="toolbar"
          aria-label="Message formatting"
          aria-controls={`${id}-content`}
          ref={toolbar}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const buttons = Array.from(
              toolbar.current?.querySelectorAll<HTMLButtonElement>('button') || [],
            );
            const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? buttons.length - 1
                  : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) %
                    buttons.length;
            setToolbarIndex(next);
            buttons[next]?.focus();
          }}
        >
          {controls.map((control, index) => (
            <button
              key={control.label}
              type="button"
              className="mail-format-button"
              aria-label={control.label}
              title={control.label}
              aria-pressed={control.active}
              aria-disabled={locked || control.unavailable || undefined}
              tabIndex={toolbarIndex === index ? 0 : -1}
              onFocus={() => setToolbarIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (!locked && !control.unavailable) control.run();
              }}
            >
              {control.icon}
            </button>
          ))}
        </div>
        {linkSelection && (
          <div
            className="mail-link-editor"
            role="group"
            aria-label="Insert or edit a link"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeLink();
              }
              if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
                event.preventDefault();
                applyLink();
              }
            }}
          >
            <label className="field">
              <span>Link address</span>
              <input
                ref={linkInput}
                value={linkUrl}
                onChange={(event) => setLinkUrl(event.target.value)}
                type="text"
                inputMode="url"
                placeholder="https://example.com"
                autoComplete="off"
                aria-invalid={!!linkError}
                aria-describedby={linkError ? `${id}-link-error` : undefined}
              />
            </label>
            {linkSelection.from === linkSelection.to && !linkSelection.wasLink && (
              <label className="field">
                <span>Text to display (optional)</span>
                <input
                  value={linkText}
                  onChange={(event) => setLinkText(event.target.value)}
                  maxLength={1000}
                />
              </label>
            )}
            {linkError && (
              <p className="notice danger" role="alert" id={`${id}-link-error`}>
                {linkError}
              </p>
            )}
            <div className="mail-link-actions">
              <button type="button" className="button primary" onClick={applyLink}>
                <Check size={18} />
                Apply link
              </button>
              <button type="button" className="button" onClick={closeLink}>
                <X size={18} />
                Cancel link
              </button>
            </div>
          </div>
        )}
        <div
          id={`${id}-content`}
          className={format?.empty ? 'mail-editor-content is-empty' : 'mail-editor-content'}
          data-placeholder="Write your message…"
        >
          <EditorContent editor={editor} />
        </div>
      </div>
      <p id={`${id}-help`} className="mail-editor-help">
        Use the toolbar or Ctrl/⌘ + B, I or U. Tab moves between the toolbar and message.
      </p>
      {pasteError && (
        <p className="notice danger" role="alert">
          {pasteError}
        </p>
      )}
    </div>
  );
}
