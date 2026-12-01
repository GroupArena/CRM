import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPageNumber,
  computeA4PreviewScale,
  formatPageNumberLabel,
  getFooterRightTextHex,
  getFooterRightTextRgb,
  planA4Pages,
} from './documentPagination';

test('clampPageNumber and computeA4PreviewScale handle multi-page view modes accurately', () => {
  assert.equal(clampPageNumber(0, 3), 1);
  assert.equal(clampPageNumber(5, 3), 3);
  assert.equal(clampPageNumber(2, 3), 2);
  assert.equal(clampPageNumber(Number.NaN, 2), 1);

  assert.equal(computeA4PreviewScale(900, 794, 'all', 2, 'fit'), 1);
  const gridScale = computeA4PreviewScale(900, 794, 'grid', 2, 'fit');
  assert.ok(gridScale > 0.5 && gridScale < 0.65);
  assert.equal(computeA4PreviewScale(900, 794, 'grid', 1, 'fit'), 1);
  assert.equal(computeA4PreviewScale(900, 794, 'single', 2, 0.75), 0.75);
});

test('formatPageNumberLabel omits indicator on single page and formats multi-page French labels', () => {
  assert.equal(formatPageNumberLabel(1, 1), null);
  assert.equal(formatPageNumberLabel(1, 0), null);
  assert.equal(formatPageNumberLabel(1, 2), 'page 1 sur 2');
  assert.equal(formatPageNumberLabel(2, 2), 'page 2 sur 2');
  assert.equal(formatPageNumberLabel(3, 5), 'page 3 sur 5');
});

test('getFooterRightTextRgb selects navy on gold and white on dark secondary polygons', () => {
  assert.deepEqual(getFooterRightTextRgb([201, 161, 37]), [25, 40, 62]);
  assert.equal(getFooterRightTextHex([201, 161, 37]), '#19283E');

  assert.deepEqual(getFooterRightTextRgb([25, 40, 62]), [255, 255, 255]);
  assert.equal(getFooterRightTextHex([25, 40, 62]), '#FFFFFF');

  assert.deepEqual(getFooterRightTextRgb([62, 129, 153]), [255, 255, 255]);
  assert.equal(getFooterRightTextHex([62, 129, 153]), '#FFFFFF');
});

test('planA4Pages keeps compact documents on a single page', () => {
  const pages = planA4Pages({
    firstPageBodyHeight: 1000,
    contPageBodyHeight: 1000,
    documentHeaderHeight: 280,
    continuationHeaderHeight: 36,
    tableHeaderHeight: 48,
    itemHeights: [50, 60, 50],
    totalsHeight: 70,
    wordsHeight: 80,
    bottomConditionsHeight: 180,
    sectionGap: 14,
  });

  assert.equal(pages.length, 1);
  assert.equal(pages[0].isFirstPage, true);
  assert.equal(pages[0].isLastPage, true);
  assert.equal(pages[0].showDocumentHeader, true);
  assert.equal(pages[0].showContinuationHeader, false);
  assert.equal(pages[0].showTableHeader, true);
  assert.equal(pages[0].itemSlices.length, 3);
  assert.equal(pages[0].showTotals, true);
  assert.equal(pages[0].showWordsAndNotes, true);
  assert.equal(pages[0].showBottomConditions, true);
});

test('planA4Pages splits many line items across pages with repeated table headers', () => {
  const itemHeights = Array.from({ length: 18 }, () => 68);
  const pages = planA4Pages({
    firstPageBodyHeight: 1000,
    contPageBodyHeight: 1000,
    documentHeaderHeight: 280,
    continuationHeaderHeight: 36,
    tableHeaderHeight: 48,
    itemHeights,
    totalsHeight: 80,
    wordsHeight: 80,
    bottomConditionsHeight: 180,
    sectionGap: 14,
  });

  assert.ok(pages.length >= 2, 'Expected at least 2 pages for 18 items');
  assert.equal(pages[0].pageNumber, 1);
  assert.equal(pages[0].showDocumentHeader, true);
  assert.equal(pages[0].showContinuationHeader, false);
  assert.equal(pages[0].showTableHeader, true);
  assert.equal(pages[0].showBottomConditions, false);
  assert.equal(pages[0].isLastPage, false);

  const last = pages[pages.length - 1];
  assert.equal(last.pageNumber, pages.length);
  assert.equal(last.showContinuationHeader, true);
  assert.equal(pages[1].showTableHeader, true);
  for (const p of pages) {
    assert.equal(p.showTableHeader, p.itemSlices.length > 0);
  }
  assert.equal(pages.filter((p) => p.showTotals).length, 1);
  assert.equal(pages.filter((p) => p.showWordsAndNotes).length, 1);
  assert.equal(pages.filter((p) => p.showBottomConditions).length, 1);
  assert.equal(last.showBottomConditions, true);
  assert.equal(last.isLastPage, true);

  const coveredItemIndices = pages.flatMap((p) => p.itemSlices.map((s) => s.itemIndex));
  assert.deepEqual(
    coveredItemIndices,
    Array.from({ length: 18 }, (_, i) => i)
  );
});

test('planA4Pages moves totals/conditions cleanly to page 2 when items fill page 1', () => {
  const pages = planA4Pages({
    firstPageBodyHeight: 1000,
    contPageBodyHeight: 1000,
    documentHeaderHeight: 280,
    continuationHeaderHeight: 36,
    tableHeaderHeight: 48,
    itemHeights: [110, 110, 110, 110, 110], // 550px items + 280 + 48 + 14 = 892px -> fits on p1, no room for 250px bottom
    totalsHeight: 80,
    wordsHeight: 80,
    bottomConditionsHeight: 180,
    sectionGap: 14,
  });

  assert.equal(pages.length, 2);
  assert.equal(pages[0].itemSlices.length, 5);
  assert.equal(pages[0].showTotals, true); // 892 + 14 + 80 = 986 <= 1000
  assert.equal(pages[0].showWordsAndNotes, false);
  assert.equal(pages[0].showBottomConditions, false);

  assert.equal(pages[1].itemSlices.length, 0);
  assert.equal(pages[1].showTableHeader, false);
  assert.equal(pages[1].showWordsAndNotes, true);
  assert.equal(pages[1].showBottomConditions, true);
});

test('planA4Pages splits an extra-long single item description across multiple pages', () => {
  const descLines = Array.from({ length: 70 }, () => 18); // 1260px total description
  const pages = planA4Pages({
    firstPageBodyHeight: 1000,
    contPageBodyHeight: 1000,
    documentHeaderHeight: 280,
    continuationHeaderHeight: 36,
    tableHeaderHeight: 48,
    itemHeights: [40 + descLines.reduce((a, b) => a + b, 0)],
    itemBaseHeights: [40],
    descLineHeightsByItem: [descLines],
    totalsHeight: 70,
    wordsHeight: 70,
    bottomConditionsHeight: 170,
    sectionGap: 14,
  });

  assert.ok(pages.length >= 2);
  assert.equal(pages[0].itemSlices[0].showMainRow, true);
  assert.equal(pages[0].itemSlices[0].descStart, 0);
  assert.ok((pages[0].itemSlices[0].descEnd ?? 0) > 0);
  assert.equal(pages[1].showTableHeader, true);
  assert.equal(pages[1].itemSlices[0].showMainRow, false);
  assert.equal(pages[1].itemSlices[0].descStart, pages[0].itemSlices[0].descEnd);
});

test('planA4Pages starts a 44-line first item on Page 1 rather than leaving Page 1 empty', () => {
  const descLines = Array.from({ length: 44 }, () => 17); // 748px description; fits on P2 alone but should start on P1
  const pages = planA4Pages({
    firstPageBodyHeight: 988,
    contPageBodyHeight: 988,
    documentHeaderHeight: 330,
    continuationHeaderHeight: 28,
    tableHeaderHeight: 48,
    itemHeights: [40 + descLines.reduce((a, b) => a + b, 0), 56],
    itemBaseHeights: [40, 56],
    descLineHeightsByItem: [descLines, []],
    totalsHeight: 70,
    wordsHeight: 70,
    bottomConditionsHeight: 100,
    sectionGap: 14,
  });

  assert.equal(pages.length, 2);
  assert.equal(pages[0].itemSlices.length, 1);
  assert.equal(pages[0].itemSlices[0].itemIndex, 0);
  assert.equal(pages[0].itemSlices[0].showMainRow, true);
  assert.ok((pages[0].itemSlices[0].descEnd ?? 0) >= 20);
  assert.equal(pages[1].itemSlices[0].itemIndex, 0);
  assert.equal(pages[1].itemSlices[0].showMainRow, false);
  assert.equal(pages[1].itemSlices[1].itemIndex, 1);
});

test('planA4Pages fills remaining bottom space on Page 1 with a subsequent multiline item before breaking', () => {
  const item1Lines = Array.from({ length: 14 }, () => 17); // 238px + 42px = 280px
  const pages = planA4Pages({
    firstPageBodyHeight: 1005,
    contPageBodyHeight: 1005,
    documentHeaderHeight: 330,
    continuationHeaderHeight: 28,
    tableHeaderHeight: 48,
    // Item 0 uses 430px (total used = 330 + 14 + 48 + 430 = 822px, leaving 183px before 1005px)
    // Item 1 is 280px total: 183px left can fit baseRowH(42) + 8 lines(136) = 178px (total 1000/1005)
    itemHeights: [430, 42 + item1Lines.reduce((a, b) => a + b, 0)],
    itemBaseHeights: [42, 42],
    descLineHeightsByItem: [[], item1Lines],
    totalsHeight: 70,
    wordsHeight: 70,
    bottomConditionsHeight: 140,
    sectionGap: 14,
  });

  assert.equal(pages.length, 2);
  assert.equal(pages[0].itemSlices.length, 2);
  assert.equal(pages[0].itemSlices[1].itemIndex, 1);
  assert.equal(pages[0].itemSlices[1].showMainRow, true);
  assert.equal(pages[0].itemSlices[1].descStart, 0);
  assert.equal(pages[0].itemSlices[1].descEnd, 8);
  assert.equal(pages[1].itemSlices[0].itemIndex, 1);
  assert.equal(pages[1].itemSlices[0].showMainRow, false);
  assert.equal(pages[1].itemSlices[0].descStart, 8);
});
