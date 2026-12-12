export type SelectionMode = 'none' | 'single' | 'multiple' | 'bulk';

/**
 * Default Create workspace selection mode thresholds:
 * - Single: 1 video
 * - Multiple: 2 to 10 videos (when bulkMin = 11)
 * - Bulk: 11 or more videos
 */
export const SELECTION_MODE_THRESHOLDS = {
  single: 1,
  multipleMin: 2,
  bulkMin: 11,
} as const;

export function getSelectionMode(
  selectedCount: number,
  bulkThreshold: number = SELECTION_MODE_THRESHOLDS.bulkMin,
): SelectionMode {
  const safeBulk = Math.max(3, Math.round(bulkThreshold || SELECTION_MODE_THRESHOLDS.bulkMin));
  if (selectedCount <= 0) return 'none';
  if (selectedCount === SELECTION_MODE_THRESHOLDS.single) return 'single';
  if (selectedCount < safeBulk) return 'multiple';
  return 'bulk';
}

export function formatSelectionModeBadge(
  selectedCount: number,
  bulkThreshold: number = SELECTION_MODE_THRESHOLDS.bulkMin,
): string {
  const mode = getSelectionMode(selectedCount, bulkThreshold);
  if (mode === 'none') return 'No videos selected';
  if (mode === 'single') return 'Single video';
  if (mode === 'multiple') return `Multiple videos (${selectedCount})`;
  return `Bulk (${selectedCount.toLocaleString()} videos)`;
}
