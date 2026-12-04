import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Italic,
  Underline,
  List,
  ListOrdered,
  Quote,
  Link2,
  Image as ImageIcon,
  Table as TableIcon,
  Square,
  Code,
  Eye,
  Eraser,
  Sparkles,
  Check
} from 'lucide-react';
import {
  normalizeGoogleDocsHtml,
  convertMarkdownToSafeHtml,
  renderArticleToSafeHtml,
  sanitizeArticleHtml
} from '../../utils/articleContent';
import { sanitizeExternalUrl, sanitizeImageSrc } from '../../utils/url';

interface RichArticleEditorProps {
  value: string;
  onChange: (nextHtml: string) => void;
  onUploadImage: (file: File) => Promise<string>;
  uploadingImage?: boolean;
  onPasteNotice?: (msg: string) => void;
}

export const RichArticleEditor: React.FC<RichArticleEditorProps> = ({
  value,
  onChange,
  onUploadImage,
  uploadingImage = false,
  onPasteNotice
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastEmittedRef = useRef<string>('');
  const savedRangeRef = useRef<Range | null>(null);

  const [sourceMode, setSourceMode] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [linkText, setLinkText] = useState('');
  const [processingPaste, setProcessingPaste] = useState(false);

  // Sync external value (e.g. article hydration or source mode toggle) without breaking cursor position
  useEffect(() => {
    if (sourceMode) return;
    const el = editorRef.current;
    if (!el) return;

    const normalizedDisplay = renderArticleToSafeHtml(value);
    if (value !== lastEmittedRef.current) {
      if (el.innerHTML !== normalizedDisplay) {
        const doc = new DOMParser().parseFromString(normalizedDisplay, 'text/html');
        el.replaceChildren(...Array.from(doc.body.childNodes));
      }
      lastEmittedRef.current = normalizedDisplay;
      if (value && normalizedDisplay !== value) {
        onChange(normalizedDisplay);
      }
    }
  }, [value, sourceMode]);

  const emitChangeFromDom = () => {
    const el = editorRef.current;
    if (!el) return;
    const clean = sanitizeArticleHtml(el.innerHTML);
    lastEmittedRef.current = clean;
    onChange(clean);
  };

  const saveSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (editorRef.current?.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  };

  const restoreSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel) return;
    if (savedRangeRef.current) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
  };

  const execCmd = (command: string, val?: string) => {
    restoreSelection();
    document.execCommand(command, false, val);
    saveSelection();
    emitChangeFromDom();
  };

  const insertHtmlAtCursor = (htmlSnippet: string) => {
    const el = editorRef.current;
    if (!el) return;
    restoreSelection();

    const safeHtml = sanitizeArticleHtml(htmlSnippet);
    if (!safeHtml) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      const parser = new DOMParser();
      const doc = parser.parseFromString(safeHtml, 'text/html');
      Array.from(doc.body.childNodes).forEach((node) => {
        el.appendChild(node.cloneNode(true));
      });
      emitChangeFromDom();
      return;
    }

    const range = sel.getRangeAt(0);
    range.deleteContents();

    const parser = new DOMParser();
    const doc = parser.parseFromString(safeHtml, 'text/html');
    const frag = document.createDocumentFragment();
    let lastInserted: Node | null = null;

    Array.from(doc.body.childNodes).forEach((node) => {
      const cloned = node.cloneNode(true);
      lastInserted = cloned;
      frag.appendChild(cloned);
    });

    range.insertNode(frag);

    if (lastInserted) {
      const nextRange = document.createRange();
      nextRange.setStartAfter(lastInserted);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
      savedRangeRef.current = nextRange.cloneRange();
    }

    emitChangeFromDom();
  };

  const dataUrlToFile = async (dataUrl: string, idx: number): Promise<File | null> => {
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const ext = blob.type.includes('png')
        ? 'png'
        : blob.type.includes('webp')
        ? 'webp'
        : blob.type.includes('gif')
        ? 'gif'
        : 'jpg';
      return new File([blob], `pasted_image_${Date.now()}_${idx}.${ext}`, {
        type: blob.type || 'image/jpeg'
      });
    } catch {
      return null;
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    const clipboard = e.clipboardData;
    if (!clipboard) return;

    const html = clipboard.getData('text/html');
    const plainText = clipboard.getData('text/plain');
    const imageFiles = Array.from(clipboard.files || []).filter((f) =>
      f.type.startsWith('image/')
    );

    // Case 1: User pasted a direct image/screenshot from clipboard
    if (imageFiles.length > 0 && !html && !plainText.trim()) {
      e.preventDefault();
      setProcessingPaste(true);
      try {
        for (const file of imageFiles) {
          const uploadedUrl = await onUploadImage(file);
          const safeUrl = sanitizeImageSrc(uploadedUrl, '');
          if (safeUrl) {
            insertHtmlAtCursor(
              `<figure class="nidpik-article-figure"><img src="${safeUrl}" alt="Article image" /></figure><p><br></p>`
            );
          }
        }
        onPasteNotice?.('Clipboard image uploaded and inserted cleanly!');
      } catch (err: any) {
        onPasteNotice?.(err?.message || 'Image paste upload failed.');
      } finally {
        setProcessingPaste(false);
      }
      return;
    }

    // Case 2: Rich HTML copied from Google Docs / MS Word / Web
    if (html && html.trim()) {
      e.preventDefault();
      let cleanedHtml = normalizeGoogleDocsHtml(html);

      // If pasted HTML contains large embedded base64 images, insert first then auto-upload to Storage/Server
      const parser = new DOMParser();
      const doc = parser.parseFromString(cleanedHtml, 'text/html');
      const base64Imgs = Array.from(doc.body.querySelectorAll('img')).filter((img) =>
        (img.getAttribute('src') || '').startsWith('data:image/')
      );

      if (base64Imgs.length > 0) {
        setProcessingPaste(true);
        try {
          for (let idx = 0; idx < base64Imgs.length; idx++) {
            const img = base64Imgs[idx];
            const src = img.getAttribute('src') || '';
            const file = await dataUrlToFile(src, idx);
            if (file) {
              try {
                const uploadedUrl = await onUploadImage(file);
                const safeUploaded = sanitizeImageSrc(uploadedUrl, '');
                if (safeUploaded) {
                  img.setAttribute('src', safeUploaded);
                }
              } catch {
                // Keep safe raster data URL fallback if upload fails
              }
            }
          }
          cleanedHtml = sanitizeArticleHtml(doc.body.innerHTML);
        } finally {
          setProcessingPaste(false);
        }
      }

      insertHtmlAtCursor(cleanedHtml);
      onPasteNotice?.(
        'Google Docs / Rich Content pasted! Headings, bold, links, lists, tables & boxes preserved.'
      );
      return;
    }

    // Case 3: Plain text containing Markdown (#, ##, **bold**, - lists, tables)
    if (
      plainText &&
      (/(^|\n)\s*#{1,4}\s+\S/m.test(plainText) ||
        /\*\*[^*]+\*\*/.test(plainText) ||
        /(^|\n)\s*[-*]\s+\S/m.test(plainText) ||
        /(^|\n)\s*\|.+\|\s*$/m.test(plainText))
    ) {
      e.preventDefault();
      const converted = convertMarkdownToSafeHtml(plainText);
      insertHtmlAtCursor(converted);
      onPasteNotice?.('Markdown formatted automatically into visual blocks!');
    }
  };

  const handleOpenLinkModal = () => {
    saveSelection();
    const sel = window.getSelection();
    const selectedText = sel ? sel.toString().trim() : '';
    setLinkText(selectedText);
    setLinkUrl('https://');
    setShowLinkModal(true);
  };

  const handleInsertLink = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = linkUrl.trim();
    const isRel = trimmedUrl.startsWith('/') && !trimmedUrl.startsWith('//');
    const safeUrl = isRel ? trimmedUrl : sanitizeExternalUrl(trimmedUrl);
    if (!safeUrl) return;

    const label = (linkText || safeUrl)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const safeHrefAttr = safeUrl.replace(/"/g, '&quot;');
    const attrs = isRel
      ? `href="${safeHrefAttr}"`
      : `href="${safeHrefAttr}" target="_blank" rel="noopener noreferrer nofollow"`;

    insertHtmlAtCursor(`<a ${attrs}>${label}</a> `);
    setShowLinkModal(false);
    setLinkUrl('https://');
    setLinkText('');
  };

  const handleBodyImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploadedUrl = await onUploadImage(file);
      const safeUrl = sanitizeImageSrc(uploadedUrl, '');
      if (safeUrl) {
        const alt =
          file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .replace(/[<>"]/g, '') || 'Article image';
        insertHtmlAtCursor(
          `<figure class="nidpik-article-figure"><img src="${safeUrl}" alt="${alt}" /><figcaption>${alt}</figcaption></figure><p><br></p>`
        );
        onPasteNotice?.('800×600 article image uploaded and inserted!');
      }
    } finally {
      e.target.value = '';
    }
  };

  const insertCalloutBox = () => {
    insertHtmlAtCursor(
      `<div class="nidpik-callout"><p><strong>Pro Tip:</strong> Write your highlighted takeaway or summary box here...</p></div><p><br></p>`
    );
  };

  const insertComparisonTable = () => {
    insertHtmlAtCursor(
      `<table><thead><tr><th>Feature</th><th>Option A</th><th>Option B</th></tr></thead><tbody><tr><td>Price</td><td>₹999</td><td>₹1,499</td></tr><tr><td>Best For</td><td>Budget Buyers</td><td>Heavy Daily Use</td></tr></tbody></table><p><br></p>`
    );
  };

  return (
    <div className="space-y-2">
      {/* GOOGLE DOCS HELPER BANNER */}
      <div className="px-3.5 py-2 bg-blue-50/80 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-blue-950">
        <span className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span>
            <strong>Google Docs Copy-Paste Ready:</strong> Google Docs থেকে সরাসরি কপি (<kbd className="px-1 py-0.5 bg-white border border-blue-200 rounded text-[10px] font-mono">Ctrl+C</kbd>) করে নিচে পেস্ট (<kbd className="px-1 py-0.5 bg-white border border-blue-200 rounded text-[10px] font-mono">Ctrl+V</kbd>) করলে Heading, Bold, Link, List, Table ও Box হুবহু চলে আসবে।
          </span>
        </span>
        {processingPaste && (
          <span className="text-[11px] font-bold text-indigo-700 shrink-0 animate-pulse">
            Processing pasted content...
          </span>
        )}
      </div>

      {/* TOOLBAR */}
      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
        <div className="flex items-center justify-between flex-wrap gap-1.5 p-2 bg-slate-100 border-b border-slate-200 text-xs">
          {!sourceMode ? (
            <div className="flex items-center flex-wrap gap-1">
              {/* Block Format */}
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('formatBlock', 'p');
                }}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md text-[11px] font-semibold cursor-pointer"
                title="Normal Paragraph"
              >
                Normal
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('formatBlock', 'h1');
                }}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-extrabold cursor-pointer"
                title="Heading 1"
              >
                H1
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('formatBlock', 'h2');
                }}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-extrabold cursor-pointer"
                title="Heading 2"
              >
                H2
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('formatBlock', 'h3');
                }}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-bold cursor-pointer"
                title="Heading 3"
              >
                H3
              </button>

              <span className="w-px h-5 bg-slate-300 mx-0.5" />

              {/* Inline */}
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('bold');
                }}
                className="p-1.5 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md cursor-pointer"
                title="Bold"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('italic');
                }}
                className="p-1.5 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md cursor-pointer"
                title="Italic"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('underline');
                }}
                className="p-1.5 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md cursor-pointer"
                title="Underline"
              >
                <Underline className="w-3.5 h-3.5" />
              </button>

              <span className="w-px h-5 bg-slate-300 mx-0.5" />

              {/* Lists & Blocks */}
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('insertUnorderedList');
                }}
                className="p-1.5 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md cursor-pointer"
                title="Bullet List"
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('insertOrderedList');
                }}
                className="p-1.5 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md cursor-pointer"
                title="Numbered List"
              >
                <ListOrdered className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('formatBlock', 'blockquote');
                }}
                className="p-1.5 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md cursor-pointer"
                title="Blockquote"
              >
                <Quote className="w-3.5 h-3.5" />
              </button>

              <span className="w-px h-5 bg-slate-300 mx-0.5" />

              {/* Box, Table, Link, Image */}
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  saveSelection();
                  insertCalloutBox();
                }}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                title="Insert Highlight Box"
              >
                <Square className="w-3 h-3 text-blue-600" />
                <span>Box</span>
              </button>

              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  saveSelection();
                  insertComparisonTable();
                }}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                title="Insert 3×3 Table"
              >
                <TableIcon className="w-3 h-3 text-blue-600" />
                <span>Table</span>
              </button>

              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleOpenLinkModal();
                }}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                title="Insert Link"
              >
                <Link2 className="w-3 h-3 text-blue-600" />
                <span>Link</span>
              </button>

              <label
                onMouseDown={() => saveSelection()}
                className="px-2 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                title="Upload and insert 800×600 image inside article"
              >
                <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                <span>{uploadingImage ? 'Uploading...' : 'Insert Image (800×600)'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  disabled={uploadingImage}
                  onChange={handleBodyImagePick}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  execCmd('removeFormat');
                }}
                className="p-1.5 bg-white hover:bg-slate-200 text-slate-600 border border-slate-200 rounded-md cursor-pointer"
                title="Clear Selection Formatting"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <span className="text-[11px] font-bold text-slate-600 px-1">
              HTML / Markdown Source Mode (Auto-converts cleanly when switching back to Visual Mode)
            </span>
          )}

          {/* Mode Toggle */}
          <button
            type="button"
            onClick={() => {
              if (sourceMode) {
                const converted = renderArticleToSafeHtml(value);
                onChange(converted);
                lastEmittedRef.current = '';
              }
              setSourceMode((prev) => !prev);
            }}
            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer ml-auto"
          >
            {sourceMode ? (
              <>
                <Eye className="w-3 h-3" />
                <span>Visual Mode</span>
              </>
            ) : (
              <>
                <Code className="w-3 h-3" />
                <span>HTML / Code</span>
              </>
            )}
          </button>
        </div>

        {/* INLINE LINK POPOVER */}
        {showLinkModal && !sourceMode && (
          <div className="p-3 bg-blue-50/70 border-b border-blue-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
            <input
              type="text"
              value={linkText}
              onChange={(e) => setLinkText(e.target.value)}
              placeholder="Link Anchor Text (e.g. Check Price on Amazon)"
              className="px-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs flex-1 focus:outline-none focus:border-blue-500"
            />
            <input
              type="text"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://..."
              className="px-3 py-1.5 bg-white border border-blue-200 rounded-lg text-xs font-mono flex-1 focus:outline-none focus:border-blue-500"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleInsertLink}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Insert</span>
              </button>
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="px-2.5 py-1.5 bg-white border border-slate-200 text-slate-600 font-semibold rounded-lg cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* EDITOR SURFACE */}
        {sourceMode ? (
          <textarea
            rows={18}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Write HTML or Markdown here..."
            className="w-full p-4 bg-slate-50 text-xs font-mono leading-relaxed focus:bg-white focus:outline-none min-h-[380px]"
          />
        ) : (
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={emitChangeFromDom}
            onKeyUp={saveSelection}
            onMouseUp={saveSelection}
            onBlur={() => {
              saveSelection();
              emitChangeFromDom();
            }}
            onPaste={handlePaste}
            data-placeholder="এখানে লিখুন বা সরাসরি Google Docs থেকে পুরো আর্টিকেল কপি করে Paste (Ctrl+V) করুন..."
            className="nidpik-article-prose min-h-[420px] max-h-[680px] overflow-y-auto p-5 sm:p-6 bg-white focus:outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400 empty:before:pointer-events-none"
          />
        )}
      </div>
    </div>
  );
};
