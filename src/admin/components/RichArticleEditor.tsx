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
  Check,
  Upload,
  PanelLeft,
  PanelRight,
  AlignCenter,
  LayoutList,
  Trash2,
  X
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

type ImageLayoutMode = 'inline-card' | 'split-left' | 'split-right' | 'compact';
type ImageSizeMode = 'sm' | 'md' | 'lg';

function escapeText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str: string): string {
  return escapeText(str).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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
  const selectedImgRef = useRef<HTMLImageElement | null>(null);

  const [sourceMode, setSourceMode] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [linkText, setLinkText] = useState('');
  const [processingPaste, setProcessingPaste] = useState(false);

  // Image & Layout Inserter State
  const [showImagePanel, setShowImagePanel] = useState(false);
  const [imgLayout, setImgLayout] = useState<ImageLayoutMode>('inline-card');
  const [imgSize, setImgSize] = useState<ImageSizeMode>('md');
  const [imgUrlInput, setImgUrlInput] = useState('');
  const [imgCaption, setImgCaption] = useState('');
  const [imgSideText, setImgSideText] = useState('');

  // Quick Floating/Docked Controls when an existing image in body is clicked
  const [activeImageSelected, setActiveImageSelected] = useState(false);

  // Sync external value without breaking cursor position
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

  const buildImageBlockHtml = (
    safeSrc: string,
    layout: ImageLayoutMode,
    size: ImageSizeMode,
    captionText: string,
    sideCopy: string
  ): string => {
    const cleanCaption = captionText.trim();
    const altAttr = escapeAttr(cleanCaption || 'Article image');
    const srcAttr = escapeAttr(safeSrc);
    const sizeClass = `nidpik-img-${size}`;
    const bodyCopyHtml = sideCopy.trim()
      ? `<p>${escapeText(sideCopy.trim())}</p>`
      : `<p><strong>Highlight:</strong> এখানে ছবিটির পাশের মূল পয়েন্ট বা বর্ণনা লিখুন (মোবাইল ও ডেস্কটপে এটি পাশাপাশি সুন্দর দেখাবে)।</p>`;

    if (layout === 'inline-card') {
      return `<div class="nidpik-inline-card"><figure class="nidpik-split-media"><img src="${srcAttr}" alt="${altAttr}" /></figure><div class="nidpik-split-body">${bodyCopyHtml}</div></div><p><br></p>`;
    }

    if (layout === 'split-left') {
      return `<div class="nidpik-split-left"><figure class="nidpik-split-media"><img src="${srcAttr}" alt="${altAttr}" />${
        cleanCaption ? `<figcaption>${escapeText(cleanCaption)}</figcaption>` : ''
      }</figure><div class="nidpik-split-body">${bodyCopyHtml}</div></div><p><br></p>`;
    }

    if (layout === 'split-right') {
      return `<div class="nidpik-split-right"><div class="nidpik-split-body">${bodyCopyHtml}</div><figure class="nidpik-split-media"><img src="${srcAttr}" alt="${altAttr}" />${
        cleanCaption ? `<figcaption>${escapeText(cleanCaption)}</figcaption>` : ''
      }</figure></div><p><br></p>`;
    }

    return `<figure class="nidpik-article-figure nidpik-figure-compact ${sizeClass}"><img src="${srcAttr}" alt="${altAttr}" class="${sizeClass}" />${
      cleanCaption ? `<figcaption>${escapeText(cleanCaption)}</figcaption>` : ''
    }</figure><p><br></p>`;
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

    if (imageFiles.length > 0 && !html && !plainText.trim()) {
      e.preventDefault();
      setProcessingPaste(true);
      try {
        for (const file of imageFiles) {
          const uploadedUrl = await onUploadImage(file);
          const safeUrl = sanitizeImageSrc(uploadedUrl, '');
          if (safeUrl) {
            insertHtmlAtCursor(
              buildImageBlockHtml(safeUrl, 'compact', 'md', '', '')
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

    if (html && html.trim()) {
      e.preventDefault();
      let cleanedHtml = normalizeGoogleDocsHtml(html);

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
    setShowImagePanel(false);
  };

  const handleInsertLink = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = linkUrl.trim();
    const isRel = trimmedUrl.startsWith('/') && !trimmedUrl.startsWith('//');
    const safeUrl = isRel ? trimmedUrl : sanitizeExternalUrl(trimmedUrl);
    if (!safeUrl) return;

    const label = escapeText(linkText || safeUrl);
    const safeHrefAttr = escapeAttr(safeUrl);
    const attrs = isRel
      ? `href="${safeHrefAttr}"`
      : `href="${safeHrefAttr}" target="_blank" rel="noopener noreferrer nofollow"`;

    insertHtmlAtCursor(`<a ${attrs}>${label}</a> `);
    setShowLinkModal(false);
    setLinkUrl('https://');
    setLinkText('');
  };

  const handleBodyImageUploadAndInsert = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploadedUrl = await onUploadImage(file);
      const safeUrl = sanitizeImageSrc(uploadedUrl, '');
      if (safeUrl) {
        const autoCaption =
          imgCaption.trim() ||
          file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .replace(/[<>"]/g, '') ||
          '';
        insertHtmlAtCursor(
          buildImageBlockHtml(safeUrl, imgLayout, imgSize, autoCaption, imgSideText)
        );
        onPasteNotice?.('Mobile-friendly image block inserted into article!');
        setShowImagePanel(false);
        setImgUrlInput('');
        setImgCaption('');
        setImgSideText('');
      }
    } finally {
      e.target.value = '';
    }
  };

  const handleInsertImageFromUrl = () => {
    const safeUrl = sanitizeImageSrc(imgUrlInput.trim(), '');
    if (!safeUrl) {
      onPasteNotice?.('Please enter a valid image URL (https://... or /uploads/...).');
      return;
    }
    insertHtmlAtCursor(
      buildImageBlockHtml(safeUrl, imgLayout, imgSize, imgCaption, imgSideText)
    );
    onPasteNotice?.('Image block inserted into article!');
    setShowImagePanel(false);
    setImgUrlInput('');
    setImgCaption('');
    setImgSideText('');
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target && target.tagName === 'IMG') {
      selectedImgRef.current = target as HTMLImageElement;
      setActiveImageSelected(true);
    } else {
      selectedImgRef.current = null;
      setActiveImageSelected(false);
    }
    saveSelection();
  };

  const updateSelectedImageSize = (size: ImageSizeMode) => {
    const img = selectedImgRef.current;
    if (!img || !editorRef.current?.contains(img)) return;
    img.classList.remove('nidpik-img-sm', 'nidpik-img-md', 'nidpik-img-lg');
    img.classList.add(`nidpik-img-${size}`);
    const fig = img.closest('figure');
    if (fig) {
      fig.classList.remove('nidpik-img-sm', 'nidpik-img-md', 'nidpik-img-lg');
      fig.classList.add(`nidpik-img-${size}`);
    }
    emitChangeFromDom();
  };

  const updateSelectedImageLayout = (layout: ImageLayoutMode) => {
    const img = selectedImgRef.current;
    if (!img || !editorRef.current?.contains(img)) return;

    const existingSplit = img.closest('.nidpik-split-left, .nidpik-split-right, .nidpik-inline-card') as HTMLElement | null;
    const existingFig = img.closest('figure') as HTMLElement | null;

    if (layout === 'compact') {
      const src = img.getAttribute('src') || '';
      const alt = img.getAttribute('alt') || 'Article image';
      const fig = document.createElement('figure');
      fig.className = 'nidpik-article-figure nidpik-figure-compact nidpik-img-md';
      const newImg = document.createElement('img');
      newImg.src = src;
      newImg.alt = alt;
      newImg.className = 'nidpik-img-md';
      fig.appendChild(newImg);

      if (existingSplit) {
        const body = existingSplit.querySelector('.nidpik-split-body');
        const parent = existingSplit.parentNode;
        if (parent) {
          parent.insertBefore(fig, existingSplit);
          if (body && body.textContent?.trim()) {
            const p = document.createElement('p');
            p.textContent = body.textContent.trim();
            parent.insertBefore(p, existingSplit);
          }
          parent.removeChild(existingSplit);
        }
      } else if (existingFig) {
        existingFig.className = 'nidpik-article-figure nidpik-figure-compact nidpik-img-md';
        img.className = 'nidpik-img-md';
      } else {
        img.replaceWith(fig);
      }
      selectedImgRef.current = fig.querySelector('img');
      emitChangeFromDom();
      return;
    }

    // Converting to split-left, split-right, or inline-card
    const targetClass =
      layout === 'split-left'
        ? 'nidpik-split-left'
        : layout === 'split-right'
        ? 'nidpik-split-right'
        : 'nidpik-inline-card';

    if (existingSplit) {
      existingSplit.className = targetClass;
      const media = existingSplit.querySelector('.nidpik-split-media');
      const body = existingSplit.querySelector('.nidpik-split-body');
      if (media && body) {
        if (layout === 'split-right') {
          existingSplit.appendChild(body);
          existingSplit.appendChild(media);
        } else {
          existingSplit.appendChild(media);
          existingSplit.appendChild(body);
        }
      }
      emitChangeFromDom();
      return;
    }

    const wrapper = document.createElement('div');
    wrapper.className = targetClass;

    const mediaFig = document.createElement('figure');
    mediaFig.className = 'nidpik-split-media';
    const newImg = document.createElement('img');
    newImg.src = img.getAttribute('src') || '';
    newImg.alt = img.getAttribute('alt') || 'Article image';
    mediaFig.appendChild(newImg);

    const bodyDiv = document.createElement('div');
    bodyDiv.className = 'nidpik-split-body';
    const p = document.createElement('p');
    p.textContent = 'এখানে ছবিটির পাশের মূল বর্ণনা বা হাইলাইট লিখুন...';
    bodyDiv.appendChild(p);

    if (layout === 'split-right') {
      wrapper.appendChild(bodyDiv);
      wrapper.appendChild(mediaFig);
    } else {
      wrapper.appendChild(mediaFig);
      wrapper.appendChild(bodyDiv);
    }

    const replaceTarget = existingFig || img;
    replaceTarget.replaceWith(wrapper);
    selectedImgRef.current = newImg;
    emitChangeFromDom();
  };

  const removeSelectedImage = () => {
    const img = selectedImgRef.current;
    if (!img || !editorRef.current?.contains(img)) return;
    const block = img.closest('.nidpik-split-left, .nidpik-split-right, .nidpik-inline-card, figure') || img;
    block.remove();
    selectedImgRef.current = null;
    setActiveImageSelected(false);
    emitChangeFromDom();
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
    <div className="space-y-2 w-full min-w-0 max-w-full">
      {/* GOOGLE DOCS HELPER BANNER */}
      <div className="px-3.5 py-2 bg-blue-50/80 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-blue-950">
        <span className="flex items-start sm:items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5 sm:mt-0" />
          <span className="break-words min-w-0">
            <strong>Google Docs &amp; Inline Images Ready:</strong> সরাসরি কপি-পেস্ট (<kbd className="px-1 py-0.5 bg-white border border-blue-200 rounded text-[10px] font-mono">Ctrl+V</kbd>) করলে সব ফরম্যাট থাকবে, এবং <strong>Insert Image</strong> থেকে Side-by-Side বা Mobile-Friendly ছোট ইমেজ যোগ করতে পারবেন।
          </span>
        </span>
        {processingPaste && (
          <span className="text-[11px] font-bold text-indigo-700 shrink-0 animate-pulse">
            Processing pasted content...
          </span>
        )}
      </div>

      {/* TOOLBAR */}
      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs w-full max-w-full min-w-0">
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

              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  saveSelection();
                  setShowLinkModal(false);
                  setShowImagePanel((prev) => !prev);
                }}
                className={`px-2 py-1 border rounded-md text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  showImagePanel
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white hover:bg-blue-50 hover:text-blue-600 border-slate-200 text-slate-800'
                }`}
                title="Insert compact inline or side-by-side image inside article"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{uploadingImage ? 'Uploading...' : 'Insert Image / Inline Layout'}</span>
              </button>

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

        {/* SELECTED EXISTING IMAGE QUICK CONTROLS */}
        {activeImageSelected && !sourceMode && (
          <div className="px-3 py-2 bg-amber-50/90 border-b border-amber-200 flex items-center justify-between flex-wrap gap-2 text-[11px]">
            <div className="flex items-center flex-wrap gap-1.5">
              <span className="font-bold text-amber-950 mr-1">Image Selected:</span>
              <button
                type="button"
                onClick={() => updateSelectedImageLayout('inline-card')}
                className="px-2 py-1 bg-white hover:bg-blue-50 border border-amber-200 rounded-md font-semibold text-slate-700 cursor-pointer flex items-center gap-1"
              >
                <LayoutList className="w-3 h-3 text-blue-600" />
                <span>Inline Card</span>
              </button>
              <button
                type="button"
                onClick={() => updateSelectedImageLayout('split-left')}
                className="px-2 py-1 bg-white hover:bg-blue-50 border border-amber-200 rounded-md font-semibold text-slate-700 cursor-pointer flex items-center gap-1"
              >
                <PanelLeft className="w-3 h-3 text-blue-600" />
                <span>Img Left · Text Right</span>
              </button>
              <button
                type="button"
                onClick={() => updateSelectedImageLayout('split-right')}
                className="px-2 py-1 bg-white hover:bg-blue-50 border border-amber-200 rounded-md font-semibold text-slate-700 cursor-pointer flex items-center gap-1"
              >
                <PanelRight className="w-3 h-3 text-blue-600" />
                <span>Text Left · Img Right</span>
              </button>
              <button
                type="button"
                onClick={() => updateSelectedImageLayout('compact')}
                className="px-2 py-1 bg-white hover:bg-blue-50 border border-amber-200 rounded-md font-semibold text-slate-700 cursor-pointer flex items-center gap-1"
              >
                <AlignCenter className="w-3 h-3 text-blue-600" />
                <span>Centered</span>
              </button>
              <span className="w-px h-4 bg-amber-300 mx-0.5" />
              <button
                type="button"
                onClick={() => updateSelectedImageSize('sm')}
                className="px-2 py-1 bg-white hover:bg-blue-50 border border-amber-200 rounded-md font-bold text-slate-700 cursor-pointer"
              >
                Small
              </button>
              <button
                type="button"
                onClick={() => updateSelectedImageSize('md')}
                className="px-2 py-1 bg-white hover:bg-blue-50 border border-amber-200 rounded-md font-bold text-slate-700 cursor-pointer"
              >
                Medium
              </button>
              <button
                type="button"
                onClick={() => updateSelectedImageSize('lg')}
                className="px-2 py-1 bg-white hover:bg-blue-50 border border-amber-200 rounded-md font-bold text-slate-700 cursor-pointer"
              >
                Standard
              </button>
            </div>
            <button
              type="button"
              onClick={removeSelectedImage}
              className="px-2 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-md font-bold flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Remove</span>
            </button>
          </div>
        )}

        {/* INLINE IMAGE & MOBILE-FRIENDLY LAYOUT PANEL */}
        {showImagePanel && !sourceMode && (
          <div className="p-3 sm:p-4 bg-gradient-to-br from-blue-50/80 to-slate-50 border-b border-blue-200 space-y-3 text-xs overflow-x-clip">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-blue-600" />
                <span>Insert Mobile-Friendly Body Image &amp; Layout</span>
              </span>
              <button
                type="button"
                onClick={() => setShowImagePanel(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* LAYOUT MODE PICKER */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                {
                  id: 'inline-card' as ImageLayoutMode,
                  label: 'Inline Card (Mobile + Desktop)',
                  desc: 'ছোট থাম্বনেইল + পাশের লেখা',
                  icon: <LayoutList className="w-3.5 h-3.5" />
                },
                {
                  id: 'split-left' as ImageLayoutMode,
                  label: 'Image Left · Text Right',
                  desc: 'বাঁয়ে ছবি, ডানে আর্টিকেল টেক্সট',
                  icon: <PanelLeft className="w-3.5 h-3.5" />
                },
                {
                  id: 'split-right' as ImageLayoutMode,
                  label: 'Text Left · Image Right',
                  desc: 'বাঁয়ে লেখা, ডানে ছবি',
                  icon: <PanelRight className="w-3.5 h-3.5" />
                },
                {
                  id: 'compact' as ImageLayoutMode,
                  label: 'Compact Centered',
                  desc: 'মাঝখানে ছোট বা মাঝারি ছবি',
                  icon: <AlignCenter className="w-3.5 h-3.5" />
                }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setImgLayout(opt.id)}
                  className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer space-y-0.5 ${
                    imgLayout === opt.id
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-[11px]">
                    {opt.icon}
                    <span className="truncate">{opt.label}</span>
                  </div>
                  <div
                    className={`text-[10px] ${
                      imgLayout === opt.id ? 'text-blue-100' : 'text-slate-500'
                    }`}
                  >
                    {opt.desc}
                  </div>
                </button>
              ))}
            </div>

            {/* COMPACT SIZE SELECTOR (when compact centered is active) */}
            {imgLayout === 'compact' && (
              <div className="flex items-center flex-wrap gap-2">
                <span className="text-[11px] font-bold text-slate-600">Mobile &amp; Desktop Size:</span>
                {[
                  { id: 'sm' as ImageSizeMode, label: 'Small (185px)' },
                  { id: 'md' as ImageSizeMode, label: 'Medium Compact (260px)' },
                  { id: 'lg' as ImageSizeMode, label: 'Standard (420px)' }
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setImgSize(s.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      imgSize === s.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}

            {/* OPTIONAL SIDE TEXT & CAPTION */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={imgCaption}
                onChange={(e) => setImgCaption(e.target.value)}
                placeholder="Image alt / caption (optional)"
                className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-blue-500"
              />
              {imgLayout !== 'compact' && (
                <input
                  type="text"
                  value={imgSideText}
                  onChange={(e) => setImgSideText(e.target.value)}
                  placeholder="Side text beside image (editable later too)..."
                  className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-blue-500"
                />
              )}
            </div>

            {/* UPLOAD OR URL ACTION */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <label className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadingImage ? 'Uploading...' : 'Upload Image File'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  disabled={uploadingImage}
                  onChange={handleBodyImageUploadAndInsert}
                  className="hidden"
                />
              </label>

              <span className="text-[11px] font-bold text-slate-400 text-center">OR</span>

              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                <input
                  type="text"
                  value={imgUrlInput}
                  onChange={(e) => setImgUrlInput(e.target.value)}
                  placeholder="Paste Media Library URL (https://...)"
                  className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono flex-1 min-w-0 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={handleInsertImageFromUrl}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs shrink-0 cursor-pointer"
                >
                  Insert URL
                </button>
              </div>
            </div>
          </div>
        )}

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
            onClick={handleEditorClick}
            onKeyUp={saveSelection}
            onMouseUp={saveSelection}
            onBlur={() => {
              saveSelection();
              emitChangeFromDom();
            }}
            onPaste={handlePaste}
            data-placeholder="এখানে লিখুন বা সরাসরি Google Docs থেকে পুরো আর্টিকেল কপি করে Paste (Ctrl+V) করুন..."
            className="nidpik-article-prose min-h-[360px] sm:min-h-[420px] max-h-[680px] overflow-y-auto overflow-x-auto max-w-full min-w-0 p-3.5 sm:p-6 bg-white focus:outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400 empty:before:pointer-events-none"
          />
        )}
      </div>
    </div>
  );
};
