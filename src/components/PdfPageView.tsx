import React, { useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy } from 'pdfjs-dist';
import { StickyNote, X } from 'lucide-react';
import type { AnnotationTool, PageFilterMode, PdfAnnotation, PdfPoint } from '../types/pdf';
import { clampNormCoord } from '../engine/pdfUtils';
import { resizeAnnotation, translateAnnotation } from '../engine/annotationHistory';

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
  annotations: PdfAnnotation[];
  selectedAnnotationId: string | null;
  searchQuery: string;
  searchCaseSensitive: boolean;
  isSearchFocusPage: boolean;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>, recordHistory?: boolean) => void;
  onDeleteAnnotation: (id: string) => void;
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
  annotations,
  selectedAnnotationId,
  searchQuery,
  searchCaseSensitive,
  isSearchFocusPage,
  onSelectAnnotation,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [renderedKey, setRenderedKey] = useState<string>('');
  const [draftAnn, setDraftAnn] = useState<PdfAnnotation | null>(null);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [previewAnn, setPreviewAnn] = useState<PdfAnnotation | null>(null);
  const dragOriginRef = useRef<PdfPoint | null>(null);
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

        if (!cancelled) {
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

  const isDrawingTool = activeTool !== 'select' && activeTool !== 'hand' && activeTool !== 'signature';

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
    e.preventDefault();
    const pt = toNormPoint(e);

    if (activeTool === 'note' || activeTool === 'text') {
      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const created: PdfAnnotation = {
        id,
        pageNumber,
        type: activeTool,
        color: annotationColor,
        opacity: annotationOpacity,
        strokeWidth: annotationStroke,
        x: pt.x,
        y: pt.y,
        width: activeTool === 'text' ? 0.24 : 0.035,
        height: activeTool === 'text' ? 0.06 : 0.035,
        text: activeTool === 'note' ? 'Review comment' : 'Annotation note',
        author: 'RJSP User',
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
      author: 'RJSP User',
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

    switch (ann.type) {
      case 'highlight':
        return (
          <rect
            key={ann.id}
            x={`${xPct}%`}
            y={`${yPct}%`}
            width={`${wPct}%`}
            height={`${hPct}%`}
            fill={ann.color}
            fillOpacity={Math.min(0.42, ann.opacity)}
            stroke={isSelected ? '#ffffff' : 'none'}
            strokeWidth={isSelected ? 0.35 : 0}
            className="pointer-events-auto cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectAnnotation(ann.id);
            }}
          />
        );
      case 'underline':
        return (
          <line
            key={ann.id}
            x1={`${xPct}%`}
            y1={`${yPct + hPct}%`}
            x2={`${xPct + wPct}%`}
            y2={`${yPct + hPct}%`}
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
      case 'strikethrough':
        return (
          <line
            key={ann.id}
            x1={`${xPct}%`}
            y1={`${yPct + hPct / 2}%`}
            x2={`${xPct + wPct}%`}
            y2={`${yPct + hPct / 2}%`}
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
          ? 'ring-2 ring-[var(--accent-color)] shadow-[0_14px_38px_rgba(0,0,0,0.48)]'
          : 'shadow-[0_10px_30px_rgba(0,0,0,0.38)]'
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

      {!renderedKey && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white text-xs font-mono-tabular text-slate-400">
          {isWithinWindow ? `Rendering page ${pageNumber}...` : `Page ${pageNumber}`}
        </div>
      )}

      {/* Selectable Text Layer */}
      <div
        ref={textLayerRef}
        className={`pdf-text-layer ${isDrawingTool || activeTool === 'hand' ? 'pointer-events-none' : 'pointer-events-auto'}`}
      />

      {/* Interactive SVG & Note Annotation Layer */}
      <div
        ref={overlayRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className={`absolute inset-0 z-10 ${
          isDrawingTool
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

        {/* Signature Image Stamps */}
        {allAnnotations
          .filter((a) => a.type === 'signature' && a.imageDataUrl)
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
              className="pointer-events-auto absolute z-15 cursor-move"
            >
              <img
                src={ann.imageDataUrl}
                alt="Signature"
                draggable={false}
                className="h-full w-full object-contain select-none"
              />
            </div>
          ))}

        {/* Sticky Note & Text Comment Overlays */}
        {allAnnotations
          .filter((a) => a.type === 'note' || a.type === 'text')
          .map((ann) => {
            const isSelected = ann.id === selectedAnnotationId;
            if (ann.type === 'text') {
              return (
                <div
                  key={ann.id}
                  style={{
                    left: `${ann.x * 100}%`,
                    top: `${ann.y * 100}%`,
                    width: `${Math.max(14, ann.width * 100)}%`,
                    color: ann.color,
                    opacity: ann.opacity,
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAnnotation(ann.id);
                  }}
                  className={`pointer-events-auto absolute z-25 rounded px-1.5 py-0.5 text-xs font-medium cursor-text ${
                    isSelected ? 'bg-black/10 ring-1 ring-[var(--accent-color)]' : 'hover:bg-black/5'
                  }`}
                >
                  <input
                    type="text"
                    value={ann.text || ''}
                    onChange={(e) => onUpdateAnnotation(ann.id, { text: e.target.value })}
                    aria-label="Edit text comment"
                    className="w-full bg-transparent text-xs font-semibold focus:outline-none"
                    style={{ color: ann.color }}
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
