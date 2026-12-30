import assert from 'node:assert/strict';
import test from 'node:test';
import type { PdfAnnotation } from '../types/pdf';
import {
  createEmptyHistory,
  pushHistorySnapshot,
  redoHistory,
  resizeAnnotation,
  translateAnnotation,
  undoHistory,
} from './annotationHistory';

function makeRect(id: string, x = 0.1, y = 0.2, width = 0.3, height = 0.2): PdfAnnotation {
  return {
    id,
    pageNumber: 1,
    type: 'rectangle',
    color: '#e14d3b',
    opacity: 0.9,
    strokeWidth: 2,
    x,
    y,
    width,
    height,
    author: 'Tester',
    createdAt: '2026-12-30T00:00:00.000Z',
  };
}

test('undo and redo restore annotation snapshots accurately', () => {
  const initial: PdfAnnotation[] = [];
  const one = [makeRect('a1')];
  const two = [...one, makeRect('a2', 0.4, 0.4)];

  let history = createEmptyHistory();
  history = pushHistorySnapshot(history, initial);
  history = pushHistorySnapshot(history, one);

  const undone1 = undoHistory(history, two);
  assert.ok(undone1);
  assert.equal(undone1.annotations.length, 1);
  assert.equal(undone1.annotations[0].id, 'a1');

  const undone2 = undoHistory(undone1.history, undone1.annotations);
  assert.ok(undone2);
  assert.equal(undone2.annotations.length, 0);
  assert.equal(undoHistory(undone2.history, undone2.annotations), null);

  const redone1 = redoHistory(undone2.history, undone2.annotations);
  assert.ok(redone1);
  assert.equal(redone1.annotations.length, 1);

  const redone2 = redoHistory(redone1.history, redone1.annotations);
  assert.ok(redone2);
  assert.equal(redone2.annotations.length, 2);
  assert.equal(redoHistory(redone2.history, redone2.annotations), null);
});

test('pushHistorySnapshot clears redo branch and caps depth', () => {
  let history = createEmptyHistory();
  for (let i = 0; i < 6; i++) {
    history = pushHistorySnapshot(history, [makeRect(`r-${i}`)], 4);
  }
  assert.equal(history.past.length, 4);
  assert.equal(history.past[0][0].id, 'r-2');

  const undone = undoHistory(history, [makeRect('curr')]);
  assert.ok(undone);
  assert.equal(undone.history.future.length, 1);
  const branched = pushHistorySnapshot(undone.history, undone.annotations);
  assert.equal(branched.future.length, 0);
});

test('translateAnnotation clamps within page and shifts point arrays', () => {
  const arrow: PdfAnnotation = {
    ...makeRect('arr', 0.2, 0.2, 0.2, 0.1),
    type: 'arrow',
    points: [
      { x: 0.2, y: 0.2 },
      { x: 0.4, y: 0.3 },
    ],
  };
  const moved = translateAnnotation(arrow, 0.1, -0.05);
  assert.ok(Math.abs(moved.x - 0.3) < 1e-6);
  assert.ok(Math.abs(moved.y - 0.15) < 1e-6);
  assert.ok(Math.abs(moved.points![0].x - 0.3) < 1e-6);
  assert.ok(Math.abs(moved.points![1].y - 0.25) < 1e-6);

  const clamped = translateAnnotation(arrow, 5, 5);
  assert.ok(clamped.x <= 0.8 + 1e-6);
  assert.ok(clamped.y <= 0.9 + 1e-6);
});

test('resizeAnnotation scales dimensions and points proportionally within bounds', () => {
  const line: PdfAnnotation = {
    ...makeRect('ln', 0.1, 0.1, 0.2, 0.1),
    type: 'line',
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.3, y: 0.2 },
    ],
  };
  const resized = resizeAnnotation(line, 0.4, 0.2);
  assert.ok(Math.abs(resized.width - 0.4) < 1e-6);
  assert.ok(Math.abs(resized.height - 0.2) < 1e-6);
  assert.ok(Math.abs(resized.points![1].x - 0.5) < 1e-6);
  assert.ok(Math.abs(resized.points![1].y - 0.3) < 1e-6);

  const tooSmall = resizeAnnotation(line, 0.001, 0.001);
  assert.equal(tooSmall.width, 0.025);
  assert.equal(tooSmall.height, 0.025);
});
