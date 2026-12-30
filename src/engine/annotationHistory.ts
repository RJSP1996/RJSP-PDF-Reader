import type { PdfAnnotation } from '../types/pdf';
import { clampNormCoord } from './pdfUtils';

export interface AnnotationHistoryState {
  past: PdfAnnotation[][];
  future: PdfAnnotation[][];
}

export const MAX_HISTORY_DEPTH = 50;

export function cloneAnnotations(list: PdfAnnotation[]): PdfAnnotation[] {
  return list.map((ann) => ({
    ...ann,
    points: ann.points ? ann.points.map((pt) => ({ ...pt })) : undefined,
    rects: ann.rects ? ann.rects.map((r) => ({ ...r })) : undefined,
  }));
}

export function createEmptyHistory(): AnnotationHistoryState {
  return { past: [], future: [] };
}

export function pushHistorySnapshot(
  history: AnnotationHistoryState,
  current: PdfAnnotation[],
  maxDepth = MAX_HISTORY_DEPTH
): AnnotationHistoryState {
  const nextPast = [...history.past, cloneAnnotations(current)];
  if (nextPast.length > maxDepth) {
    nextPast.splice(0, nextPast.length - maxDepth);
  }
  return { past: nextPast, future: [] };
}

export function undoHistory(
  history: AnnotationHistoryState,
  current: PdfAnnotation[]
): { annotations: PdfAnnotation[]; history: AnnotationHistoryState } | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  return {
    annotations: cloneAnnotations(previous),
    history: {
      past: history.past.slice(0, -1),
      future: [cloneAnnotations(current), ...history.future].slice(0, MAX_HISTORY_DEPTH),
    },
  };
}

export function redoHistory(
  history: AnnotationHistoryState,
  current: PdfAnnotation[]
): { annotations: PdfAnnotation[]; history: AnnotationHistoryState } | null {
  if (history.future.length === 0) return null;
  const next = history.future[0];
  return {
    annotations: cloneAnnotations(next),
    history: {
      past: [...history.past, cloneAnnotations(current)].slice(-MAX_HISTORY_DEPTH),
      future: history.future.slice(1),
    },
  };
}

export function translateAnnotation(
  ann: PdfAnnotation,
  dx: number,
  dy: number
): PdfAnnotation {
  const safeW = Math.min(1, Math.max(0.01, ann.width));
  const safeH = Math.min(1, Math.max(0.01, ann.height));
  const nextX = Math.min(1 - safeW, Math.max(0, ann.x + dx));
  const nextY = Math.min(1 - safeH, Math.max(0, ann.y + dy));
  const actualDx = nextX - ann.x;
  const actualDy = nextY - ann.y;

  const nextPoints = ann.points
    ? ann.points.map((pt) => ({
        x: clampNormCoord(pt.x + actualDx),
        y: clampNormCoord(pt.y + actualDy),
      }))
    : undefined;

  const nextRects = ann.rects
    ? ann.rects.map((r) => ({
        x: clampNormCoord(r.x + actualDx),
        y: clampNormCoord(r.y + actualDy),
        width: r.width,
        height: r.height,
      }))
    : undefined;

  return {
    ...ann,
    x: nextX,
    y: nextY,
    points: nextPoints,
    rects: nextRects,
  };
}

export function resizeAnnotation(
  ann: PdfAnnotation,
  rawWidth: number,
  rawHeight: number,
  minSize = 0.025
): PdfAnnotation {
  const maxW = Math.max(minSize, 1 - ann.x);
  const maxH = Math.max(minSize, 1 - ann.y);
  const nextW = Math.min(maxW, Math.max(minSize, rawWidth));
  const nextH = Math.min(maxH, Math.max(minSize, rawHeight));

  const scaleX = ann.width > 0.0001 ? nextW / ann.width : 1;
  const scaleY = ann.height > 0.0001 ? nextH / ann.height : 1;

  const nextPoints = ann.points
    ? ann.points.map((pt) => ({
        x: clampNormCoord(ann.x + (pt.x - ann.x) * scaleX),
        y: clampNormCoord(ann.y + (pt.y - ann.y) * scaleY),
      }))
    : undefined;

  const nextRects = ann.rects
    ? ann.rects.map((r) => ({
        x: clampNormCoord(ann.x + (r.x - ann.x) * scaleX),
        y: clampNormCoord(ann.y + (r.y - ann.y) * scaleY),
        width: Math.max(0.004, r.width * scaleX),
        height: Math.max(0.004, r.height * scaleY),
      }))
    : undefined;

  return {
    ...ann,
    width: nextW,
    height: nextH,
    points: nextPoints,
    rects: nextRects,
  };
}
