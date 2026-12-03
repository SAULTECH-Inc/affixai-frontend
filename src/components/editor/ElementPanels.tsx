/**
 * Authoring elements for the placement editor: image, link, rich text, table,
 * line, and shape.
 *
 * Kept out of DocumentEditPage.tsx deliberately — that file is already ~2,200
 * lines, and the per-kind property editing here is self-contained. The editor
 * imports the preview (drawn inside the overlay box) and the inspector (drawn
 * in the side panel when one of these is selected).
 */
import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Image as ImageIcon,
  Link2,
  Lock,
  Minus,
  Plus,
  Shapes,
  Table as TableIcon,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { RichTextEditor } from '@/components/ui/RichTextEditor';
import type { DocumentAsset, Placement, PlacementKind } from '@/types';

/** Kinds this module owns. */
export const AUTHORING_KINDS: PlacementKind[] = [
  'image', 'link', 'richtext', 'table', 'line', 'shape',
];

export function isAuthoringKind(kind: PlacementKind): boolean {
  return AUTHORING_KINDS.includes(kind);
}

export const AUTHORING_ICONS: Record<string, JSX.Element> = {
  image: <ImageIcon className="h-3.5 w-3.5" />,
  link: <Link2 className="h-3.5 w-3.5" />,
  richtext: <Type className="h-3.5 w-3.5" />,
  table: <TableIcon className="h-3.5 w-3.5" />,
  line: <Minus className="h-3.5 w-3.5" />,
  shape: <Shapes className="h-3.5 w-3.5" />,
};

/** Sensible starting box for each kind, in PDF points. */
export const AUTHORING_DEFAULT_SIZE: Record<string, { width: number; height: number }> = {
  image: { width: 140, height: 100 },
  link: { width: 160, height: 16 },
  richtext: { width: 320, height: 120 },
  table: { width: 380, height: 90 },
  line: { width: 220, height: 18 },
  shape: { width: 140, height: 100 },
};

/**
 * What the element looks like on the canvas.
 *
 * These are previews, not the real render — the PDF is produced server-side by
 * PyMuPDF. The aim is that position and extent are honest, so what the user
 * drags is where it lands.
 */
export function AuthoringPreview({
  placement: p,
  assetUrls,
}: {
  placement: Placement;
  assetUrls: Record<string, string>;
}) {
  if (p.kind === 'image') {
    const src = p.asset_id ? assetUrls[p.asset_id] : undefined;
    return src ? (
      <img
        src={src}
        alt=""
        draggable={false}
        className={cn(
          'w-full h-full pointer-events-none select-none',
          p.keep_proportion === false ? 'object-fill' : 'object-contain'
        )}
      />
    ) : (
      <div className="w-full h-full grid place-items-center text-[10px] text-fg-muted border border-dashed border-fg-subtle/50 rounded">
        <span className="flex items-center gap-1">
          <ImageIcon className="h-3 w-3" /> Choose an image
        </span>
      </div>
    );
  }

  if (p.kind === 'link') {
    return (
      <span
        className="underline whitespace-nowrap overflow-hidden"
        style={{ color: p.color && p.color !== '#000000' ? p.color : '#1a56db' }}
      >
        {p.value || p.url || 'Link'}
      </span>
    );
  }

  if (p.kind === 'richtext') {
    return p.html ? (
      <div
        className="w-full h-full overflow-hidden text-left [&_h1]:text-[13px] [&_h2]:text-[11px] [&_p]:m-0 [&_ul]:pl-3 [&_ul]:list-disc"
        style={{ fontSize: `${Math.max(p.fontsize ?? 10, 6)}px`, color: p.color ?? '#000' }}
        // The value is authored in this app's own rich-text editor and is
        // re-escaped server-side before rendering; showing it here is a
        // preview of the user's own content.
        dangerouslySetInnerHTML={{ __html: p.html }}
      />
    ) : (
      <div className="w-full h-full grid place-items-center text-[10px] text-fg-muted border border-dashed border-fg-subtle/50 rounded">
        <span className="flex items-center gap-1">
          <Type className="h-3 w-3" /> Write text
        </span>
      </div>
    );
  }

  if (p.kind === 'table') {
    const rows = p.rows ?? [];
    if (!rows.length) {
      return (
        <div className="w-full h-full grid place-items-center text-[10px] text-fg-muted border border-dashed border-fg-subtle/50 rounded">
          <span className="flex items-center gap-1">
            <TableIcon className="h-3 w-3" /> Add rows
          </span>
        </div>
      );
    }
    return (
      <table
        className="w-full h-full border-collapse"
        style={{ fontSize: `${Math.max((p.fontsize ?? 9) - 1, 5)}px` }}
      >
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td
                  key={c}
                  className="truncate px-0.5"
                  style={{
                    border: `1px solid ${p.border_color || '#333'}`,
                    background: p.header !== false && r === 0 ? '#eee' : undefined,
                    fontWeight: p.header !== false && r === 0 ? 700 : 400,
                    color: '#000',
                  }}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  if (p.kind === 'line') {
    const direction = p.line_direction ?? 'horizontal';
    const start = direction === 'vertical' ? [50, 0] : direction === 'diagonal' ? [0, 0] : [0, 50];
    const end = direction === 'vertical' ? [50, 100] : direction === 'diagonal' ? [100, 100] : [100, 50];
    const lineType = p.line_type ?? 'solid';
    return (
      <svg className="h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <marker id="affix-line-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse">
            <path d="M0 0L8 4L0 8Z" fill={p.color ?? '#000000'} />
          </marker>
        </defs>
        <line
          x1={start[0]}
          y1={start[1]}
          x2={end[0]}
          y2={end[1]}
          stroke={p.color ?? '#000000'}
          strokeWidth={p.stroke_width ?? 1.5}
          strokeDasharray={lineType === 'dashed' ? '7 5' : lineType === 'dotted' ? '1 5' : undefined}
          strokeLinecap={lineType === 'dotted' ? 'round' : 'butt'}
          markerEnd={['arrow', 'double_arrow'].includes(lineType) ? 'url(#affix-line-arrow)' : undefined}
          markerStart={lineType === 'double_arrow' ? 'url(#affix-line-arrow)' : undefined}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  if (p.kind === 'shape') {
    const shapeType = p.shape_type ?? 'rectangle';
    const polygonPoints: Record<string, string> = {
      triangle: '50,3 97,97 3,97',
      diamond: '50,3 97,50 50,97 3,50',
      pentagon: '50,3 97,38 79,96 21,96 3,38',
      hexagon: '25,3 75,3 97,50 75,97 25,97 3,50',
      star: '50,2 61,36 97,36 68,57 79,94 50,71 21,94 32,57 3,36 39,36',
    };
    const shapeProps = {
      fill: p.fill_color ?? 'transparent',
      stroke: p.color ?? '#000000',
      strokeWidth: p.stroke_width ?? 1.5,
      vectorEffect: 'non-scaling-stroke' as const,
    };
    return (
      <svg className="h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {shapeType === 'ellipse' ? (
          <ellipse cx="50" cy="50" rx="47" ry="47" {...shapeProps} />
        ) : shapeType !== 'rectangle' ? (
          <polygon points={polygonPoints[shapeType] ?? polygonPoints.triangle} {...shapeProps} />
        ) : (
          <rect x="3" y="3" width="94" height="94" {...shapeProps} />
        )}
      </svg>
    );
  }

  return null;
}

/** Per-kind property editing, shown in the side panel. */
export function AuthoringInspector({
  placement: p,
  documentId,
  onChange,
  onAssetUploaded,
  assetUploadPath,
}: {
  placement: Placement;
  documentId: string;
  onChange: (patch: Partial<Placement>) => void;
  onAssetUploaded: (asset: DocumentAsset, objectUrl: string) => void;
  assetUploadPath?: string;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post<DocumentAsset>(
        assetUploadPath ?? `/documents/${documentId}/assets`,
        form,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      // Preview from the local file so the canvas updates immediately, without
      // a round trip to fetch back what we just sent.
      return { asset: data, objectUrl: URL.createObjectURL(file) };
    },
    onSuccess: ({ asset, objectUrl }) => {
      onAssetUploaded(asset, objectUrl);
      onChange({ asset_id: asset.asset_id });
      // Match the box to the image's aspect ratio so it isn't distorted.
      if (asset.width && asset.height) {
        const width = p.width ?? 140;
        onChange({
          asset_id: asset.asset_id,
          height: Math.round((width * asset.height) / asset.width),
        });
      }
    },
    onError: (err: any) =>
      toast.error(err?.response?.data?.detail || 'Could not upload that image'),
  });

  if (p.kind === 'line') {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="line-type">Line style</Label>
            <select
              id="line-type"
              value={p.line_type ?? 'solid'}
              onChange={(e) => onChange({ line_type: e.target.value as Placement['line_type'] })}
              className="h-9 w-full rounded-lg border border-border bg-bg-elevated px-2 text-sm text-fg"
            >
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
              <option value="arrow">Arrow</option>
              <option value="double_arrow">Double arrow</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="line-direction">Direction</Label>
            <select
              id="line-direction"
              value={p.line_direction ?? 'horizontal'}
              onChange={(e) => {
                const direction = e.target.value as Placement['line_direction'];
                const dimensions = direction === 'vertical'
                  ? { width: 18, height: 220 }
                  : direction === 'diagonal'
                    ? { width: 220, height: 120 }
                    : { width: 220, height: 18 };
                onChange({ line_direction: direction, ...dimensions });
              }}
              className="h-9 w-full rounded-lg border border-border bg-bg-elevated px-2 text-sm text-fg"
            >
              <option value="horizontal">Horizontal</option>
              <option value="vertical">Vertical</option>
              <option value="diagonal">Diagonal</option>
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="line-color">Line color</Label>
          <div className="flex items-center gap-2">
            <input
              id="line-color"
              type="color"
              value={p.color ?? '#000000'}
              onChange={(e) => onChange({ color: e.target.value })}
              className="h-9 w-11 rounded-md border border-border bg-bg-elevated p-1"
            />
            <Input
              aria-label="Line color hex value"
              value={p.color ?? '#000000'}
              onChange={(e) => onChange({ color: e.target.value })}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="line-stroke-width">Thickness (pt)</Label>
          <Input
            id="line-stroke-width"
            type="number"
            min={0.5}
            max={20}
            step={0.5}
            value={p.stroke_width ?? 1.5}
            onChange={(e) => onChange({ stroke_width: Math.min(20, Math.max(0.5, Number(e.target.value) || 1)) })}
          />
        </div>
      </div>
    );
  }

  if (p.kind === 'shape') {
    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="shape-type">Shape</Label>
          <select
            id="shape-type"
            value={p.shape_type ?? 'rectangle'}
            onChange={(e) => onChange({ shape_type: e.target.value as Placement['shape_type'] })}
            className="w-full h-9 px-2 rounded-lg bg-bg-elevated border border-border text-sm text-fg"
          >
            <option value="rectangle">Rectangle</option>
            <option value="ellipse">Ellipse</option>
            <option value="triangle">Triangle</option>
            <option value="diamond">Diamond</option>
            <option value="pentagon">Pentagon</option>
            <option value="hexagon">Hexagon</option>
            <option value="star">Star</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="shape-stroke">Outline color</Label>
          <div className="flex items-center gap-2">
            <input
              id="shape-stroke"
              type="color"
              value={p.color ?? '#000000'}
              onChange={(e) => onChange({ color: e.target.value })}
              className="h-9 w-11 rounded-md border border-border bg-bg-elevated p-1"
            />
            <Input
              aria-label="Outline color hex value"
              value={p.color ?? '#000000'}
              onChange={(e) => onChange({ color: e.target.value })}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="shape-stroke-width">Outline thickness (pt)</Label>
          <Input
            id="shape-stroke-width"
            type="number"
            min={0.5}
            max={20}
            step={0.5}
            value={p.stroke_width ?? 1.5}
            onChange={(e) => onChange({ stroke_width: Math.min(20, Math.max(0.5, Number(e.target.value) || 1)) })}
          />
        </div>
        <label className="flex items-center gap-2 text-xs text-fg-muted">
          <input
            type="checkbox"
            checked={!!p.fill_color}
            onChange={(e) => onChange({ fill_color: e.target.checked ? '#ffffff' : null })}
          />
          Fill shape
        </label>
        {p.fill_color && (
          <div className="space-y-1.5">
            <Label htmlFor="shape-fill">Fill color</Label>
            <div className="flex items-center gap-2">
              <input
                id="shape-fill"
                type="color"
                value={p.fill_color}
                onChange={(e) => onChange({ fill_color: e.target.value })}
                className="h-9 w-11 rounded-md border border-border bg-bg-elevated p-1"
              />
              <Input
                aria-label="Fill color hex value"
                value={p.fill_color}
                onChange={(e) => onChange({ fill_color: e.target.value })}
              />
            </div>
          </div>
        )}
        <p className="text-xs text-fg-subtle">Shapes are transparent until you turn on fill.</p>
      </div>
    );
  }

  if (p.kind === 'image') {
    return (
      <div className="space-y-3">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/bmp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload.mutate(f);
            e.target.value = '';
          }}
        />
        <Button
          variant="outline"
          fullWidth
          onClick={() => fileRef.current?.click()}
          loading={upload.isPending}
        >
          {!upload.isPending && <Upload className="h-4 w-4" />}
          {p.asset_id ? 'Replace image' : 'Choose image'}
        </Button>
        <label className="flex items-center gap-2 text-xs text-fg-muted">
          <input
            type="checkbox"
            checked={p.keep_proportion !== false}
            onChange={(e) => onChange({ keep_proportion: e.target.checked })}
          />
          Keep proportions
        </label>
        <p className="text-xs text-fg-subtle">PNG, JPEG, GIF or BMP · max 10MB</p>
      </div>
    );
  }

  if (p.kind === 'link') {
    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="link-url">Link address</Label>
          <Input
            id="link-url"
            value={p.url ?? ''}
            placeholder="https://example.com"
            onChange={(e) => onChange({ url: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="link-label">Visible text</Label>
          <Input
            id="link-label"
            value={p.value ?? ''}
            placeholder="Optional"
            onChange={(e) => onChange({ value: e.target.value })}
          />
          <p className="text-xs text-fg-subtle">
            Leave empty to make an invisible clickable area — useful over an image.
          </p>
        </div>
      </div>
    );
  }

  if (p.kind === 'richtext') {
    return (
      <div className="space-y-2">
        <Label>Content</Label>
        <RichTextEditor
          value={p.html ?? ''}
          onChange={(html) => onChange({ html })}
        />
        <div className="space-y-1.5">
          <Label htmlFor="rt-align">Alignment</Label>
          <select
            id="rt-align"
            value={p.align ?? 'left'}
            onChange={(e) => onChange({ align: e.target.value as Placement['align'] })}
            className="w-full h-9 px-2 rounded-lg bg-bg-elevated border border-border text-sm text-fg"
          >
            {['left', 'center', 'right', 'justify'].map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </div>
        <p className="text-xs text-fg-subtle">
          Text reflows inside the box. If it doesn't fit, it's scaled down — drag
          the box bigger and it returns to full size.
        </p>
      </div>
    );
  }

  if (p.kind === 'table') {
    const rows = p.rows ?? [['', '']];
    const cols = Math.max(...rows.map((r) => r.length), 1);

    const setRows = (next: string[][]) => onChange({ rows: next });

    return (
      <div className="space-y-3">
        <p className="text-xs text-fg-muted">{rows.length} rows × {cols} columns</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={rows.length >= 20}
            onClick={() => setRows([...rows, Array(cols).fill('')])}
          >
            <Plus className="h-3.5 w-3.5" />
            Row
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={cols >= 12}
            onClick={() => setRows(rows.map((r) => [...r, '']))}
          >
            <Plus className="h-3.5 w-3.5" />
            Column
          </Button>
          <button
            type="button"
            aria-label="Remove last column"
            title="Remove last column"
            disabled={cols <= 1}
            onClick={() => setRows(rows.map((r) => r.slice(0, -1)))}
            className="grid h-8 w-8 place-items-center rounded-md border border-border text-fg-subtle hover:text-danger disabled:opacity-30"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
          {rows.map((row, r) => (
            <div key={r} className="flex items-center gap-1">
              {Array.from({ length: cols }).map((_, c) => (
                <input
                  key={c}
                  value={row[c] ?? ''}
                  placeholder={p.header !== false && r === 0 ? 'Heading' : 'Cell'}
                  onChange={(e) => {
                    const next = rows.map((rr) => [...rr]);
                    while (next[r].length < cols) next[r].push('');
                    next[r][c] = e.target.value;
                    setRows(next);
                  }}
                  className={cn(
                    'flex-1 min-w-0 h-8 px-2 rounded-md bg-bg-elevated border border-border text-xs text-fg',
                    p.header !== false && r === 0 && 'font-semibold'
                  )}
                />
              ))}
              <button
                onClick={() =>
                  setRows(rows.length > 1 ? rows.filter((_, i) => i !== r) : rows)
                }
                disabled={rows.length <= 1}
                title="Remove row"
                className="h-8 w-8 grid place-items-center rounded-md text-fg-subtle hover:text-danger disabled:opacity-30"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs text-fg-muted">
          <input
            type="checkbox"
            checked={p.header !== false}
            onChange={(e) => onChange({ header: e.target.checked })}
          />
          First row is a header
        </label>
      </div>
    );
  }

  return null;
}

/** Password-protected download. The password is never stored. */
export function ProtectDialog({
  documentId,
  fileName,
  open,
  onClose,
}: {
  documentId: string;
  fileName: string;
  open: boolean;
  onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [allowPrinting, setAllowPrinting] = useState(true);

  const mismatch = confirm.length > 0 && password !== confirm;
  const tooShort = password.length > 0 && password.length < 4;

  const download = useMutation({
    mutationFn: async () => {
      const resp = await api.post(
        `/documents/${documentId}/protect`,
        { password, allow_printing: allowPrinting },
        { responseType: 'blob' }
      );
      return resp.data as Blob;
    },
    onSuccess: (blob) => {
      const base = fileName.replace(/\.[^.]+$/, '') || 'document';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${base}-protected.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Protected copy downloaded');
      setPassword('');
      setConfirm('');
      onClose();
    },
    onError: async (err: any) => {
      let detail = 'Could not protect the document';
      const data = err?.response?.data;
      try {
        if (data instanceof Blob) detail = JSON.parse(await data.text())?.detail || detail;
        else if (data?.detail) detail = data.detail;
      } catch {
        /* keep the generic message */
      }
      toast.error(detail);
    },
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !download.isPending && onClose()}
    >
      <div
        className="bg-bg-elevated border border-border rounded-2xl shadow-card max-w-md w-full p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Password protect"
      >
        <div className="flex items-start gap-3 mb-5">
          <div className="h-10 w-10 rounded-xl bg-gradient-brand grid place-items-center text-white shrink-0">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-display text-lg font-semibold text-fg">
              Password protect
            </h3>
            <p className="text-xs text-fg-muted">
              Encrypts the PDF with AES-256 as it downloads.
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="pw">Password</Label>
            <Input
              id="pw"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
            {tooShort && (
              <p className="text-xs text-danger">At least 4 characters.</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw2">Confirm password</Label>
            <Input
              id="pw2"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            {mismatch && (
              <p className="text-xs text-danger">Passwords don't match.</p>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            <input
              type="checkbox"
              checked={allowPrinting}
              onChange={(e) => setAllowPrinting(e.target.checked)}
            />
            Allow printing
          </label>

          <div className="rounded-xl border border-border bg-bg-inset p-3 text-xs text-fg-muted">
            We never store this password. If it's lost, the file can't be
            recovered — keep your unprotected copy.
          </div>

          <div className="flex gap-2">
            <Button variant="outline" fullWidth onClick={onClose}>
              Cancel
            </Button>
            <Button
              fullWidth
              disabled={
                password.length < 4 || password !== confirm || download.isPending
              }
              loading={download.isPending}
              onClick={() => download.mutate()}
            >
              {!download.isPending && <Lock className="h-4 w-4" />}
              Download
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
