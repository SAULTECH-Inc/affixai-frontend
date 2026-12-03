import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Bold,
  Check,
  Cloud,
  Download,
  FileDown,
  FileText,
  Heading1,
  Heading2,
  ImagePlus,
  Info,
  Italic,
  Loader2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Redo2,
  Save,
  Table2,
  Underline,
  Undo2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { PageHeader } from '@/components/layout/PageHeader';
import { Spinner } from '@/components/ui/Spinner';

interface PdfEditorSession {
  document_id: string;
  content_html: string;
  original_file_name: string;
  saved_at: string | null;
}

const MAX_FILE_BYTES = 50 * 1024 * 1024;

function errorMessage(error: any, fallback: string) {
  return error?.response?.data?.detail || error?.message || fallback;
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TESSERACT_MODULE_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.esm.min.js';

interface OcrParagraph {
  text?: string;
}

interface OcrBlock {
  paragraphs?: OcrParagraph[];
}

interface OcrWorker {
  recognize: (image: string, options?: Record<string, unknown>, output?: { blocks?: boolean }) => Promise<{
    data: { text?: string; blocks?: OcrBlock[] };
  }>;
  terminate: () => Promise<void>;
}

interface TesseractModule {
  createWorker: (
    languages: string,
    oem: number,
    options: { logger: (message: { status?: string; progress?: number }) => void },
  ) => Promise<OcrWorker>;
}

interface TesseractModuleExports {
  default?: TesseractModule;
  createWorker?: TesseractModule['createWorker'];
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] || character);
}

function ocrParagraphsToHtml(blocks: OcrBlock[] | undefined, fallbackText: string) {
  const paragraphTexts = (blocks || [])
    .flatMap((block) => block.paragraphs || [])
    .map((paragraph) => (paragraph.text || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const paragraphs = paragraphTexts.length
    ? paragraphTexts
    : fallbackText.split(/\n+/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);

  return paragraphs.map((paragraph, index) => {
    const escaped = escapeHtml(paragraph);
    const isSectionHeading = paragraph.length <= 48 && /^(profile|summary|experience|work experience|education|skills|technical skills|certifications|projects|languages|interests|references)\b/i.test(paragraph);
    const isTitle = index === 0 && paragraph.length <= 72 && paragraph.split(/\s+/).length <= 8;
    if (isTitle) return `<h1>${escaped}</h1>`;
    if (isSectionHeading) return `<h2>${escaped}</h2>`;
    return `<p>${escaped}</p>`;
  }).join('');
}

async function findScannedPageImages(html: string) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const textLength = (parsed.body.textContent || '').replace(/\s/g, '').length;
  if (textLength >= 80) return [];

  const candidates = Array.from(parsed.querySelectorAll('img[src^="data:image/"]'))
    .map((image) => image.getAttribute('src') || '')
    .filter((source) => source.length > 100_000);
  const pages: string[] = [];

  for (const source of candidates) {
    const image = new Image();
    image.src = source;
    try {
      await image.decode();
      const aspect = image.naturalHeight / Math.max(1, image.naturalWidth);
      if (image.naturalWidth >= 1400 && image.naturalHeight >= 1800 && aspect > 1.1 && aspect < 2.2) {
        pages.push(source);
      }
    } catch {
      // Ignore malformed/decorative images; the editor can still open the draft.
    }
  }

  return pages;
}

export default function PdfEditorPage() {
  const { id } = useParams<{ id: string }>();
  return id ? <PdfEditorSession key={id} id={id} /> : <PdfEditorUpload />;
}

function PdfEditorUpload() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  const createDraft = useMutation({
    mutationFn: async (selectedFile: File) => {
      const form = new FormData();
      form.append('file', selectedFile);
      const { data } = await api.post<PdfEditorSession>('/documents/pdf-editor', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return data;
    },
    onSuccess: (session) => {
      queryClient.invalidateQueries({ queryKey: ['documents'] });
      navigate(`/edit-pdf/${session.document_id}`);
    },
    onError: (error: any) => {
      toast.error(errorMessage(error, 'Could not prepare this PDF for editing.'));
    },
  });

  function acceptFile(selectedFile?: File) {
    if (!selectedFile) return;
    const isPdf = selectedFile.type === 'application/pdf' || selectedFile.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      toast.error('Choose a PDF file to edit.');
      return;
    }
    if (selectedFile.size > MAX_FILE_BYTES) {
      toast.error('PDFs must be 50 MB or smaller.');
      return;
    }
    setFile(selectedFile);
  }

  return (
    <div>
      <PageHeader
        title="Edit PDF"
        description="Open a PDF as editable document content, then save a draft or export a new PDF."
        actions={
          <Link to="/documents">
            <Button variant="outline"><ArrowLeft className="h-4 w-4" />Documents</Button>
          </Link>
        }
      />

      <div className="mx-auto max-w-4xl">
        <Card>
          <CardContent className="p-5 sm:p-8">
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              onChange={(event) => acceptFile(event.target.files?.[0])}
            />
            {!file ? (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  acceptFile(event.dataTransfer.files?.[0]);
                }}
                className={cn(
                  'w-full rounded-xl border border-dashed p-8 sm:p-14 text-center transition-colors',
                  dragging
                    ? 'border-brand-400 bg-brand-500/10'
                    : 'border-border-strong bg-bg-inset/50 hover:border-brand-400/70 hover:bg-bg-inset'
                )}
              >
                <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-border bg-bg-surface text-brand-400">
                  <Upload className="h-6 w-6" />
                </span>
                <span className="block font-display text-lg font-semibold text-fg">Choose a PDF to edit</span>
                <span className="mt-1.5 block text-sm text-fg-muted">or drop it here · PDF · up to 50 MB</span>
              </button>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-border bg-bg-inset px-4 py-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-bg-elevated text-fg-muted">
                    <FileText className="h-5 w-5" />
                  </span>
        <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-fg">{file.name}</p>
                    <p className="mt-0.5 text-xs text-fg-muted">{(file.size / (1024 * 1024)).toFixed(1)} MB · Original will be kept</p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" onClick={() => { setFile(null); if (fileRef.current) fileRef.current.value = ''; }}>Choose another</Button>
                  <Button onClick={() => createDraft.mutate(file)} loading={createDraft.isPending}>
                    {createDraft.isPending ? 'Preparing…' : 'Open editor'}
                  </Button>
                </div>
              </div>
            )}

            <div className="mt-5 flex items-start gap-3 rounded-lg border border-brand-500/20 bg-brand-500/[0.06] px-4 py-3">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" />
              <p className="text-sm leading-relaxed text-fg-muted">
                PDF text and layout are reconstructed into editable paragraphs, headings, lists, tables, and images. Page breaks or decorative styling may shift as content reflows. Your uploaded PDF stays unchanged.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function PdfEditorSession({ id }: { id: string }) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const imageSelectionRef = useRef<Range | null>(null);
  const saveQueueRef = useRef<Promise<any>>(Promise.resolve());
  const manualSaveRef = useRef(false);
  const initializedRef = useRef(false);
  const [contentHtml, setContentHtml] = useState('');
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [tableMenuOpen, setTableMenuOpen] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableColumns, setTableColumns] = useState(3);
  const [scannedPageImages, setScannedPageImages] = useState<string[]>([]);
  const [ocrProgress, setOcrProgress] = useState<{ value: number; message: string } | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const ocrAttemptedRef = useRef(false);
  const queryClient = useQueryClient();

  const session = useQuery({
    queryKey: ['pdf-editor', id],
    queryFn: async () => {
      const { data } = await api.get<PdfEditorSession>(`/documents/${id}/pdf-editor`);
      return data;
    },
  });

  useEffect(() => {
    if (!session.data || !contentRef.current) return;
    contentRef.current.innerHTML = session.data.content_html;
    setContentHtml(session.data.content_html);
    setSavedAt(session.data.saved_at);
    setDirty(false);
    initializedRef.current = true;
  }, [session.data]);

  useEffect(() => {
    if (!session.data?.content_html) return;
    let active = true;
    void findScannedPageImages(session.data.content_html).then((images) => {
      if (active) setScannedPageImages(images);
    });
    return () => { active = false; };
  }, [session.data?.content_html]);

  const saveRequest = useCallback((html: string) => {
    const request = saveQueueRef.current.catch(() => undefined).then(async () => {
      const { data } = await api.put<PdfEditorSession>(`/documents/${id}/pdf-editor`, {
        content_html: html,
      });
      return { data, html };
    });
    saveQueueRef.current = request;
    return request;
  }, [id]);

  const saveDraft = useMutation({
    mutationFn: saveRequest,
    onSuccess: ({ data, html }) => {
      setSavedAt(data.saved_at);
      if (contentRef.current?.innerHTML === html) {
        const savedHtml = data.content_html || html;
        if (savedHtml !== html && contentRef.current) {
          contentRef.current.innerHTML = savedHtml;
          setContentHtml(savedHtml);
        }
        setDirty(false);
      }
      if (manualSaveRef.current) toast.success('Draft saved. You can return to it from Documents.');
      manualSaveRef.current = false;
      queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (error: any) => {
      manualSaveRef.current = false;
      toast.error(errorMessage(error, 'Could not save this draft.'));
    },
  });

  const makeScannedTextEditable = useCallback(async () => {
    if (scannedPageImages.length === 0 || ocrProgress) return;
    if (scannedPageImages.length > 20) {
      setOcrError('This PDF has more than 20 scanned pages. Split it into smaller PDFs to make its text editable.');
      return;
    }

    let completedPages = 0;
    setOcrError(null);
    setOcrProgress({ value: 0, message: 'Loading OCR engine…' });
    let worker: OcrWorker | undefined;
    try {
      // The OCR worker and language model run in this browser tab. Only the
      // pinned OCR library/model assets are fetched; page images stay local.
      const imported = await import(/* @vite-ignore */ TESSERACT_MODULE_URL) as TesseractModuleExports;
      // The pinned CDN ESM build exposes its CommonJS bundle as `default`.
      // Normalize that shape while accepting named exports if the CDN format changes.
      const tesseract = imported.default || imported as TesseractModule;
      const createWorker = tesseract.createWorker || imported.createWorker;
      if (typeof createWorker !== 'function') {
        throw new Error('The OCR engine did not load correctly. Refresh the page and try again.');
      }
      worker = await createWorker('eng', 1, {
        logger: (message) => {
          const status = message.status || 'Preparing OCR';
          const isRecognizing = status.toLowerCase().includes('recognizing text');
          const progress = isRecognizing ? Math.round(((completedPages + (message.progress || 0)) / scannedPageImages.length) * 100) : Math.round((completedPages / scannedPageImages.length) * 100);
          const label = isRecognizing
            ? `Recognizing page ${completedPages + 1} of ${scannedPageImages.length}…`
            : status.toLowerCase().includes('language')
              ? 'Loading English language data…'
              : status.toLowerCase().includes('core')
                ? 'Loading OCR engine…'
                : 'Preparing OCR…';
          setOcrProgress({ value: Math.min(99, progress), message: label });
        },
      });

      const pageHtml: string[] = [];
      for (const image of scannedPageImages) {
        const { data } = await worker.recognize(image, {}, { blocks: true });
        const html = ocrParagraphsToHtml(data.blocks, data.text || '');
        if (html) pageHtml.push(html);
        completedPages += 1;
        setOcrProgress({
          value: Math.round((completedPages / scannedPageImages.length) * 100),
          message: `Recognized page ${completedPages} of ${scannedPageImages.length}`,
        });
      }

      if (pageHtml.length === 0) {
        throw new Error('No editable text could be recognized in these scanned pages.');
      }

      const reconstructedHtml = pageHtml.join('<hr>');
      if (contentRef.current) contentRef.current.innerHTML = reconstructedHtml;
      setContentHtml(reconstructedHtml);
      setScannedPageImages([]);
      setDirty(true);
      setOcrProgress(null);
      setOcrError(null);
      toast.success('Scanned text is editable now. Review the OCR result before exporting.');
    } catch {
      setOcrProgress(null);
      setOcrError('OCR could not start. Check your connection and retry; the original PDF and scanned pages are unchanged.');
      toast.error('OCR could not start. Check your connection and retry.');
    } finally {
      await worker?.terminate().catch(() => undefined);
    }
  }, [ocrProgress, scannedPageImages]);

  useEffect(() => {
    if (!scannedPageImages.length || ocrAttemptedRef.current) return;
    ocrAttemptedRef.current = true;
    void makeScannedTextEditable();
  }, [makeScannedTextEditable, scannedPageImages]);

  useEffect(() => {
    if (!dirty || !initializedRef.current) return;
    const timer = window.setTimeout(() => {
      saveDraft.mutate(contentRef.current?.innerHTML || contentHtml);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [contentHtml, dirty, saveDraft]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  const exportPdf = useMutation({
    mutationFn: async () => {
      const currentHtml = contentRef.current?.innerHTML || contentHtml;
      await saveDraft.mutateAsync(currentHtml);
      const { data } = await api.post<Blob>(
        `/documents/${id}/pdf-editor/export`,
        {},
        { responseType: 'blob' }
      );
      return data;
    },
    onSuccess: (blob) => {
      const base = (session.data?.original_file_name || 'document').replace(/\.pdf$/i, '');
      downloadBlob(blob, `${base}-edited.pdf`);
      toast.success('Edited PDF downloaded');
    },
    onError: async (error: any) => {
      const body = error?.response?.data;
      if (body instanceof Blob) {
        try {
          const parsed = JSON.parse(await body.text());
          toast.error(parsed?.detail || 'Could not export this PDF.');
          return;
        } catch {
          // Use the regular request message below.
        }
      }
      toast.error(errorMessage(error, 'Could not export this PDF.'));
    },
  });

  const downloadOriginal = useMutation({
    mutationFn: async () => {
      const { data } = await api.get<Blob>(`/documents/${id}/file/original`, {
        responseType: 'blob',
      });
      return data;
    },
    onSuccess: (blob) => {
      downloadBlob(blob, session.data?.original_file_name || 'original.pdf');
    },
    onError: (error: any) => {
      toast.error(errorMessage(error, 'Could not download the original PDF.'));
    },
  });

  function runCommand(command: string, value?: string) {
    if (ocrProgress) return;
    contentRef.current?.focus();
    document.execCommand(command, false, value);
    if (contentRef.current) {
      setContentHtml(contentRef.current.innerHTML);
      setDirty(true);
    }
  }

  function insertImage(file?: File) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/bmp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      toast.error('Choose a PNG, JPEG, GIF, or BMP image under 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const source = String(reader.result || '');
      if (!source.startsWith('data:image/')) return;
      const selection = window.getSelection();
      if (selection && imageSelectionRef.current) {
        selection.removeAllRanges();
        selection.addRange(imageSelectionRef.current);
      }
      contentRef.current?.focus();
      document.execCommand('insertHTML', false, `<img src="${source}" alt="Inserted image" style="max-width: 100%; height: auto;" />`);
      if (contentRef.current) {
        setContentHtml(contentRef.current.innerHTML);
        setDirty(true);
      }
    };
    reader.readAsDataURL(file);
  }

  function insertTable() {
    const rows = Math.min(10, Math.max(1, tableRows));
    const columns = Math.min(10, Math.max(1, tableColumns));
    const table = `<table><tbody>${Array.from({ length: rows }, () => `<tr>${Array.from({ length: columns }, () => '<td><p><br></p></td>').join('')}</tr>`).join('')}</tbody></table><p><br></p>`;
    runCommand('insertHTML', table);
    setTableMenuOpen(false);
  }

  function statusLabel() {
    if (saveDraft.isPending) return 'Saving draft…';
    if (dirty) return 'Unsaved changes';
    if (savedAt) return `Saved ${new Date(savedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    return 'Draft';
  }

  if (session.isLoading) {
    return <div className="grid min-h-[50vh] place-items-center"><Spinner size="lg" /></div>;
  }
  if (session.isError || !session.data) {
    return (
      <div>
        <PageHeader title="Edit PDF" description="This editable document could not be opened." />
        <Card><CardContent className="flex items-center justify-between gap-4">
          <p className="text-sm text-fg-muted">{errorMessage(session.error, 'Try opening the draft again from Documents.')}</p>
          <Link to="/documents"><Button variant="outline">Back to Documents</Button></Link>
        </CardContent></Card>
      </div>
    );
  }

  return (
    <div className="pb-8">
      <div className="mb-6 grid gap-4 sm:mb-8 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-end">
            <div className="min-w-0">
          <h1 className="break-words font-display text-xl font-bold text-fg sm:text-2xl lg:text-3xl">
            {session.data.original_file_name.replace(/\.pdf$/i, '') || 'Edit PDF'}
          </h1>
          <p className="mt-1 sm:mt-1.5 max-w-2xl text-sm text-fg-muted">
            Edit or rearrange the reconstructed content in a Word-style editor. Your original PDF stays unchanged.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:justify-end">
            <Link to="/documents"><Button variant="outline"><ArrowLeft className="h-4 w-4" />Documents</Button></Link>
            <div className="hidden items-center gap-1.5 px-2 text-xs text-fg-muted sm:flex" role="status" aria-live="polite">
              {saveDraft.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : dirty ? <Cloud className="h-3.5 w-3.5 text-amber-400" /> : <Check className="h-3.5 w-3.5 text-emerald-400" />}
              {statusLabel()}
            </div>
            <Button variant="outline" onClick={() => { manualSaveRef.current = true; saveDraft.mutate(contentRef.current?.innerHTML || contentHtml); }} loading={saveDraft.isPending} disabled={!dirty || saveDraft.isPending || !!ocrProgress}>
              <Save className="h-4 w-4" />Save draft
            </Button>
            <Button onClick={() => exportPdf.mutate()} loading={exportPdf.isPending} disabled={saveDraft.isPending || !!ocrProgress}>
              <Download className="h-4 w-4" />Save &amp; download
            </Button>
        </div>
      </div>

      {scannedPageImages.length > 0 && (
        <div className="mb-4 flex flex-col gap-4 rounded-lg border border-brand-500/25 bg-brand-500/[0.06] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" />
            <div className="min-w-0">
              <p className="font-medium text-fg" aria-live="polite">
                {ocrProgress ? 'Making scanned text editable…' : ocrError ? 'We could not make these pages editable.' : 'Scanned pages detected. Making text editable automatically…'}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-fg-muted">
                {ocrProgress
                  ? 'OCR is running in this browser. The original PDF stays unchanged.'
                  : ocrError || 'This may take a little while. Review the recognized text and formatting when it is ready.'}
              </p>
              {ocrProgress && (
                <div className="mt-3 max-w-xl" aria-label="OCR progress">
                  <div className="mb-1.5 flex items-center justify-between gap-3 text-xs text-fg-muted">
                    <span>{ocrProgress.message}</span><span className="tabular-nums">{ocrProgress.value}%</span>
                  </div>
                  <div
                    className="h-1.5 overflow-hidden rounded-full bg-bg-elevated"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={ocrProgress.value}
                  >
                    <div className="h-full rounded-full bg-brand-400 transition-[width]" style={{ width: `${ocrProgress.value}%` }} />
                  </div>
                </div>
              )}
            </div>
          </div>
          {!ocrProgress && ocrError && scannedPageImages.length <= 20 && (
            <Button className="shrink-0 self-start sm:self-center" onClick={makeScannedTextEditable} loading={saveDraft.isPending} disabled={saveDraft.isPending}>
              <FileText className="h-4 w-4" />Retry OCR
            </Button>
          )}
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3 rounded-lg border border-brand-500/20 bg-brand-500/[0.06] px-3 py-2.5 text-sm text-fg-muted sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" />
          <p>Content and formatting are reconstructed into editable text, headings, lists, tables, and images. Edit or rearrange them as needed; page breaks and decorative styling may change as text reflows.</p>
        </div>
        <Button variant="outline" size="sm" className="shrink-0 self-start sm:self-auto" onClick={() => downloadOriginal.mutate()} loading={downloadOriginal.isPending}>
          <FileDown className="h-4 w-4" />Download original
        </Button>
      </div>

      <Card className="overflow-visible">
        <div role="toolbar" aria-label="Document formatting" aria-busy={!!ocrProgress} className={cn('sticky top-0 z-20 flex flex-wrap items-center gap-1 border-b border-border bg-bg-surface/95 p-2 backdrop-blur supports-[backdrop-filter]:bg-bg-surface/85', ocrProgress && 'pointer-events-none opacity-60')}>
          <select
            aria-label="Text style"
            defaultValue=""
            onMouseDown={(event) => event.stopPropagation()}
            onChange={(event) => {
              if (event.target.value) runCommand('formatBlock', event.target.value);
              event.target.value = '';
            }}
            className="mr-1 h-9 rounded-lg border border-border bg-bg-inset px-2 text-sm text-fg"
          >
            <option value="" disabled>Paragraph style</option>
            <option value="P">Normal text</option>
            <option value="H1">Heading 1</option>
            <option value="H2">Heading 2</option>
            <option value="H3">Heading 3</option>
            <option value="BLOCKQUOTE">Quote</option>
          </select>
          <select aria-label="Font family" defaultValue="Arial" onMouseDown={(event) => event.stopPropagation()} onChange={(event) => runCommand('fontName', event.target.value)} className="h-9 max-w-32 rounded-lg border border-border bg-bg-inset px-2 text-sm text-fg">
            <option>Arial</option><option>Calibri</option><option>Georgia</option><option>Times New Roman</option><option>Verdana</option>
          </select>
          <ToolbarButton label="Bold" onClick={() => runCommand('bold')}><Bold /></ToolbarButton>
          <ToolbarButton label="Italic" onClick={() => runCommand('italic')}><Italic /></ToolbarButton>
          <ToolbarButton label="Underline" onClick={() => runCommand('underline')}><Underline /></ToolbarButton>
          <span className="mx-1 h-6 w-px bg-border" />
          <ToolbarButton label="Heading 1" onClick={() => runCommand('formatBlock', 'H1')}><Heading1 /></ToolbarButton>
          <ToolbarButton label="Heading 2" onClick={() => runCommand('formatBlock', 'H2')}><Heading2 /></ToolbarButton>
          <ToolbarButton label="Bulleted list" onClick={() => runCommand('insertUnorderedList')}><List /></ToolbarButton>
          <ToolbarButton label="Numbered list" onClick={() => runCommand('insertOrderedList')}><ListOrdered /></ToolbarButton>
          <span className="mx-1 h-6 w-px bg-border" />
          <ToolbarButton label="Align left" onClick={() => runCommand('justifyLeft')}><AlignLeft /></ToolbarButton>
          <ToolbarButton label="Align center" onClick={() => runCommand('justifyCenter')}><AlignCenter /></ToolbarButton>
          <ToolbarButton label="Align right" onClick={() => runCommand('justifyRight')}><AlignRight /></ToolbarButton>
          <span className="mx-1 h-6 w-px bg-border" />
          <div className="relative">
            <ToolbarButton label="Insert table" onClick={() => setTableMenuOpen((open) => !open)}><Table2 /></ToolbarButton>
            {tableMenuOpen && (
              <div className="absolute left-0 top-11 z-30 w-64 rounded-xl border border-border bg-bg-surface p-4 shadow-xl" role="dialog" aria-label="Insert table">
                <div className="mb-3 flex items-center justify-between"><span className="text-sm font-semibold text-fg">Insert table</span><button type="button" className="text-xs text-fg-muted hover:text-fg" onClick={() => setTableMenuOpen(false)}>Close</button></div>
                <NumberStepper label="Rows" value={tableRows} onChange={setTableRows} />
                <NumberStepper label="Columns" value={tableColumns} onChange={setTableColumns} />
                <Button size="sm" className="mt-3 w-full" onClick={insertTable}>Insert {tableRows} × {tableColumns}</Button>
              </div>
            )}
          </div>
          <ToolbarButton label="Insert image" onClick={() => {
            const selection = window.getSelection();
            imageSelectionRef.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
            imageInputRef.current?.click();
          }}><ImagePlus /></ToolbarButton>
          <input ref={imageInputRef} type="file" accept=".png,.jpg,.jpeg,.gif,.bmp" className="sr-only" onChange={(event) => { insertImage(event.target.files?.[0]); event.target.value = ''; }} />
          <span className="mx-1 h-6 w-px bg-border" />
          <ToolbarButton label="Undo" onClick={() => runCommand('undo')}><Undo2 /></ToolbarButton>
          <ToolbarButton label="Redo" onClick={() => runCommand('redo')}><Redo2 /></ToolbarButton>
          <span className="ml-auto flex items-center gap-1.5 px-2 text-xs text-fg-muted sm:hidden" role="status">
            {saveDraft.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : dirty ? <Cloud className="h-3.5 w-3.5 text-amber-400" /> : <Check className="h-3.5 w-3.5 text-emerald-400" />}
            {statusLabel()}
          </span>
        </div>
        <div className="overflow-x-auto bg-bg-inset p-3 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-[850px] border border-black/10 bg-white shadow-sm">
            <div
              ref={contentRef}
              className="pdf-editor-content min-h-[75vh] outline-none"
              contentEditable={!ocrProgress}
              suppressContentEditableWarning
              role="textbox"
              aria-label="Editable PDF content"
              aria-multiline="true"
              aria-readonly={!!ocrProgress}
              spellCheck
              onInput={(event) => {
                const next = event.currentTarget.innerHTML;
                setContentHtml(next);
                setDirty(true);
              }}
              onPaste={(event) => {
                // Keep pasted content inert and format it through the editor toolbar.
                event.preventDefault();
                const text = event.clipboardData.getData('text/plain');
                document.execCommand('insertText', false, text);
              }}
            />
          </div>
        </div>
      </Card>
      <p className="mt-3 text-center text-xs text-fg-subtle">Drafts save automatically. Use Save &amp; download to create a new reflowed PDF.</p>
    </div>
  );
}

function ToolbarButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="grid h-9 w-9 place-items-center rounded-lg text-fg-muted transition hover:bg-bg-inset hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
    >
      <span className="h-4 w-4 [&>svg]:h-4 [&>svg]:w-4">{children}</span>
    </button>
  );
}

function NumberStepper({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-sm text-fg-muted">{label}</span>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={`Decrease ${label.toLowerCase()}`} onClick={() => onChange(Math.max(1, value - 1))} className="grid h-7 w-7 place-items-center rounded-md border border-border text-fg-muted hover:bg-bg-inset"><Minus className="h-3.5 w-3.5" /></button>
        <span className="w-6 text-center text-sm tabular-nums text-fg">{value}</span>
        <button type="button" aria-label={`Increase ${label.toLowerCase()}`} onClick={() => onChange(Math.min(10, value + 1))} className="grid h-7 w-7 place-items-center rounded-md border border-border text-fg-muted hover:bg-bg-inset"><Plus className="h-3.5 w-3.5" /></button>
      </div>
    </div>
  );
}
