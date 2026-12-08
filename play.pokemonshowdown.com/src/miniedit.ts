// MiniEdit: ContentEditable-based rich source editor

// True WYSIWYG is really complex, and <textarea> is really limited, but if you
// have a use-case which is approximately "syntax highlighting", you can achieve
// that relatively easily.

// On Google, the most common hack for syntax highlighting is to put an invisible
// <textarea> on top of syntax highlighted text, but this only works if your
// text is monospace and syntax highlighting doesn't change its metrics. This
// approach is more flexible and only requires textContent to be preserved.

// Inspired by https://github.com/SjonHortensius/LRTEditor
// and https://codepen.io/brianmearns/pen/YVjZWw?editors=0010

const MAX_UNDO_HISTORY = 100;
export type MiniEditPlugin = new (editor: MiniEdit) => unknown;
export type MiniEditSelection = { start: number, end: number } | null;
export class MiniEdit {
	static plugins: MiniEditPlugin[] = [];

	element: HTMLElement;

	/**
	 * Takes the plaintext `textContent` of the element, and renders it
	 * in syntax-highlighted form. This must not change the resulting
	 * `textContent`, because the data needs to flow two ways to
	 * correctly respond to all the possible ways users can input text.
	 *
	 * It should, however, add a trailing `\n` if the text doesn't end
	 * with one. This is because HTML ignores trailing newlines, so if
	 * it doesn't already exist and the user types a newline at the end
	 * of the text, it wouldn't appear.
	 *
	 * Return false if no update is needed.
	 */
	_setContent: (text: string) => boolean | void;
	/** For listening to user edits, including paste and undo. */
	onInput?: () => void;
	pushHistory?: (text: string, selection: MiniEditSelection) => void;
	reformatTimeout: Timeout | null = null;
	composing = false;
	lastSelection: MiniEditSelection = null;
	selectionChangeTimeout: Timeout | null = null;
	pointerFocus = false;
	pointerFocusTimeout: Timeout | null = null;
	onSelectionChange = () => {
		if (this.selectionChangeTimeout) clearTimeout(this.selectionChangeTimeout);
		// while blurring, selectionchange can fire after `getSelection()` is reset to 0,0
		// but before `activeElement` is changed; setTimeout avoids recording this wrong selection
		this.selectionChangeTimeout = setTimeout(() => {
			this.selectionChangeTimeout = null;
			if (document.activeElement !== this.element || !document.hasFocus()) return;
			this.lastSelection = this.getSelection() || this.lastSelection;
		}, 0);
	};
	onPointerDown = () => {
		this.pointerFocus = true;
		if (this.pointerFocusTimeout) clearTimeout(this.pointerFocusTimeout);
		this.pointerFocusTimeout = setTimeout(() => {
			this.pointerFocus = false;
			this.pointerFocusTimeout = null;
		}, 0);
	};
	onFocus = () => {
		// Chrome bug: unlike textarea, contentEditable doesn't restore selection on focus
		if (!this.pointerFocus) this.setSelection(this.lastSelection);
	};
	onKeyDown = (ev: KeyboardEvent) => {
		if (ev.isComposing || ev.defaultPrevented) return;
		if (ev.keyCode === 13) { // enter
			this.replaceSelection('\n');
			ev.preventDefault();
		}
	};

	constructor(
		el: HTMLElement, options: {
			setContent: MiniEdit['_setContent'], onKeyDown?: (ev: KeyboardEvent) => void,
			onInput?: () => void, readOnly?: boolean,
		}
	) {
		this.element = el;

		this._setContent = options.setContent;
		if (options.readOnly) return;
		this.onInput = options.onInput;
		this.onKeyDown = options.onKeyDown || this.onKeyDown;

		this.element.setAttribute('contentEditable', 'true');
		this.element.setAttribute('autoComplete', 'off');
		this.element.setAttribute('spellCheck', 'false');
		this.element.addEventListener('input', ev => {
			if (this.composing || (ev as any).isComposing) return;
			this.handleNativeInput();
		});
		this.element.addEventListener('compositionstart', () => {
			this.composing = true;
		});
		this.element.addEventListener('compositionend', () => {
			// browsers disagree on whether input or compositionend happens first,
			// so check the formatting after either event
			this.composing = false;
			this.handleNativeInput();
		});
		this.element.addEventListener('pointerdown', this.onPointerDown);
		this.element.addEventListener('focus', this.onFocus);
		this.element.addEventListener('keydown', this.onKeyDown);
		document.addEventListener('selectionchange', this.onSelectionChange);

		for (const Plugin of MiniEdit.plugins) new Plugin(this);
	}
	destroy() {
		document.removeEventListener('selectionchange', this.onSelectionChange);
		if (this.reformatTimeout) clearTimeout(this.reformatTimeout);
		if (this.selectionChangeTimeout) clearTimeout(this.selectionChangeTimeout);
		if (this.pointerFocusTimeout) clearTimeout(this.pointerFocusTimeout);
	}

	/** return true from callback for an early return */
	private traverseText(node: Node, callback: (node: Text) => boolean): boolean {
		if (node.nodeType === 3) {
			if (callback(node as Text)) return true;
		} else {
			for (let i = 0, len = node.childNodes.length; i < len; ++i) {
				if (this.traverseText(node.childNodes[i], callback)) return true;
			}
		}
		return false;
	}

	setValue(text: string, selection = this.getSelection()): void {
		this._setContent(text);

		this.setSelection(selection);
		this.pushHistory?.(text, selection);
	}
	getValue(): string {
		const text = this.element.textContent || '';
		if (text.endsWith('\n')) return text.slice(0, -1);
		return text;
	}
	private handleNativeInput() {
		this.pushHistory?.(this.getValue(), this.getSelection());
		this.onInput?.();
		if (this.reformatTimeout) return;
		this.reformatTimeout = setTimeout(() => {
			this.reformatTimeout = null;
			if (this.composing) return;
			const selection = document.activeElement === this.element ? this.getSelection() : null;
			if (this._setContent(this.getValue()) !== false) this.setSelection(selection);
		}, 0);
	}
	replaceSelection(text: string): void {
		const selection = this.getSelection()!;
		const oldContent = this.getValue();
		const newText = oldContent.slice(0, selection.start) + text + oldContent.slice(selection.end);
		this.setValue(newText, { start: selection.start + text.length, end: selection.start + text.length });
		this.onInput?.();
	}

	getSelection(): MiniEditSelection {
		const sel = window.getSelection();
		if (!sel?.rangeCount) return null;
		const range = sel.getRangeAt(0);
		if (!this.element.contains(range.commonAncestorContainer)) return null;

		// Select All and empty fields can put the endpoints on elements instead of text nodes.
		const before = document.createRange();
		before.selectNodeContents(this.element);
		before.setEnd(range.startContainer, range.startOffset);
		const length = this.getValue().length;
		const start = Math.min(before.toString().length, length);
		return { start, end: Math.min(start + range.toString().length, length) };
	}

	setSelection(sel: MiniEditSelection): void {
		if (sel === null) return;
		this.lastSelection = sel;

		const range = document.createRange();
		let offset = 0;
		let found = false;
		range.collapse(true);

		if (this.traverseText(this.element, n => {
			const nextOffset = offset + n.length;

			if (!found && sel.start >= offset && sel.start <= nextOffset) {
				range.setStart(n, sel.start - offset);
				found = true;
			}

			if (found && sel.end >= offset && sel.end <= nextOffset) {
				range.setEnd(n, sel.end - offset);
				return true;
			}

			offset = nextOffset;
			return false;
		})) {
			const selection = window.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);
		}
	}
	select(): void {
		this.setSelection({ start: 0, end: this.getValue().length });
	}
}

const HTML_BLOCK_TAGS = [
	'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT',
	'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
	'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE',
	'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
];
// Pasting can disrupt newlines, so they get manually processed here.
// Unfortunately, this is massively complicated by an Android Chrome bug.
export class MiniEditPastePlugin {
	constructor(editor: MiniEdit) {
		editor.element.addEventListener('paste', e => {
			// Manually insert plain-text contents so we keep newlines
			const text = this.getClipboardPlainText(e.clipboardData!);
			editor.replaceSelection(text);
			e.preventDefault();
		});
	}
	getClipboardPlainText(data: DataTransfer): string {
		const text = data.getData('text/plain');
		// Android Chrome bug: getData('text/plain') doesn't include newlines
		// no, putting it directly in and grabbing it from `element.textContent`
		// doesn't work, either
		const html = data.getData('text/html');
		if (!html || text.includes('\n')) return text;

		const htmlText = this.htmlToPlainText(html);
		return htmlText.trim().includes('\n') ? htmlText : text;
	}

	htmlToPlainText(html: string): string {
		// contenteditable is really janky so this is kind of just wild guessing
		// this is really just a backup flow for the Android Chrome bug that should be
		// avoided if at all possible
		return html
			// in theory the first two shouldn't show up in pasted HTML, but who knows?
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
			// handle newlines
			// .replace(/\n/g, '<br>') // in case they're in <pre>?
			.replace(/\n/g, '') // Firefox bug: just adds random newlines for fun apparently???
			.replace(new RegExp(`</?(?:${HTML_BLOCK_TAGS.join('|')})\\b[^>]*>`, 'gi'), '\n')
			.replace(/\n{2,}/g, '\n')
			.replace(/<br\b[^>]*>\n?/gi, '\n')
			// everything else
			.replace(/<[^>]*>/g, '')
			.replace(/^\n+$/g, '')
			.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (entity, value) => {
				switch (value.toLowerCase()) {
				case 'amp': return '&';
				case 'gt': return '>';
				case 'lt': return '<';
				case 'nbsp': return ' ';
				case 'quot': return '"';
				case 'apos': return "'";
				default:
					if (!value.startsWith('#')) return entity;
					const code = value.charAt(1).toLowerCase() === 'x' ?
						parseInt(value.slice(2), 16) : parseInt(value.slice(1), 10);
					return isNaN(code) ? entity : String.fromCharCode(code);
				}
			});
	}
}
MiniEdit.plugins.push(MiniEditPastePlugin);

// We can't use the native undo/redo feature because browsers just get so
// confused by our syntax highlighting, so we have to reimplement it.
// We can intercept ctrl+z and ctrl+y, but we can't intercept the browser's
// UI so things like Edit -> Undo will simply not work. I am sorry to say
// that there is no solution and this is just what webdev is like.
export class MiniEditUndoPlugin {
	editor: MiniEdit;
	undoIndex: number | null = null;
	ignoreInput = false;
	history: { text: string, selection: MiniEditSelection }[] = [];

	constructor(editor: MiniEdit) {
		this.editor = editor;
		this.history.push({ text: editor.getValue(), selection: { start: 0, end: 0 } });

		this.editor.pushHistory = this.onPushHistory;
		editor.element.addEventListener('keydown', this.onKeyDown);
	}

	onPushHistory = (text: string, selection: MiniEditSelection) => {
		if (this.ignoreInput) {
			// This change was triggered by undo/redo, don't record it
			this.ignoreInput = false;
			return;
		}

		// compositionend and its final input event can report the same edit.
		const current = this.history[this.undoIndex ?? this.history.length - 1];
		if (current.text === text) {
			current.selection = selection;
			return;
		}
		if (this.undoIndex !== null) {
			// chop off everything after the current undo index
			this.history.splice(this.undoIndex + 1);
			this.undoIndex = null;
		}

		this.history.push({ text, selection });

		if (this.history.length > MAX_UNDO_HISTORY) this.history.shift();
	};

	onKeyDown = (e: KeyboardEvent) => {
		if (e.isComposing) return;
		// ctrl+z or cmd+z
		const undoPressed = (e.ctrlKey && e.keyCode === 90) || (e.metaKey && !e.shiftKey && e.keyCode === 90);
		// ctrl+y or cmd+shift+z
		const redoPressed = (e.ctrlKey && e.keyCode === 89) || (e.metaKey && e.shiftKey && e.keyCode === 90);

		if (undoPressed) {
			e.preventDefault();
			this.undoIndex ??= this.history.length - 1;
			this.undoIndex--;

			if (this.undoIndex < 0) { // can't undo further
				this.undoIndex = 0;
				return;
			}
		} else if (redoPressed) {
			e.preventDefault();
			if (this.undoIndex === null) return;
			this.undoIndex++;

			if (this.undoIndex > this.history.length - 1) { // can't redo further
				this.undoIndex = null;
				return;
			}
		} else {
			return;
		}

		const { text, selection } = this.history[this.undoIndex];
		this.ignoreInput = true;
		this.editor.setValue(text, selection);
		this.editor.onInput?.();
	};
}
MiniEdit.plugins.push(MiniEditUndoPlugin);
