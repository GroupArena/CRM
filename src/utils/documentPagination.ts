import type { RgbTuple } from './branding';

export interface A4ItemSlice {
  itemIndex: number;
  showMainRow: boolean;
  descStart: number;
  descEnd?: number;
}

export interface A4PagePlan {
  pageNumber: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  showDocumentHeader: boolean;
  showContinuationHeader: boolean;
  showTableHeader: boolean;
  itemSlices: A4ItemSlice[];
  showTotals: boolean;
  showWordsAndNotes: boolean;
  showBottomConditions: boolean;
}

export interface A4PaginationMetrics {
  firstPageBodyHeight: number;
  contPageBodyHeight: number;
  documentHeaderHeight: number;
  continuationHeaderHeight: number;
  tableHeaderHeight: number;
  itemHeights: number[];
  /** Optional per-item breakdown used only when a single item exceeds a full page */
  itemBaseHeights?: number[];
  descLineHeightsByItem?: number[][];
  totalsHeight: number;
  wordsHeight: number;
  bottomConditionsHeight: number;
  sectionGap?: number;
}

/**
 * Formats the page indicator for multi-page quotes and invoices.
 * Returns null when the document fits on a single page so 1-page templates remain uncluttered.
 */
export function formatPageNumberLabel(pageNumber: number, totalPages: number): string | null {
  if (!Number.isFinite(totalPages) || totalPages <= 1) return null;
  const safePage = Math.max(1, Math.min(Math.trunc(pageNumber), Math.trunc(totalPages)));
  return `page ${safePage} sur ${Math.trunc(totalPages)}`;
}

/**
 * Picks high-contrast text color (Arena Institutional Navy vs White) for the bottom-right
 * angled footer polygon based on the entity secondary color luminance.
 */
export function getFooterRightTextRgb(secondaryRgb: RgbTuple): RgbTuple {
  const [r, g, b] = secondaryRgb;
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 150 ? [25, 40, 62] : [255, 255, 255];
}

export function getFooterRightTextHex(secondaryRgb: RgbTuple): string {
  const [r, g, b] = getFooterRightTextRgb(secondaryRgb);
  return r === 25 && g === 40 && b === 62 ? '#19283E' : '#FFFFFF';
}

export type A4PreviewViewMode = 'all' | 'single' | 'grid';

export function clampPageNumber(page: number, totalPages: number): number {
  const maxPage = Math.max(1, Math.trunc(totalPages || 1));
  if (!Number.isFinite(page)) return 1;
  return Math.max(1, Math.min(Math.trunc(page), maxPage));
}

export function computeA4PreviewScale(
  availableWidthPx: number,
  a4WidthPx: number,
  viewMode: A4PreviewViewMode,
  totalPages: number,
  zoomOverride: 'fit' | number = 'fit'
): number {
  if (typeof zoomOverride === 'number' && Number.isFinite(zoomOverride)) {
    return Math.max(0.35, Math.min(1.25, zoomOverride));
  }
  const safeAvail = Math.max(200, availableWidthPx);
  const safeA4 = Math.max(200, a4WidthPx);
  if (viewMode === 'grid' && totalPages > 1 && safeAvail >= 520) {
    const colWidth = (safeAvail - 16) / 2;
    return Math.max(0.35, Math.min(0.65, colWidth / safeA4));
  }
  return Math.max(0.35, Math.min(1, safeAvail / safeA4));
}

function createEmptyPage(pageNumber: number, isFirst: boolean): A4PagePlan {
  return {
    pageNumber,
    isFirstPage: isFirst,
    isLastPage: false,
    showDocumentHeader: isFirst,
    showContinuationHeader: !isFirst,
    showTableHeader: false,
    itemSlices: [],
    showTotals: false,
    showWordsAndNotes: false,
    showBottomConditions: false,
  };
}

/**
 * Pure deterministic pagination planner for A4 quotes and invoices.
 * Distributes line items, totals, amount-in-words/notes, and legal/signature footer blocks
 * across 1..N A4 pages without clipping or orphan blocks.
 */
export function planA4Pages(metrics: A4PaginationMetrics): A4PagePlan[] {
  const gap = Math.max(0, metrics.sectionGap ?? 14);
  const firstCap = Math.max(200, metrics.firstPageBodyHeight);
  const contCap = Math.max(200, metrics.contPageBodyHeight);

  const pages: A4PagePlan[] = [createEmptyPage(1, true)];
  let current = pages[0];
  let capacity = firstCap;
  let used = Math.max(0, metrics.documentHeaderHeight) + gap;

  const pushContinuationPage = () => {
    const next = createEmptyPage(pages.length + 1, false);
    pages.push(next);
    current = next;
    capacity = contCap;
    used = Math.max(0, metrics.continuationHeaderHeight) + gap;
  };

  const tableHeaderH = Math.max(0, metrics.tableHeaderHeight);
  const maxFreshContTableHeight = Math.max(
    80,
    contCap - (Math.max(0, metrics.continuationHeaderHeight) + gap + tableHeaderH)
  );

  // 1. Place line items
  for (let i = 0; i < metrics.itemHeights.length; i += 1) {
    const itemH = Math.max(0, metrics.itemHeights[i] ?? 0);
    const neededHeader = current.showTableHeader ? 0 : tableHeaderH;

    if (used + neededHeader + itemH <= capacity) {
      current.showTableHeader = true;
      current.itemSlices.push({ itemIndex: i, showMainRow: true, descStart: 0 });
      used += neededHeader + itemH;
      continue;
    }

    const lineHeights = metrics.descLineHeightsByItem?.[i] ?? [];
    const baseRowH = Math.max(24, metrics.itemBaseHeights?.[i] ?? 36);
    const hasLineHeights = lineHeights.length > 0;
    const firstLineH = hasLineHeights ? Math.max(4, lineHeights[0] ?? 14) : 0;
    const canStartMultilineOnCurrentPage =
      hasLineHeights && used + neededHeader + baseRowH + firstLineH <= capacity;

    // If the item has no splittable description lines, or cannot fit even its header + 1st line
    // on the current page while fitting intact on a fresh continuation page, move it intact.
    if (
      !hasLineHeights ||
      (!canStartMultilineOnCurrentPage && itemH <= maxFreshContTableHeight)
    ) {
      const pageHasContent = current.isFirstPage || current.itemSlices.length > 0;
      if (pageHasContent) {
        pushContinuationPage();
      }
      current.showTableHeader = true;
      current.itemSlices.push({ itemIndex: i, showMainRow: true, descStart: 0 });
      used += tableHeaderH + itemH;
      continue;
    }

    // Multiline item: fill remaining space on current page right down to capacity before breaking
    let lineCursor = 0;
    let firstSliceOfItem = true;
    while (lineCursor < lineHeights.length) {
      const headerNeededHere = current.showTableHeader ? 0 : tableHeaderH;
      const contRowOverhead = Math.max(38, baseRowH - 4);
      const minEntryHeight = firstSliceOfItem
        ? baseRowH + (lineHeights[lineCursor] ?? 16)
        : (lineHeights[lineCursor] ?? 16) + contRowOverhead;

      if (used + headerNeededHere + minEntryHeight > capacity) {
        if (current.isFirstPage || current.itemSlices.length > 0) {
          pushContinuationPage();
        }
      }

      const hdr = current.showTableHeader ? 0 : tableHeaderH;
      let sliceUsed = hdr + (firstSliceOfItem ? baseRowH : contRowOverhead);
      let endCursor = lineCursor;

      while (endCursor < lineHeights.length) {
        const lh = Math.max(4, lineHeights[endCursor] ?? 14);
        if (endCursor > lineCursor && used + sliceUsed + lh > capacity) {
          break;
        }
        sliceUsed += lh;
        endCursor += 1;
        if (used + sliceUsed >= capacity) {
          break;
        }
      }

      if (endCursor === lineCursor) {
        endCursor = Math.min(lineHeights.length, lineCursor + 1);
      }

      current.showTableHeader = true;
      current.itemSlices.push({
        itemIndex: i,
        showMainRow: firstSliceOfItem,
        descStart: lineCursor,
        descEnd: endCursor,
      });
      used += sliceUsed;
      lineCursor = endCursor;
      firstSliceOfItem = false;

      if (lineCursor < lineHeights.length) {
        pushContinuationPage();
      }
    }
  }

  // 2. Place totals block
  const totalsH = Math.max(0, metrics.totalsHeight);
  if (used + gap + totalsH > capacity) {
    pushContinuationPage();
  } else {
    used += gap;
  }
  current.showTotals = true;
  used += totalsH;

  // 3. Place amount in words + Euro note + notes
  const wordsH = Math.max(0, metrics.wordsHeight);
  if (used + gap + wordsH > capacity) {
    pushContinuationPage();
  } else {
    used += gap;
  }
  current.showWordsAndNotes = true;
  used += wordsH;

  // 4. Place bottom conditions / bank details / stamp & signature
  const bottomH = Math.max(0, metrics.bottomConditionsHeight);
  if (used + gap + bottomH > capacity) {
    pushContinuationPage();
  } else {
    used += gap;
  }
  current.showBottomConditions = true;

  // Mark last page
  for (let idx = 0; idx < pages.length; idx += 1) {
    pages[idx].isLastPage = idx === pages.length - 1;
  }

  return pages;
}
