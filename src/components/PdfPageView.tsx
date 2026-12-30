import React, { useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy } from 'pdfjs-dist';
import { StickyNote, X } from 'lucide-react';
import type {
  AnnotationTool,
  PageFilterMode,
  PdfAnnotation,
  PdfFormField,
  PdfPageLink,
  PdfPoint,
  PdfRect,
} from '../types/pdf';
import { clampNormCoord, computeBoundingRect, mergeLineRects } from '../engine/pdfUtils';
import { resizeAnnotation, translateAnnotation } from '../engine/annotationHistory';
import { extractPageLinks } from '../engine/pdfDocumentService';
import { computeSnapshotPixelRect } from '../engine/pdfUtils';

interface PdfPageViewProps {
  proxy: PDFDocumentProxy;
  pageNumber: number;
  baseWidth: number;
  baseHeight: number;
  zoom: number;
  rotation: number;
  pageFilter: PageFilterMode;
  isWithinWindow: boolean;
  activeTool: AnnotationTool;
  annotationColor: string;
  annotationOpacity: number;
  annotationStroke: number;
  annotationFontFamily?: string;
  annotationFontSize?: number;
  annotationFontBold?: boolean;
  annotationFontItalic?: boolean;
  annotationTextAlign?: 'left' | 'center' | 'right';
  annotationBgColor?: string;
  annotations: PdfAnnotation[];
  formFields: PdfFormField[];
  formValues: Record<string, string | boolean>;
  selectedAnnotationId: string | null;
  searchQuery: string;
  searchCaseSensitive: boolean;
  isSearchFocusPage: boolean;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>, recordHistory?: boolean) => void;
  onDeleteAnnotation: (id: string) => void;
  onChangeFormValue: (fieldName: string, value: string | boolean) => void;
  onNavigatePage?: (pageNumber: number) => void;
  defaultAuthorName?: string;
  showPageShadows?: boolean;
  showPageGrid?: boolean;
  warnExternalLinks?: boolean;
  onRequestExternalLink?: (url: string) => void;
  onSnapshotCaptured?: (pageNumber: number, blob: Blob, widthPx: number, heightPx: number) => void;
}

export const PdfPageView: React.FC<PdfPageViewProps> = ({
  proxy,
  pageNumber,
  baseWidth,
  baseHeight,
  zoom,
  rotation,
  pageFilter,
  isWithinWindow,
  activeTool,
  annotationColor,
  annotationOpacity,
  annotationStroke,
  annotationFontFamily = 'Helvetica',
  annotationFontSize = 12,
  annotationFontBold = false,
  annotationFontItalic = false,
  annotationTextAlign = 'left',
  annotationBgColor = '',
  annotations,
  formFields,
  formValues,
  selectedAnnotationId,
  searchQuery,
  searchCaseSensitive,
  isSearchFocusPage,
  onSelectAnnotation,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onChangeFormValue,
  onNavigatePage,
  defaultAuthorName = 'RJSP User',
  showPageShadows = true,
  showPageGrid = false,
  warnExternalLinks = false,
  onRequestExternalLink,
  onSnapshotCaptured,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [renderedKey, setRenderedKey] = useState<string>('');
  const [pageLinks, setPageLinks] = useState<PdfPageLink[]>([]);
  const [draftAnn, setDraftAnn] = useState<PdfAnnotation | null>(null);
  const [snapshotRect, setSnapshotRect] = useState<PdfRect | null>(null);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [previewAnn, setPreviewAnn] = useState<PdfAnnotation | null>(null);
  const dragOriginRef = useRef<PdfPoint | null>(null);
  const snappingTextRef = useRef<boolean>(false);
  const transformRef = useRef<{
    mode: 'move' | 'resize';
    origAnn: PdfAnnotation;
    startPt: PdfPoint;
  } | null>(null);

  const isRotatedOdd = rotation % 180 !== 0;
  const displayWidth = Math.max(120, Math.round((isRotatedOdd ? baseHeight : baseWidth) * zoom));
  const displayHeight = Math.max(160, Math.round((isRotatedOdd ? baseWidth : baseHeight) * zoom));

  useEffect(() => {
    if (!isWithinWindow) {
      // Release bitmap & DOM text nodes when page moves outside active virtualized window
      if (canvasRef.current) {
        canvasRef.current.width = 1;
        canvasRef.current.height = 1;
      }
      if (textLayerRef.current) {
        textLayerRef.current.innerHTML = '';
      }
      setPageLinks([]);
      setRenderedKey('');
      return;
    }

    let cancelled = false;
    let renderTask: any = null;
    let textLayerTask: TextLayer | null = null;

    (async () => {
      try {
        const page = await proxy.getPage(pageNumber);
        if (cancelled) return;

        const effectiveRotation = (page.rotate + rotation) % 360;
        const viewport = page.getViewport({ scale: zoom, rotation: effectiveRotation });
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        });
        await renderTask.promise;
        if (cancelled) return;

        // Render interactive TextLayer for selection & search highlights
        const textContainer = textLayerRef.current;
        if (textContainer) {
          textContainer.innerHTML = '';
          textContainer.style.setProperty('--scale-factor', String(viewport.scale));
          const textContent = await page.getTextContent();
          if (cancelled) return;
          textLayerTask = new TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport,
          });
          await textLayerTask.render();

          // Highlight matching search spans cleanly in the text layer
          const cleanQuery = searchQuery.trim();
          if (cleanQuery) {
            const needle = searchCaseSensitive ? cleanQuery : cleanQuery.toLowerCase();
            for (const span of textLayerTask.textDivs) {
              const rawText = span.textContent || '';
              const hay = searchCaseSensitive ? rawText : rawText.toLowerCase();
              if (hay.includes(needle)) {
                span.style.backgroundColor = isSearchFocusPage
                  ? 'rgba(225, 77, 59, 0.42)'
                  : 'rgba(250, 204, 21, 0.38)';
                span.style.borderRadius = '2px';
              }
            }
          }
        }

        const extractedLinks = await extractPageLinks(proxy, pageNumber, rotation);
        if (!cancelled) {
          setPageLinks(extractedLinks);
          setRenderedKey(`${pageNumber}-${zoom.toFixed(3)}-${rotation}`);
        }
      } catch {
        // Cancellation or transient page abort handled safely
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore
      }
      try {
        textLayerTask?.cancel();
      } catch {
        // Ignore
      }
    };
  }, [proxy, pageNumber, zoom, rotation, isWithinWindow, searchQuery, searchCaseSensitive, isSearchFocusPage]);

  const toNormPoint = (e: React.PointerEvent<HTMLDivElement>): PdfPoint => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: clampNormCoord((e.clientX - rect.left) / rect.width),
      y: clampNormCoord((e.clientY - rect.top) / rect.height),
    };
  };

  const isTextMarkupTool =
    activeTool === 'highlight' || activeTool === 'underline' || activeTool === 'strikethrough';
  const isDrawingTool =
    activeTool !== 'select' &&
    activeTool !== 'hand' &&
    activeTool !== 'signature' &&
    activeTool !== 'stamp' &&
    activeTool !== 'image';

  const commitSnappedTextSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !overlayRef.current || !textLayerRef.current) return false;
    const selectedText = sel.toString().trim();
    if (!selectedText) return false;

    const overlayRect = overlayRef.current.getBoundingClientRect();
    if (overlayRect.width <= 0 || overlayRect.height <= 0) return false;

    const rawRects: PdfRect[] = [];
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      if (
        !textLayerRef.current.contains(range.commonAncestorContainer) &&
        !range.intersectsNode(textLayerRef.current)
      ) {
        continue;
      }
      const clientRects = Array.from(range.getClientRects());
      for (const cr of clientRects) {
        // Intersect with this page's overlay bounds
        const left = Math.max(cr.left, overlayRect.left);
        const right = Math.min(cr.right, overlayRect.right);
        const top = Math.max(cr.top, overlayRect.top);
        const bottom = Math.min(cr.bottom, overlayRect.bottom);
        if (right - left < 2 || bottom - top < 2) continue;

        rawRects.push({
          x: (left - overlayRect.left) / overlayRect.width,
          y: (top - overlayRect.top) / overlayRect.height,
          width: (right - left) / overlayRect.width,
          height: (bottom - top) / overlayRect.height,
        });
      }
    }

    const lineRects = mergeLineRects(rawRects);
    if (lineRects.length === 0) return false;

    const bounds = computeBoundingRect(lineRects);
    const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const created: PdfAnnotation = {
      id,
      pageNumber,
      type: activeTool as 'highlight' | 'underline' | 'strikethrough',
      color: annotationColor,
      opacity: annotationOpacity,
      strokeWidth: annotationStroke,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      rects: lineRects,
      text: selectedText.slice(0, 140),
      author: defaultAuthorName,
      createdAt: new Date().toISOString(),
    };
    sel.removeAllRanges();
    onAddAnnotation(created);
    onSelectAnnotation(id);
    return true;
  };

  useEffect(() => {
    const onWindowPointerUp = () => {
      if (!snappingTextRef.current) return;
      snappingTextRef.current = false;
      if (isTextMarkupTool) {
        commitSnappedTextSelection();
      }
    };
    window.addEventListener('pointerup', onWindowPointerUp);
    return () => window.removeEventListener('pointerup', onWindowPointerUp);
  });

  const startTransform = (
    e: React.PointerEvent,
    ann: PdfAnnotation,
    mode: 'move' | 'resize'
  ) => {
    if (e.button !== 0 || isDrawingTool) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectAnnotation(ann.id);
    const pt = toNormPoint(e as React.PointerEvent<HTMLDivElement>);
    transformRef.current = {
      mode,
      origAnn: ann,
      startPt: pt,
    };
    setPreviewAnn(ann);
    overlayRef.current?.setPointerCapture?.(e.pointerId);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawingTool || e.button !== 0) return;

    // For highlight/underline/strikethrough over selectable text spans, let native text selection run and snap on pointerup
    if (isTextMarkupTool) {
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest?.('.pdf-text-layer span')) {
        snappingTextRef.current = true;
        return;
      }
    }

    e.preventDefault();
    const pt = toNormPoint(e);

    if (activeTool === 'snapshot') {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragOriginRef.current = pt;
      setSnapshotRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
      return;
    }

    if (activeTool === 'note' || activeTool === 'text') {
      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const created: PdfAnnotation = {
        id,
        pageNumber,
        type: activeTool,
        color: annotationColor,
        opacity: annotationOpacity,
        strokeWidth: annotationStroke,
        fontFamily: annotationFontFamily,
        fontSize: activeTool === 'text' ? annotationFontSize : undefined,
        fontBold: activeTool === 'text' ? annotationFontBold : undefined,
        fontItalic: activeTool === 'text' ? annotationFontItalic : undefined,
        textAlign: activeTool === 'text' ? annotationTextAlign : undefined,
        backgroundColor: activeTool === 'text' && annotationBgColor ? annotationBgColor : undefined,
        x: pt.x,
        y: pt.y,
        width: activeTool === 'text' ? 0.28 : 0.035,
        height: activeTool === 'text' ? 0.09 : 0.035,
        text: activeTool === 'note' ? 'Review comment' : 'Double-click or type multi-line note...',
        author: defaultAuthorName,
        createdAt: new Date().toISOString(),
      };
      onAddAnnotation(created);
      onSelectAnnotation(id);
      if (activeTool === 'note') setOpenNoteId(id);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = pt;
    const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setDraftAnn({
      id,
      pageNumber,
      type: activeTool,
      color: annotationColor,
      opacity: annotationOpacity,
      strokeWidth: annotationStroke,
      x: pt.x,
      y: pt.y,
      width: 0.005,
      height: 0.005,
      points: activeTool === 'freehand' || activeTool === 'line' || activeTool === 'arrow' ? [pt, pt] : undefined,
      author: defaultAuthorName,
      createdAt: new Date().toISOString(),
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (transformRef.current) {
      const pt = toNormPoint(e);
      const { mode, origAnn, startPt } = transformRef.current;
      if (mode === 'move') {
        setPreviewAnn(translateAnnotation(origAnn, pt.x - startPt.x, pt.y - startPt.y));
      } else {
        setPreviewAnn(
          resizeAnnotation(
            origAnn,
            origAnn.width + (pt.x - startPt.x),
            origAnn.height + (pt.y - startPt.y)
          )
        );
      }
      return;
    }

    if (activeTool === 'snapshot' && dragOriginRef.current) {
      const pt = toNormPoint(e);
      const orig = dragOriginRef.current;
      setSnapshotRect({
        x: Math.min(orig.x, pt.x),
        y: Math.min(orig.y, pt.y),
        width: Math.abs(pt.x - orig.x),
        height: Math.abs(pt.y - orig.y),
      });
      return;
    }

    if (!draftAnn || !dragOriginRef.current) return;
    const pt = toNormPoint(e);
    const orig = dragOriginRef.current;

    if (draftAnn.type === 'freehand') {
      setDraftAnn((prev) => {
        if (!prev) return null;
        const pts = [...(prev.points || []), pt];
        let minX = pts[0].x;
        let maxX = pts[0].x;
        let minY = pts[0].y;
        let maxY = pts[0].y;
        for (const p of pts) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        return {
          ...prev,
          x: minX,
          y: minY,
          width: Math.max(0.015, maxX - minX),
          height: Math.max(0.015, maxY - minY),
          points: pts,
        };
      });
      return;
    }

    if (draftAnn.type === 'line' || draftAnn.type === 'arrow') {
      setDraftAnn((prev) =>
        prev
          ? {
              ...prev,
              x: Math.min(orig.x, pt.x),
              y: Math.min(orig.y, pt.y),
              width: Math.abs(pt.x - orig.x),
              height: Math.abs(pt.y - orig.y),
              points: [orig, pt],
            }
          : null
      );
      return;
    }

    setDraftAnn((prev) =>
      prev
        ? {
            ...prev,
            x: Math.min(orig.x, pt.x),
            y: Math.min(orig.y, pt.y),
            width: Math.max(0.01, Math.abs(pt.x - orig.x)),
            height: Math.max(0.01, Math.abs(pt.y - orig.y)),
          }
        : null
    );
  };

  const handlePointerUp = () => {
    if (transformRef.current && previewAnn) {
      const orig = transformRef.current.origAnn;
      const changed =
        Math.abs(previewAnn.x - orig.x) > 0.001 ||
        Math.abs(previewAnn.y - orig.y) > 0.001 ||
        Math.abs(previewAnn.width - orig.width) > 0.001 ||
        Math.abs(previewAnn.height - orig.height) > 0.001;
      if (changed) {
        onUpdateAnnotation(
          orig.id,
          {
            x: previewAnn.x,
            y: previewAnn.y,
            width: previewAnn.width,
            height: previewAnn.height,
            points: previewAnn.points,
          },
          true
        );
      }
      transformRef.current = null;
      setPreviewAnn(null);
      return;
    }

    if (activeTool === 'snapshot' && snapshotRect) {
      const captured = snapshotRect;
      dragOriginRef.current = null;
      setSnapshotRect(null);
      const srcCanvas = canvasRef.current;
      if (srcCanvas && captured.width >= 0.02 && captured.height >= 0.02) {
        const { sx, sy, sw, sh } = computeSnapshotPixelRect(
          captured,
          srcCanvas.width,
          srcCanvas.height
        );
        const outCanvas = document.createElement('canvas');
        outCanvas.width = sw;
        outCanvas.height = sh;
        const outCtx = outCanvas.getContext('2d');
        if (outCtx) {
          outCtx.fillStyle = '#ffffff';
          outCtx.fillRect(0, 0, sw, sh);
          outCtx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
          outCanvas.toBlob((blob) => {
            if (blob && onSnapshotCaptured) {
              onSnapshotCaptured(pageNumber, blob, sw, sh);
            }
          }, 'image/png');
        }
      }
      return;
    }

    if (!draftAnn) return;
    dragOriginRef.current = null;
    const hasSize =
      draftAnn.type === 'freehand'
        ? (draftAnn.points?.length ?? 0) >= 2
        : draftAnn.width >= 0.008 || draftAnn.height >= 0.008;

    if (hasSize) {
      onAddAnnotation(draftAnn);
      onSelectAnnotation(draftAnn.id);
    }
    setDraftAnn(null);
  };

  const baseAnnotations = previewAnn
    ? annotations.map((a) => (a.id === previewAnn.id ? previewAnn : a))
    : annotations;
  const allAnnotations = draftAnn ? [...baseAnnotations, draftAnn] : baseAnnotations;

  const renderSvgAnnotation = (ann: PdfAnnotation) => {
    const isSelected = ann.id === selectedAnnotationId;
    const strokeW = (ann.strokeWidth / 612) * 100;
    const xPct = ann.x * 100;
    const yPct = ann.y * 100;
    const wPct = ann.width * 100;
    const hPct = ann.height * 100;

    const markupRects =
      ann.rects && ann.rects.length > 0
        ? ann.rects
        : [{ x: ann.x, y: ann.y, width: ann.width, height: ann.height }];

    switch (ann.type) {
      case 'highlight':
        return (
          <g
            key={ann.id}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          >
            {markupRects.map((r, rIdx) => (
              <rect
                key={`${ann.id}-r${rIdx}`}
                x={`${r.x * 100}%`}
                y={`${r.y * 100}%`}
                width={`${r.width * 100}%`}
                height={`${r.height * 100}%`}
                rx="0.25%"
                fill={ann.color}
                fillOpacity={Math.min(0.42, ann.opacity)}
                stroke={isSelected ? '#ffffff' : 'none'}
                strokeWidth={isSelected ? 0.35 : 0}
              />
            ))}
          </g>
        );
      case 'underline':
        return (
          <g
            key={ann.id}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          >
            {markupRects.map((r, rIdx) => (
              <line
                key={`${ann.id}-r${rIdx}`}
                x1={`${r.x * 100}%`}
                y1={`${(r.y + r.height) * 100}%`}
                x2={`${(r.x + r.width) * 100}%`}
                y2={`${(r.y + r.height) * 100}%`}
                stroke={ann.color}
                strokeOpacity={ann.opacity}
                strokeWidth={Math.max(0.35, strokeW)}
              />
            ))}
          </g>
        );
      case 'strikethrough':
        return (
          <g
            key={ann.id}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          >
            {markupRects.map((r, rIdx) => (
              <line
                key={`${ann.id}-r${rIdx}`}
                x1={`${r.x * 100}%`}
                y1={`${(r.y + r.height / 2) * 100}%`}
                x2={`${(r.x + r.width) * 100}%`}
                y2={`${(r.y + r.height / 2) * 100}%`}
                stroke={ann.color}
                strokeOpacity={ann.opacity}
                strokeWidth={Math.max(0.35, strokeW)}
              />
            ))}
          </g>
        );
      case 'rectangle':
        return (
          <rect
            key={ann.id}
            x={`${xPct}%`}
            y={`${yPct}%`}
            width={`${wPct}%`}
            height={`${hPct}%`}
            fill="transparent"
            stroke={ann.color}
            strokeOpacity={ann.opacity}
            strokeWidth={Math.max(0.35, strokeW)}
            strokeDasharray={isSelected ? '1.2 0.8' : undefined}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          />
        );
      case 'circle':
        return (
          <ellipse
            key={ann.id}
            cx={`${xPct + wPct / 2}%`}
            cy={`${yPct + hPct / 2}%`}
            rx={`${wPct / 2}%`}
            ry={`${hPct / 2}%`}
            fill="transparent"
            stroke={ann.color}
            strokeOpacity={ann.opacity}
            strokeWidth={Math.max(0.35, strokeW)}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          />
        );
      case 'line':
      case 'arrow': {
        const pts = ann.points;
        if (!pts || pts.length < 2) return null;
        const p0 = pts[0];
        const p1 = pts[pts.length - 1];
        const markerId = `arrow-${ann.id}`;
        return (
          <g
            key={ann.id}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          >
            {ann.type === 'arrow' && (
              <defs>
                <marker
                  id={markerId}
                  markerWidth="6"
                  markerHeight="6"
                  refX="5"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0,0 L6,3 L0,6 Z" fill={ann.color} fillOpacity={ann.opacity} />
                </marker>
              </defs>
            )}
            <line
              x1={`${p0.x * 100}%`}
              y1={`${p0.y * 100}%`}
              x2={`${p1.x * 100}%`}
              y2={`${p1.y * 100}%`}
              stroke={ann.color}
              strokeOpacity={ann.opacity}
              strokeWidth={Math.max(0.35, strokeW)}
              markerEnd={ann.type === 'arrow' ? `url(#${markerId})` : undefined}
            />
          </g>
        );
      }
      case 'freehand': {
        if (!ann.points || ann.points.length < 2) return null;
        const d = ann.points
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.x * 100).toFixed(2)} ${(p.y * 100).toFixed(2)}`)
          .join(' ');
        return (
          <path
            key={ann.id}
            d={d}
            fill="none"
            stroke={ann.color}
            strokeOpacity={ann.opacity}
            strokeWidth={Math.max(0.35, strokeW)}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          />
        );
      }
      case 'redact':
        return (
          <g
            key={ann.id}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          >
            {markupRects.map((r, rIdx) => (
              <rect
                key={`${ann.id}-r${rIdx}`}
                x={`${r.x * 100}%`}
                y={`${r.y * 100}%`}
                width={`${r.width * 100}%`}
                height={`${r.height * 100}%`}
                fill="#090b0f"
                fillOpacity={Math.max(0.82, ann.opacity)}
                stroke={isSelected ? '#ffffff' : '#ef4444'}
                strokeWidth={isSelected ? 0.45 : 0.3}
                strokeDasharray="1.2 0.7"
              />
            ))}
          </g>
        );
      default:
        return null;
    }
  };

  return (
    <div
      id={`pdf-page-${pageNumber}`}
      data-page-number={pageNumber}
      style={{ width: displayWidth, height: displayHeight }}
      className={`relative shrink-0 overflow-hidden rounded-[3px] bg-white transition-shadow duration-150 ${
        isSearchFocusPage
          ? showPageShadows
            ? 'ring-2 ring-[var(--accent-color)] shadow-[0_14px_38px_rgba(0,0,0,0.48)]'
            : 'ring-2 ring-[var(--accent-color)]'
          : showPageShadows
          ? 'shadow-[0_10px_30px_rgba(0,0,0,0.38)]'
          : 'ring-1 ring-black/15 dark:ring-white/15'
      }`}
    >
      {/* PDF.js Canvas Layer (page filter applies here only) */}
      <canvas
        ref={canvasRef}
        data-testid={`pdf-page-canvas-${pageNumber}`}
        className={`block h-full w-full transition-[filter] duration-200 ${
          pageFilter === 'invert'
            ? 'pdf-filter-invert'
            : pageFilter === 'sepia'
            ? 'pdf-filter-sepia'
            : ''
        }`}
      />

      {showPageGrid && (
        <div
          aria-hidden="true"
          data-testid={`pdf-page-grid-${pageNumber}`}
          className="pdf-page-grid-overlay no-print pointer-events-none absolute inset-0 z-[3]"
        />
      )}

      {!renderedKey && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white text-xs font-mono-tabular text-slate-400">
          {isWithinWindow ? `Rendering page ${pageNumber}...` : `Page ${pageNumber}`}
        </div>
      )}

      {/* Selectable Text Layer */}
      <div
        ref={textLayerRef}
        onPointerDown={isTextMarkupTool ? handlePointerDown : undefined}
        onPointerMove={isTextMarkupTool ? handlePointerMove : undefined}
        onPointerUp={isTextMarkupTool ? handlePointerUp : undefined}
        className={`pdf-text-layer ${
          activeTool === 'select' || isTextMarkupTool
            ? 'pointer-events-auto'
            : 'pointer-events-none'
        } ${isTextMarkupTool ? 'cursor-text' : ''}`}
      />

      {/* Interactive SVG & Note Annotation Layer */}
      <div
        ref={overlayRef}
        onPointerDown={!isTextMarkupTool ? handlePointerDown : undefined}
        onPointerMove={!isTextMarkupTool ? handlePointerMove : undefined}
        onPointerUp={!isTextMarkupTool ? handlePointerUp : undefined}
        className={`absolute inset-0 z-10 ${
          isDrawingTool && !isTextMarkupTool
            ? 'cursor-crosshair pointer-events-auto'
            : activeTool === 'hand'
            ? 'cursor-grab pointer-events-none'
            : 'pointer-events-none'
        }`}
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
        >
          {allAnnotations.map(renderSvgAnnotation)}
        </svg>

        {snapshotRect && snapshotRect.width > 0.005 && snapshotRect.height > 0.005 && (
          <div
            data-testid="snapshot-marquee"
            style={{
              left: `${snapshotRect.x * 100}%`,
              top: `${snapshotRect.y * 100}%`,
              width: `${snapshotRect.width * 100}%`,
              height: `${snapshotRect.height * 100}%`,
            }}
            className="pointer-events-none absolute z-30 border-2 border-dashed border-sky-500 bg-sky-500/15 shadow-[0_0_0_9999px_rgba(0,0,0,0.22)]"
          >
            <span className="absolute -top-5 left-0 rounded bg-sky-600 px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium whitespace-nowrap text-white">
              {Math.round(snapshotRect.width * displayWidth)} × {Math.round(snapshotRect.height * displayHeight)} px
            </span>
          </div>
        )}

        {/* Interactive Bounding Box + Drag/Resize Handle for Selected Annotation */}
        {allAnnotations
          .filter((a) => a.id === selectedAnnotationId && a.type !== 'note')
          .map((ann) => (
            <div
              key={`sel-${ann.id}`}
              style={{
                left: `${ann.x * 100}%`,
                top: `${ann.y * 100}%`,
                width: `${Math.max(2, ann.width * 100)}%`,
                height: `${Math.max(2, ann.height * 100)}%`,
              }}
              onPointerDown={(e) => startTransform(e, ann, 'move')}
              onClick={(e) => e.stopPropagation()}
              data-testid={`annotation-selection-${ann.id}`}
              className="pointer-events-auto absolute z-20 cursor-move rounded-[2px] border border-dashed border-[var(--accent-color)] bg-[var(--accent-color)]/5"
            >
              <button
                type="button"
                aria-label="Resize annotation"
                onPointerDown={(e) => startTransform(e, ann, 'resize')}
                className="absolute -right-1.5 -bottom-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-white bg-[var(--accent-color)] shadow"
              />
            </div>
          ))}

        {/* Clickable PDF Hyperlinks Layer */}
        {pageLinks.length > 0 && activeTool === 'select' && (
          <div className="pointer-events-none absolute inset-0 z-11" data-testid="pdf-links-layer">
            {pageLinks.map((lnk) => {
              const linkStyle: React.CSSProperties = {
                left: `${lnk.rect.x * 100}%`,
                top: `${lnk.rect.y * 100}%`,
                width: `${lnk.rect.width * 100}%`,
                height: `${lnk.rect.height * 100}%`,
              };
              if (lnk.url) {
                return (
                  <a
                    key={lnk.id}
                    href={lnk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open external link: ${lnk.url}`}
                    aria-label={`External link: ${lnk.url}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (warnExternalLinks && lnk.url && onRequestExternalLink) {
                        e.preventDefault();
                        onRequestExternalLink(lnk.url);
                      }
                    }}
                    style={linkStyle}
                    className="pointer-events-auto absolute rounded-[2px] border-b border-sky-500/40 transition-colors hover:bg-sky-500/15 hover:ring-1 hover:ring-sky-500/50"
                  />
                );
              }
              if (lnk.destPage) {
                return (
                  <button
                    key={lnk.id}
                    type="button"
                    title={`Jump to Page ${lnk.destPage}`}
                    aria-label={`Jump to Page ${lnk.destPage}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onNavigatePage?.(lnk.destPage!);
                    }}
                    style={linkStyle}
                    className="pointer-events-auto absolute rounded-[2px] border-b border-[var(--accent-color)]/45 transition-colors hover:bg-[var(--accent-color)]/15 hover:ring-1 hover:ring-[var(--accent-color)]/50 cursor-pointer"
                  />
                );
              }
              return null;
            })}
          </div>
        )}

        {/* Interactive AcroForm Fields Layer */}
        {formFields.length > 0 && !isDrawingTool && activeTool !== 'hand' && (
          <div className="pointer-events-none absolute inset-0 z-12" data-testid="pdf-form-layer">
            {formFields.map((ff) => {
              const curVal =
                ff.fieldName in formValues ? formValues[ff.fieldName] : ff.value;
              const style: React.CSSProperties = {
                left: `${ff.rect.x * 100}%`,
                top: `${ff.rect.y * 100}%`,
                width: `${ff.rect.width * 100}%`,
                height: `${ff.rect.height * 100}%`,
              };

              if (ff.fieldType === 'checkbox') {
                return (
                  <label
                    key={ff.id}
                    style={style}
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto absolute flex items-center justify-center rounded-[2px] bg-sky-500/12 ring-1 ring-sky-500/35 hover:bg-sky-500/20 cursor-pointer"
                    title={ff.fieldName}
                  >
                    <input
                      type="checkbox"
                      disabled={ff.readOnly}
                      checked={Boolean(curVal)}
                      onChange={(e) => onChangeFormValue(ff.fieldName, e.target.checked)}
                      aria-label={ff.fieldName}
                      className="h-3.5 w-3.5 accent-[var(--accent-color)] cursor-pointer"
                    />
                  </label>
                );
              }

              if (ff.fieldType === 'radio') {
                const exportVal = ff.exportValue || 'On';
                return (
                  <label
                    key={ff.id}
                    style={style}
                    onClick={(e) => e.stopPropagation()}
                    className="pointer-events-auto absolute flex items-center justify-center rounded-full bg-sky-500/12 ring-1 ring-sky-500/35 hover:bg-sky-500/20 cursor-pointer"
                    title={`${ff.fieldName}: ${exportVal}`}
                  >
                    <input
                      type="radio"
                      name={`acro-${ff.fieldName}`}
                      disabled={ff.readOnly}
                      checked={String(curVal) === exportVal}
                      onChange={() => onChangeFormValue(ff.fieldName, exportVal)}
                      aria-label={`${ff.fieldName} ${exportVal}`}
                      className="h-3.5 w-3.5 accent-[var(--accent-color)] cursor-pointer"
                    />
                  </label>
                );
              }

              if (ff.fieldType === 'select') {
                return (
                  <select
                    key={ff.id}
                    style={style}
                    disabled={ff.readOnly}
                    value={String(curVal ?? '')}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onChangeFormValue(ff.fieldName, e.target.value)}
                    aria-label={ff.fieldName}
                    className="pointer-events-auto absolute rounded-[2px] border border-sky-500/45 bg-sky-50/90 px-1 text-[11px] text-slate-900 focus:border-[var(--accent-color)] focus:bg-white focus:outline-none"
                  >
                    {(ff.options || []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                );
              }

              return ff.multiline ? (
                <textarea
                  key={ff.id}
                  style={style}
                  disabled={ff.readOnly}
                  value={String(curVal ?? '')}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onChangeFormValue(ff.fieldName, e.target.value)}
                  aria-label={ff.fieldName}
                  title={ff.fieldName}
                  className="pointer-events-auto absolute resize-none rounded-[2px] border border-sky-500/40 bg-sky-50/85 px-1.5 py-0.5 text-[11px] leading-tight text-slate-900 focus:border-[var(--accent-color)] focus:bg-white focus:outline-none"
                />
              ) : (
                <input
                  key={ff.id}
                  type="text"
                  style={style}
                  disabled={ff.readOnly}
                  value={String(curVal ?? '')}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onChangeFormValue(ff.fieldName, e.target.value)}
                  aria-label={ff.fieldName}
                  title={ff.fieldName}
                  className="pointer-events-auto absolute rounded-[2px] border border-sky-500/40 bg-sky-50/85 px-1.5 text-[11px] text-slate-900 focus:border-[var(--accent-color)] focus:bg-white focus:outline-none"
                />
              );
            })}
          </div>
        )}

        {/* Rubber Stamp Badges */}
        {allAnnotations
          .filter((a) => a.type === 'stamp')
          .map((ann) => (
            <div
              key={ann.id}
              style={{
                left: `${ann.x * 100}%`,
                top: `${ann.y * 100}%`,
                width: `${ann.width * 100}%`,
                height: `${ann.height * 100}%`,
                color: ann.color,
                borderColor: ann.color,
                opacity: ann.opacity,
              }}
              onPointerDown={(e) => startTransform(e, ann, 'move')}
              onClick={(e) => {
                e.stopPropagation();
                onSelectAnnotation(ann.id);
              }}
              data-testid={`rubber-stamp-${ann.id}`}
              className="pointer-events-auto absolute z-15 flex flex-col items-center justify-center rounded border-2 px-2 py-1 text-center select-none cursor-move"
            >
              <span
                className="w-full truncate font-display text-xs font-extrabold tracking-widest uppercase sm:text-sm"
                style={{
                  color: ann.color,
                  fontFamily: ann.fontFamily ? `"${ann.fontFamily}", sans-serif` : undefined,
                }}
              >
                {ann.stampLabel || ann.text || 'APPROVED'}
              </span>
              {ann.stampSubtext && (
                <span
                  className="w-full truncate font-mono-tabular text-[9px] font-medium opacity-85"
                  style={{
                    color: ann.color,
                    fontFamily: ann.fontFamily ? `"${ann.fontFamily}", sans-serif` : undefined,
                  }}
                >
                  {ann.stampSubtext}
                </span>
              )}
            </div>
          ))}

        {/* Signature & Placed Image Stamps */}
        {allAnnotations
          .filter((a) => (a.type === 'signature' || a.type === 'image') && a.imageDataUrl)
          .map((ann) => (
            <div
              key={ann.id}
              style={{
                left: `${ann.x * 100}%`,
                top: `${ann.y * 100}%`,
                width: `${ann.width * 100}%`,
                height: `${ann.height * 100}%`,
                opacity: ann.opacity,
              }}
              onPointerDown={(e) => startTransform(e, ann, 'move')}
              onClick={(e) => {
                e.stopPropagation();
                onSelectAnnotation(ann.id);
              }}
              data-testid={ann.type === 'image' ? `placed-image-${ann.id}` : undefined}
              className="pointer-events-auto absolute z-15 cursor-move"
            >
              <img
                src={ann.imageDataUrl}
                alt={ann.type === 'image' ? ann.text || 'Placed image' : 'Signature'}
                draggable={false}
                className="h-full w-full object-contain select-none"
              />
            </div>
          ))}

        {/* Sticky Note & Multi-line Text Box Overlays */}
        {allAnnotations
          .filter((a) => a.type === 'note' || a.type === 'text')
          .map((ann) => {
            const isSelected = ann.id === selectedAnnotationId;
            if (ann.type === 'text') {
              const effSize = Math.min(48, Math.max(8, Number(ann.fontSize) || 11));
              const scaledPx = Math.max(9, Math.round(effSize * zoom));
              const hasFill =
                Boolean(ann.backgroundColor) && ann.backgroundColor !== 'transparent';
              return (
                <div
                  key={ann.id}
                  data-testid={`text-annotation-${ann.id}`}
                  style={{
                    left: `${ann.x * 100}%`,
                    top: `${ann.y * 100}%`,
                    width: `${Math.max(14, ann.width * 100)}%`,
                    height: `${Math.max(4, ann.height * 100)}%`,
                    color: ann.color,
                    opacity: ann.opacity,
                    backgroundColor: hasFill ? ann.backgroundColor : undefined,
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAnnotation(ann.id);
                  }}
                  className={`pointer-events-auto absolute z-25 rounded px-1.5 py-1 cursor-text ${
                    isSelected
                      ? 'ring-1 ring-[var(--accent-color)]' + (!hasFill ? ' bg-white/75' : '')
                      : !hasFill
                      ? 'hover:bg-white/40'
                      : ''
                  }`}
                >
                  <textarea
                    value={ann.text || ''}
                    onChange={(e) => onUpdateAnnotation(ann.id, { text: e.target.value })}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label="Edit multi-line text comment"
                    className="h-full w-full resize-none bg-transparent leading-snug focus:outline-none"
                    style={{
                      color: ann.color,
                      fontFamily: ann.fontFamily ? `"${ann.fontFamily}", sans-serif` : undefined,
                      fontSize: `${scaledPx}px`,
                      fontWeight: ann.fontBold ? 700 : 400,
                      fontStyle: ann.fontItalic ? 'italic' : 'normal',
                      textAlign: ann.textAlign || 'left',
                    }}
                  />
                </div>
              );
            }

            const isOpen = openNoteId === ann.id;
            return (
              <div
                key={ann.id}
                style={{ left: `${ann.x * 100}%`, top: `${ann.y * 100}%` }}
                className="pointer-events-auto absolute z-30"
              >
                <button
                  type="button"
                  onPointerDown={(e) => {
                    if (!isOpen) startTransform(e, ann, 'move');
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAnnotation(ann.id);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setOpenNoteId(isOpen ? null : ann.id);
                  }}
                  aria-label="Toggle Sticky Note (Double-click to edit)"
                  title="Drag to move · Double-click to open"
                  style={{ backgroundColor: ann.color, opacity: ann.opacity }}
                  className={`flex h-6 w-6 items-center justify-center rounded shadow-md transition-transform hover:scale-110 cursor-move ${
                    isSelected ? 'ring-2 ring-slate-900' : ''
                  }`}
                >
                  <StickyNote className="h-3.5 w-3.5 text-slate-900" />
                </button>

                {isOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-1 w-56 rounded-lg border border-slate-300 bg-[#252932] p-2.5 text-xs text-slate-100 shadow-xl"
                  >
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="font-semibold text-slate-200">Sticky Note · p.{pageNumber}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onDeleteAnnotation(ann.id)}
                          className="rounded px-1.5 py-0.5 text-[10px] text-red-400 hover:bg-red-500/20 cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setOpenNoteId(null)}
                          aria-label="Close note popup"
                          className="rounded p-0.5 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={ann.text || ''}
                      onChange={(e) => onUpdateAnnotation(ann.id, { text: e.target.value })}
                      placeholder="Write comment..."
                      className="w-full resize-none rounded border border-[#383e4c] bg-[#181b20] p-1.5 text-xs text-slate-100 focus:border-[var(--accent-color)] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
};
