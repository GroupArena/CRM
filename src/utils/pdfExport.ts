import { jsPDF } from 'jspdf';
import type {
  Company,
  Contact,
  CrmEntity,
  DocumentLineType,
  Invoice,
  InvoiceItem,
  InvoiceStatus,
  InvoiceType,
  LegalSetting,
  Quote,
  QuoteItem,
} from '../types';
import { formatCurrency, formatDateFr, sanitizeSafeImageSrc } from './crmLogic';
import {
  getBrandLogoPath,
  getEntityInvoiceTheme,
  resolveAssetUrl,
  resolveCustomEntityLogoUrl,
} from './branding';
import {
  computeEuroConversion,
  formatCompanyRecipientName,
  formatDocumentLineDisplayLabel,
  formatFiscalPairLines,
  formatInlineAddress,
  formatSignedDocumentAmount,
  getDocumentAmountInWordsPrefix,
  getDocumentClientFiscalDisplayLines,
  getInvoiceRubberStampSpec,
  getInvoiceRubberStampSubLabel,
  getInvoiceTotalsDisplaySpec,
  isDiscountLine,
  parseFormattedDescriptionLines,
  resolveInvoiceStatus,
  shouldRenderStampAndSignature,
} from './billingLogic';
import { formatInvoiceAmountInWords } from './numberToWordsFr';

interface PdfDocContext {
  entity?: CrmEntity;
  legal?: LegalSetting;
  company?: Company;
  contact?: Contact;
  paymentDate?: string;
}

interface LoadedImageData {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

interface FontSpec {
  file: string;
  family: 'Poppins' | 'Montserrat';
  style: string;
}

const ARENA_PDF_FONTS: FontSpec[] = [
  { file: 'Poppins-Bold.ttf', family: 'Poppins', style: 'bold' },
  { file: 'Poppins-ExtraBold.ttf', family: 'Poppins', style: 'extrabold' },
  { file: 'Montserrat-Regular.ttf', family: 'Montserrat', style: 'normal' },
  { file: 'Montserrat-SemiBold.ttf', family: 'Montserrat', style: 'semibold' },
  { file: 'Montserrat-Bold.ttf', family: 'Montserrat', style: 'bold' },
];

const cachedFontBase64 = new Map<string, string>();

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

async function fetchFontBase64(file: string): Promise<string | null> {
  const cached = cachedFontBase64.get(file);
  if (cached) return cached;

  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const res = await fetch(resolveAssetUrl(`fonts/${file}`));
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      cachedFontBase64.set(file, b64);
      return b64;
    } catch {
      return null;
    }
  }

  // Node.js fallback for automated verification tests
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const fullPath = path.resolve(process.cwd(), 'public', 'fonts', file);
    if (!fs.existsSync(fullPath)) return null;
    const b64 = fs.readFileSync(fullPath).toString('base64');
    cachedFontBase64.set(file, b64);
    return b64;
  } catch {
    return null;
  }
}

interface PdfFontPalette {
  headingFamily: string;
  headingBoldStyle: string;
  headingExtraBoldStyle: string;
  bodyFamily: string;
  bodyNormalStyle: string;
  bodySemiBoldStyle: string;
  bodyBoldStyle: string;
  fontsEmbedded: boolean;
}

export async function registerArenaPdfFonts(doc: jsPDF): Promise<PdfFontPalette> {
  try {
    const loaded = await Promise.all(
      ARENA_PDF_FONTS.map(async (spec) => ({
        spec,
        b64: await fetchFontBase64(spec.file),
      }))
    );

    const allOk = loaded.every((entry) => Boolean(entry.b64));
    if (!allOk) {
      return {
        headingFamily: 'helvetica',
        headingBoldStyle: 'bold',
        headingExtraBoldStyle: 'bold',
        bodyFamily: 'helvetica',
        bodyNormalStyle: 'normal',
        bodySemiBoldStyle: 'bold',
        bodyBoldStyle: 'bold',
        fontsEmbedded: false,
      };
    }

    for (const entry of loaded) {
      if (!entry.b64) continue;
      doc.addFileToVFS(entry.spec.file, entry.b64);
      doc.addFont(entry.spec.file, entry.spec.family, entry.spec.style);
    }

    return {
      headingFamily: 'Poppins',
      headingBoldStyle: 'bold',
      headingExtraBoldStyle: 'extrabold',
      bodyFamily: 'Montserrat',
      bodyNormalStyle: 'normal',
      bodySemiBoldStyle: 'semibold',
      bodyBoldStyle: 'bold',
      fontsEmbedded: true,
    };
  } catch {
    return {
      headingFamily: 'helvetica',
      headingBoldStyle: 'bold',
      headingExtraBoldStyle: 'bold',
      bodyFamily: 'helvetica',
      bodyNormalStyle: 'normal',
      bodySemiBoldStyle: 'bold',
      bodyBoldStyle: 'bold',
      fontsEmbedded: false,
    };
  }
}

const cachedOptimizedImages = new Map<string, LoadedImageData>();

function drawImageStepDown(
  source: HTMLImageElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement | null {
  const natW = source.naturalWidth || targetW;
  const natH = source.naturalHeight || targetH;
  if (natW <= 0 || natH <= 0) return null;

  // Iterative 50% halving avoids aliasing when downscaling ultra-high-res logos for print
  let curCanvas: HTMLCanvasElement | null = null;
  let curW = natW;
  let curH = natH;

  while (curW * 0.5 > targetW && curH * 0.5 > targetH) {
    const nextW = Math.max(targetW, Math.round(curW * 0.5));
    const nextH = Math.max(targetH, Math.round(curH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) return null;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(curCanvas ?? source, 0, 0, nextW, nextH);
    curCanvas = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(curCanvas ?? source, 0, 0, targetW, targetH);
  return outCanvas;
}

function canvasHasTransparency(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  try {
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] < 250) return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function loadImageAsDataUrl(
  src?: string,
  maxDims: { maxWidthPx: number; maxHeightPx: number } = {
    maxWidthPx: 960,
    maxHeightPx: 400,
  }
): Promise<LoadedImageData | null> {
  if (!src || typeof window === 'undefined' || typeof Image === 'undefined') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  const isLocalBrandAsset =
    /^(?:\.?\/|[a-zA-Z0-9_/-]+\/)?(?:assets\/aistudio|brands)\/[a-zA-Z0-9_.-]+$/i.test(
      trimmed
    );
  const safeSrc = isLocalBrandAsset ? trimmed : sanitizeSafeImageSrc(trimmed);
  if (!safeSrc) return null;

  const cacheKey = `${safeSrc}|${maxDims.maxWidthPx}x${maxDims.maxHeightPx}`;
  const cached = cachedOptimizedImages.get(cacheKey);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 300;
        const natH = img.naturalHeight || 120;
        const scale = Math.min(1, maxDims.maxWidthPx / natW, maxDims.maxHeightPx / natH);
        const targetW = Math.max(1, Math.round(natW * scale));
        const targetH = Math.max(1, Math.round(natH * scale));

        const canvas = drawImageStepDown(img, targetW, targetH);
        if (!canvas) {
          resolve(null);
          return;
        }

        const pngDataUrl = canvas.toDataURL('image/png');
        let chosenDataUrl = pngDataUrl;
        let chosenFormat: 'PNG' | 'JPEG' = 'PNG';

        // Use high-quality JPEG only for heavy opaque photo-like images (scans) while keeping logos/stamps lossless PNG
        if (pngDataUrl.length > 250_000 && !canvasHasTransparency(canvas)) {
          const jpgDataUrl = canvas.toDataURL('image/jpeg', 0.92);
          if (jpgDataUrl.length < pngDataUrl.length) {
            chosenDataUrl = jpgDataUrl;
            chosenFormat = 'JPEG';
          }
        }

        const loaded: LoadedImageData = {
          dataUrl: chosenDataUrl,
          format: chosenFormat,
          width: canvas.width,
          height: canvas.height,
        };
        if (cachedOptimizedImages.size < 40) {
          cachedOptimizedImages.set(cacheKey, loaded);
        }
        resolve(loaded);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = safeSrc;
  });
}

function drawFittedImage(
  doc: jsPDF,
  img: LoadedImageData | null,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
  alignRight = false
) {
  if (!img || img.width <= 0 || img.height <= 0) return;
  const ratio = img.width / img.height;
  let drawH = maxH;
  let drawW = drawH * ratio;
  if (drawW > maxW) {
    drawW = maxW;
    drawH = drawW / ratio;
  }
  const drawX = alignRight ? x + (maxW - drawW) : x;
  const drawY = y + (maxH - drawH) / 2;
  doc.addImage(img.dataUrl, img.format, drawX, drawY, drawW, drawH, undefined, 'MEDIUM');
}

function formatLongDateFr(dateStr?: string): string {
  if (!dateStr) return '—';
  const clean = dateStr.slice(0, 10);
  const parsed = new Date(`${clean}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatNumberSpacing(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

interface UnifiedPdfDocumentInput {
  kind: 'invoice' | 'quote';
  documentNumber: string;
  entityId: string;
  issueDate: string;
  secondaryDate: string;
  currency: string;
  subtotal: number;
  total: number;
  invoiceType?: InvoiceType;
  invoiceStatus?: InvoiceStatus;
  paymentDate?: string;
  referenceDateIso?: string;
  depositPercentage?: number;
  deductedDepositAmount?: number;
  showEuroConversion?: boolean;
  euroExchangeRate?: number;
  euroBankName?: string;
  euroRateDate?: string;
  notes?: string;
  items: Array<{
    lineType?: DocumentLineType;
    discountPercentage?: number;
    label: string;
    description?: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
}

import {
  formatPageNumberLabel,
  getFooterRightTextRgb,
} from './documentPagination';

export async function buildArenaA4Pdf(
  input: UnifiedPdfDocumentInput,
  ctx: PdfDocContext
): Promise<{ doc: jsPDF; fontsEmbedded: boolean }> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const fonts = await registerArenaPdfFonts(doc);
  const theme = getEntityInvoiceTheme(ctx.entity?.id ?? input.entityId, ctx.entity?.color);

  const {
    docTitle,
    isDeposit,
    isBalance,
    depositRowLabel,
    netLabel,
  } = getInvoiceTotalsDisplaySpec({
    kind: input.kind,
    invoiceType: input.invoiceType,
    subtotal: input.subtotal,
    depositPercentage: input.depositPercentage,
    deductedDepositAmount: input.deductedDepositAmount,
  });

  const footerY = 283;
  const CONTENT_BOTTOM_LIMIT = 279;
  const CONTINUATION_TOP_Y = 23;
  const currencyLabel = input.currency === 'MGA' ? 'Ariary' : input.currency;
  const clientTitle =
    formatCompanyRecipientName(ctx.company) || ctx.contact?.fullName || 'Client';

  const drawTopAngledBanner = () => {
    doc.setFillColor(...theme.softTintRgb);
    doc.triangle(108, 0, 210, 0, 210, 11, 'F');
    doc.triangle(108, 0, 99, 11, 210, 11, 'F');

    doc.setFillColor(...theme.primaryRgb);
    doc.triangle(0, 0, 128, 0, 116, 11, 'F');
    doc.triangle(0, 0, 0, 11, 116, 11, 'F');

    doc.setFillColor(...theme.secondaryRgb);
    doc.triangle(116, 11, 128, 0, 132, 0, 'F');
    doc.triangle(116, 11, 132, 0, 120, 11, 'F');
  };

  const drawContinuationHeader = () => {
    doc.setFont(fonts.headingFamily, fonts.headingBoldStyle);
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`${docTitle} · N° ${input.documentNumber}`, 14, 17);

    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(clientTitle, 196, 17, { align: 'right' });

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(14, 19.2, 196, 19.2);
  };

  const drawTableHeader = (startY: number): number => {
    doc.setFillColor(...theme.tableHeaderRgb);
    doc.rect(14, startY, 182, 13, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont(fonts.bodyFamily, fonts.bodyBoldStyle);
    doc.setFontSize(8);

    doc.text('QUANTITÉ', 27, startY + 7.5, { align: 'center' });
    doc.text('DESCRIPTIONS', 72, startY + 7.5, { align: 'center' });
    doc.text('PRIX UNITAIRE', 142, startY + 5.8, { align: 'center' });
    doc.text(`(${currencyLabel})`, 142, startY + 9.8, { align: 'center' });
    doc.text('MONTANT', 179, startY + 5.8, { align: 'center' });
    doc.text(`(${currencyLabel})`, 179, startY + 9.8, { align: 'center' });

    return startY + 19;
  };

  const startContinuationPage = (repeatTableHeader: boolean): number => {
    doc.addPage();
    drawTopAngledBanner();
    drawContinuationHeader();
    if (repeatTableHeader) {
      const nextY = drawTableHeader(CONTINUATION_TOP_Y);
      doc.setTextColor(17, 24, 39);
      doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
      doc.setFontSize(8.5);
      return nextY;
    }
    return CONTINUATION_TOP_Y + 3;
  };

  // --- 1. Page 1 decorative angled banner (Charte Graphique) ---
  drawTopAngledBanner();

  // --- 2. Load entity light logo + Signature & Tampon ---
  const includeStampAndSignature = shouldRenderStampAndSignature(input.kind);
  const entityKey = ctx.entity?.id ?? input.entityId ?? 'group';
  const logoSrc =
    resolveCustomEntityLogoUrl(entityKey, ctx.entity?.logoUrl, 'light') ||
    getBrandLogoPath(entityKey, 'light');
  const [logoData, stampData, signatureData] = await Promise.all([
    loadImageAsDataUrl(logoSrc, { maxWidthPx: 960, maxHeightPx: 300 }),
    includeStampAndSignature
      ? loadImageAsDataUrl(ctx.legal?.stampImageUrl, { maxWidthPx: 1080, maxHeightPx: 680 })
      : Promise.resolve(null),
    includeStampAndSignature
      ? loadImageAsDataUrl(ctx.legal?.signatureImageUrl, { maxWidthPx: 880, maxHeightPx: 380 })
      : Promise.resolve(null),
  ]);

  drawFittedImage(doc, logoData, 14, 15, 58, 17);

  // Top-right bold heading in Poppins ExtraBold
  doc.setTextColor(17, 24, 39);
  doc.setFont(fonts.headingFamily, fonts.headingExtraBoldStyle);
  doc.setFontSize(docTitle.length > 10 ? 17 : 22);
  doc.text(docTitle, 196, 28, { align: 'right' });

  // Official status rubber stamp ("PAYÉ" blue / "EN RETARD" red) on Page 1 opposite DE: block
  const rubberStamp = getInvoiceRubberStampSpec(input.kind, input.invoiceStatus);
  if (rubberStamp) {
    const cx = 166;
    const cy = 49.5;
    const isPaid = rubberStamp.variant === 'paid';
    const outerW = isPaid ? 38 : 50;
    const outerH = 14.2;
    const inset = 1.25;
    const outerR = 2.6;
    const innerR = 1.6;
    const angleDeg = 11;
    const theta = (-angleDeg * Math.PI) / 180;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const buildRotatedRoundedPolygon = (w: number, h: number, r: number): Array<[number, number]> => {
      const hw = w / 2;
      const hh = h / 2;
      const cr = Math.min(r, hw * 0.45, hh * 0.45);
      const localPts: Array<[number, number]> = [];
      const corners: Array<{ ccx: number; ccy: number; start: number; end: number }> = [
        { ccx: hw - cr, ccy: -hh + cr, start: -Math.PI / 2, end: 0 },
        { ccx: hw - cr, ccy: hh - cr, start: 0, end: Math.PI / 2 },
        { ccx: -hw + cr, ccy: hh - cr, start: Math.PI / 2, end: Math.PI },
        { ccx: -hw + cr, ccy: -hh + cr, start: Math.PI, end: (3 * Math.PI) / 2 },
      ];
      const steps = 6;
      for (const c of corners) {
        for (let i = 0; i <= steps; i += 1) {
          const a = c.start + ((c.end - c.start) * i) / steps;
          localPts.push([c.ccx + cr * Math.cos(a), c.ccy + cr * Math.sin(a)]);
        }
      }
      return localPts.map(([lx, ly]) => [
        cx + lx * cosT - ly * sinT,
        cy + lx * sinT + ly * cosT,
      ]);
    };

    const drawPolygon = (pts: Array<[number, number]>, style: 'S' | 'FD' | 'DF') => {
      if (pts.length < 3) return;
      const relLines: Array<[number, number]> = [];
      for (let i = 1; i < pts.length; i += 1) {
        relLines.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
      }
      doc.lines(relLines, pts[0][0], pts[0][1], [1, 1], style, true);
    };

    doc.saveGraphicsState();
    try {
      const GStateCtor = (doc as unknown as { GState?: new (opts: { opacity: number }) => unknown }).GState;
      const setGStateFn = (doc as unknown as { setGState?: (gs: unknown) => void }).setGState;
      if (GStateCtor && setGStateFn) {
        setGStateFn.call(doc, new GStateCtor({ opacity: 0.86 }));
      }
    } catch {
      // Fallback safely if GState is unavailable
    }

    // Soft translucent ink wash + bold outer stamp frame
    const [r, g, b] = rubberStamp.rgb;
    const washR = Math.round(r * 0.05 + 255 * 0.95);
    const washG = Math.round(g * 0.05 + 255 * 0.95);
    const washB = Math.round(b * 0.05 + 255 * 0.95);
    doc.setFillColor(washR, washG, washB);
    doc.setDrawColor(r, g, b);
    doc.setLineWidth(0.95);
    drawPolygon(buildRotatedRoundedPolygon(outerW, outerH, outerR), 'FD');

    // Crisp inner hairline stamp frame
    doc.setLineWidth(0.35);
    drawPolygon(
      buildRotatedRoundedPolygon(outerW - inset * 2, outerH - inset * 2, innerR),
      'S'
    );

    // Centered bold stamped label (rotated local origin without jsPDF unrotated align:center shift)
    const stampFontSize = isPaid ? 20 : 15;
    const stampCharSpace = (isPaid ? 0.18 : 0.12) * stampFontSize * (25.4 / 72);
    doc.setFont(fonts.headingFamily, fonts.headingExtraBoldStyle);
    doc.setFontSize(stampFontSize);
    doc.setTextColor(r, g, b);
    const baseTextW = doc.getTextWidth(rubberStamp.label);
    const totalTextW =
      baseTextW + Math.max(0, rubberStamp.label.length - 1) * stampCharSpace;
    const capHeightMm = 0.709 * stampFontSize * (25.4 / 72);
    const lx = -totalTextW / 2;
    const ly = capHeightMm / 2;
    const tx = cx + lx * cosT - ly * sinT;
    const ty = cy + lx * sinT + ly * cosT;
    doc.text(rubberStamp.label, tx, ty, {
      angle: angleDeg,
      charSpace: stampCharSpace,
    });

    const rubberStampSubLabel = getInvoiceRubberStampSubLabel({
      kind: input.kind,
      invoiceStatus: input.invoiceStatus,
      paymentDate: input.paymentDate ?? ctx.paymentDate,
      dueDate: input.secondaryDate,
      referenceDateIso: input.referenceDateIso,
    });
    if (rubberStampSubLabel) {
      const subFontSize = 8.5;
      const subCharSpace = 0.12 * subFontSize * (25.4 / 72);
      doc.setFont('courier', 'bold');
      doc.setFontSize(subFontSize);
      doc.setTextColor(r, g, b);
      const subBaseW = doc.getTextWidth(rubberStampSubLabel);
      const subTotalW =
        subBaseW + Math.max(0, rubberStampSubLabel.length - 1) * subCharSpace;
      const subLx = -subTotalW / 2;
      const subLy = outerH / 2 + 4.2;
      const subTx = cx + subLx * cosT - subLy * sinT;
      const subTy = cy + subLx * sinT + subLy * cosT;
      doc.text(rubberStampSubLabel, subTx, subTy, {
        angle: angleDeg,
        charSpace: subCharSpace,
      });
    }

    doc.restoreGraphicsState();
  }

  // --- 3. DE: block (Issuer entity details) ---
  let yLeft = 39;
  doc.setFont(fonts.bodyFamily, fonts.bodyBoldStyle);
  doc.setFontSize(8.5);
  doc.setTextColor(17, 24, 39);
  doc.text('DE:', 14, yLeft);
  yLeft += 5.5;

  doc.text((ctx.legal?.legalName || ctx.entity?.name || 'ARENA GROUP').toUpperCase(), 14, yLeft);
  yLeft += 4.2;

  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.setFontSize(8);
  doc.setTextColor(31, 41, 55);
  if (ctx.legal?.address) {
    const addrLines = doc.splitTextToSize(ctx.legal.address, 100);
    doc.text(addrLines, 14, yLeft);
    yLeft += addrLines.length * 4;
  }
  const senderFiscalLines = formatFiscalPairLines(ctx.legal);
  for (const fiscalLine of senderFiscalLines) {
    doc.text(fiscalLine, 14, yLeft);
    yLeft += 4;
  }

  // --- 4. Client block & Document Metadata split ---
  let clientY = Math.max(yLeft + 5, 68);
  const metaStartY = clientY + 3;

  doc.setFont(fonts.bodyFamily, fonts.bodyBoldStyle);
  doc.setFontSize(8.5);
  doc.setTextColor(17, 24, 39);
  doc.text(input.kind === 'quote' ? 'DESTINATAIRE:' : 'FACTURÉ À:', 14, clientY);
  clientY += 5.2;

  doc.text(clientTitle, 14, clientY);
  clientY += 4.2;

  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.setFontSize(8);
  doc.setTextColor(31, 41, 55);

  if (Boolean(formatCompanyRecipientName(ctx.company)) && ctx.contact?.fullName) {
    doc.text(`À l'attention de : ${ctx.contact.fullName}`, 14, clientY);
    clientY += 4;
  }
  const clientAddress = formatInlineAddress(
    ctx.company?.address,
    ctx.company?.city,
    ctx.company?.country
  );
  if (clientAddress) {
    const compAddr = doc.splitTextToSize(clientAddress, 92);
    doc.text(compAddr, 14, clientY);
    clientY += compAddr.length * 4;
  }
  const clientFiscalLines = getDocumentClientFiscalDisplayLines(ctx.company, ctx.contact);
  for (const fiscalLine of clientFiscalLines) {
    doc.text(fiscalLine, 14, clientY);
    clientY += 4;
  }

  const clientPhone = ctx.company?.phone || ctx.contact?.phone || '';
  const clientEmail = ctx.company?.email || ctx.contact?.email || '';
  doc.text(`Téléphone : ${clientPhone}`, 14, clientY);
  clientY += 4;
  doc.text(`Mail : ${clientEmail}`, 14, clientY);
  clientY += 4;

  // Right column: Document No / Date d'émission / Date limite or Valable jusqu'au
  doc.setFontSize(8.5);
  doc.setTextColor(31, 41, 55);
  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.text(input.kind === 'quote' ? 'Devis No :' : 'Facture No :', 115, metaStartY);
  doc.setFont(fonts.bodyFamily, fonts.bodyBoldStyle);
  doc.text(input.documentNumber, 160, metaStartY);

  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.text("Date d'émission :", 115, metaStartY + 7);
  doc.setFont(fonts.bodyFamily, fonts.bodyBoldStyle);
  doc.text(formatDateFr(input.issueDate), 160, metaStartY + 7);

  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.text(
    input.kind === 'quote' ? "Valable jusqu'au :" : 'Date limite de payement :',
    115,
    metaStartY + 14
  );
  doc.setFont(fonts.bodyFamily, fonts.bodyBoldStyle);
  doc.text(formatDateFr(input.secondaryDate), 160, metaStartY + 14);

  // --- 5. Line Items Table with Entity Theme Color & Automatic Multi-Page Break ---
  let tableY = Math.max(clientY + 6, metaStartY + 26);
  if (input.items.length > 0 && tableY + 28 > CONTENT_BOTTOM_LIMIT) {
    tableY = startContinuationPage(true);
  } else {
    tableY = drawTableHeader(tableY);
  }

  doc.setTextColor(17, 24, 39);
  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.setFontSize(8.5);

  const freshContTableCapacity = CONTENT_BOTTOM_LIMIT - (CONTINUATION_TOP_Y + 19);

  for (let idx = 0; idx < input.items.length; idx += 1) {
    const item = input.items[idx];
    const isDiscount = isDiscountLine(item);
    const displayLabel = formatDocumentLineDisplayLabel(item);
    doc.setFont(fonts.bodyFamily, fonts.bodySemiBoldStyle);
    doc.setFontSize(8.5);
    const descLines = doc.splitTextToSize(displayLabel, 76);

    const formattedLines = item.description
      ? parseFormattedDescriptionLines(item.description)
      : [];

    // Pre-compute description height so short/medium items never split awkwardly mid-row
    let estimatedDescHeight = 0;
    if (formattedLines.length > 0) {
      doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
      doc.setFontSize(7.5);
      for (const fLine of formattedLines) {
        if (fLine.kind === 'blank') {
          estimatedDescHeight += 2.2;
          continue;
        }
        const indentX = 43 + (fLine.indentLevel > 0 ? 3 : 0);
        const availableWidth = Math.max(20, 76 - (indentX - 43));
        if (fLine.kind === 'bullet') {
          const bulletGlyph = fLine.bullet || '-';
          const markerWidth = Math.max(2.6, doc.getTextWidth(`${bulletGlyph} `));
          const wrapped = doc.splitTextToSize(
            fLine.content,
            Math.max(18, availableWidth - markerWidth)
          );
          estimatedDescHeight += Math.max(1, wrapped.length) * 3.6;
        } else {
          const wrapped = doc.splitTextToSize(fLine.content, availableWidth);
          estimatedDescHeight += Math.max(1, wrapped.length) * 3.6;
        }
      }
      estimatedDescHeight += 1;
    }

    const labelBlockHeight = descLines.length * 4.5 + 0.5;
    const totalItemHeight = Math.max(10, labelBlockHeight + estimatedDescHeight + 4);
    const canStartMultilineOnCurrentPage =
      formattedLines.length > 0 && tableY + labelBlockHeight + 5.5 <= CONTENT_BOTTOM_LIMIT;

    if (tableY + totalItemHeight > CONTENT_BOTTOM_LIMIT) {
      if (
        (!canStartMultilineOnCurrentPage && totalItemHeight <= freshContTableCapacity) ||
        tableY + labelBlockHeight + 5.5 > CONTENT_BOTTOM_LIMIT
      ) {
        if (idx > 0) {
          const sepY = Math.min(tableY - 1, CONTENT_BOTTOM_LIMIT + 1);
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.25);
          doc.line(14, sepY, 196, sepY);
        }
        tableY = startContinuationPage(true);
      }
    }

    doc.setFontSize(8.5);
    doc.setTextColor(17, 24, 39);
    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    doc.text(String(item.quantity), 27, tableY, { align: 'center' });
    doc.setFont(fonts.bodyFamily, fonts.bodySemiBoldStyle);
    if (isDiscount) {
      doc.setTextColor(173, 115, 0);
    }
    doc.text(descLines, 43, tableY);
    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    if (isDiscount) {
      doc.setTextColor(4, 120, 87);
    } else {
      doc.setTextColor(17, 24, 39);
    }
    doc.text(
      formatSignedDocumentAmount(item.unitPrice, {
        negative: isDiscount,
        includeZeroSign: isDiscount,
      }),
      142,
      tableY,
      {
        align: 'center',
      }
    );
    doc.text(
      formatSignedDocumentAmount(item.lineTotal, {
        negative: isDiscount,
        includeZeroSign: isDiscount,
      }),
      179,
      tableY,
      {
        align: 'center',
      }
    );
    doc.setTextColor(17, 24, 39);

    let descY = tableY + descLines.length * 4.5 + 0.5;
    if (formattedLines.length > 0) {
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      for (const fLine of formattedLines) {
        if (fLine.kind === 'blank') {
          if (descY + 2.2 <= CONTENT_BOTTOM_LIMIT) {
            descY += 2.2;
          }
          continue;
        }
        const indentX = 43 + (fLine.indentLevel > 0 ? 3 : 0);
        const availableWidth = Math.max(20, 76 - (indentX - 43));
        let wrapped: string[];
        let bulletGlyph: string | null = null;
        let markerWidth = 0;

        if (fLine.kind === 'bullet') {
          bulletGlyph = fLine.bullet || '-';
          markerWidth = Math.max(2.6, doc.getTextWidth(`${bulletGlyph} `));
          wrapped = doc.splitTextToSize(
            fLine.content,
            Math.max(18, availableWidth - markerWidth)
          );
        } else {
          wrapped = doc.splitTextToSize(fLine.content, availableWidth);
        }

        const lineCount = Math.max(1, wrapped.length);
        const lastBaselineY = descY + (lineCount - 1) * 3.6;
        const lineStep = lineCount * 3.6;
        if (lastBaselineY + 1.4 > CONTENT_BOTTOM_LIMIT) {
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.25);
          doc.line(14, Math.min(descY + 0.5, CONTENT_BOTTOM_LIMIT), 196, Math.min(descY + 0.5, CONTENT_BOTTOM_LIMIT));
          tableY = startContinuationPage(true);

          doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
          doc.setFontSize(7.5);
          doc.setTextColor(148, 163, 184);
          const suiteLines = doc.splitTextToSize(`${item.label} (suite)`, 76) as string[];
          doc.text(suiteLines, 43, tableY);
          descY = tableY + suiteLines.length * 3.8 + 0.6;
          doc.setFontSize(7.5);
          doc.setTextColor(100, 116, 139);
        }

        if (bulletGlyph) {
          doc.text(bulletGlyph, indentX, descY);
          if (wrapped.length > 0) {
            doc.text(wrapped, indentX + markerWidth, descY);
          }
        } else {
          doc.text(wrapped, indentX, descY);
        }
        descY += lineStep;
      }
      doc.setFontSize(8.5);
      doc.setTextColor(17, 24, 39);
      descY += 1;
    }

    tableY = Math.max(tableY + 10, descY + 4);
  }

  // Bottom border under items (clamped above footer banner)
  const finalBorderY = Math.min(tableY, CONTENT_BOTTOM_LIMIT + 1);
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.35);
  doc.line(14, finalBorderY, 196, finalBorderY);
  tableY = finalBorderY + 6;

  // Check overflow for totals block
  const totalsHeight = (isDeposit || isBalance ? 11.5 : 0) + 11;
  if (tableY + totalsHeight > CONTENT_BOTTOM_LIMIT) {
    tableY = startContinuationPage(false);
  }

  // Subtotal / Deposit / Deducted Deposit breakdown (no TVA)
  if (isDeposit && depositRowLabel) {
    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    doc.setFontSize(8.5);
    doc.setTextColor(55, 65, 81);
    doc.text('TOTAL PRESTATION (100%)', 152, tableY, { align: 'right' });
    doc.text(formatNumberSpacing(input.subtotal), 179, tableY, { align: 'center' });
    tableY += 5.5;
    doc.text(depositRowLabel, 152, tableY, {
      align: 'right',
    });
    doc.text(formatNumberSpacing(input.total), 179, tableY, { align: 'center' });
    tableY += 6;
  } else if (isBalance && depositRowLabel) {
    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    doc.setFontSize(8.5);
    doc.setTextColor(55, 65, 81);
    doc.text('TOTAL PRESTATION (100%)', 152, tableY, { align: 'right' });
    doc.text(formatNumberSpacing(input.subtotal), 179, tableY, { align: 'center' });
    tableY += 5.5;
    doc.text(depositRowLabel, 152, tableY, { align: 'right' });
    doc.text(
      formatSignedDocumentAmount(input.deductedDepositAmount ?? 0, {
        negative: true,
        includeZeroSign: true,
      }),
      179,
      tableY,
      {
        align: 'center',
      }
    );
    tableY += 6;
  }

  doc.setFont(fonts.headingFamily, fonts.headingBoldStyle);
  doc.setFontSize(9.5);
  doc.setTextColor(17, 24, 39);
  doc.text(netLabel, 152, tableY, { align: 'right' });
  doc.text(formatNumberSpacing(input.total), 179, tableY, { align: 'center' });

  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.setFontSize(7.5);
  doc.setTextColor(107, 114, 128);
  doc.text('TVA non applicable', 179, tableY + 4.5, { align: 'center' });

  // --- 6. Amount in words & optional Euro bank buying rate ---
  let wordsY = doc.getNumberOfPages() === 1 ? Math.max(tableY + 18, 178) : tableY + 12;
  const totalWords = formatInvoiceAmountInWords(input.total, input.currency);
  const euroCalc = input.showEuroConversion
    ? computeEuroConversion(input.total, input.euroExchangeRate)
    : null;

  const prefixSentence = `${getDocumentAmountInWordsPrefix(input.kind)}${formatCurrency(
    input.total,
    input.currency
  )} (${totalWords})`;

  const sentence = euroCalc
    ? `${prefixSentence} soit ${euroCalc.formattedEuro}* (${formatInvoiceAmountInWords(
        euroCalc.euroAmount,
        'EUR'
      )}) si payement effectué par virement international.`
    : `${prefixSentence}.`;

  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.setFontSize(8.5);
  const sentenceLines = doc.splitTextToSize(sentence, 182) as string[];
  doc.setFontSize(8);
  const noteLines =
    input.notes && input.notes.trim()
      ? (doc.splitTextToSize(`Notes : ${input.notes.trim()}`, 182) as string[])
      : [];

  const wordsBlockHeight =
    sentenceLines.length * 4.5 +
    3 +
    (euroCalc ? 5.5 : 0) +
    (noteLines.length > 0 ? noteLines.length * 4 + 2 : 0);

  if (wordsY + wordsBlockHeight > CONTENT_BOTTOM_LIMIT) {
    wordsY = startContinuationPage(false);
  }

  doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
  doc.setFontSize(8.5);
  doc.setTextColor(17, 24, 39);
  doc.text(sentenceLines, 14, wordsY);
  wordsY += sentenceLines.length * 4.5 + 3;

  if (euroCalc) {
    const bankLabel = input.euroBankName?.trim() || 'la banque';
    const rateDateLabel = formatLongDateFr(input.euroRateDate || input.issueDate);
    const rateFootnote = `* Cours d'achat de la Banque ${bankLabel} du ${rateDateLabel}, 1€ = ${formatNumberSpacing(
      euroCalc.exchangeRate
    )} Ar`;
    doc.setFontSize(8);
    doc.setTextColor(55, 65, 81);
    doc.text(rateFootnote, 14, wordsY);
    wordsY += 5.5;
  }

  if (noteLines.length > 0) {
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(noteLines, 14, wordsY);
    wordsY += noteLines.length * 4 + 2;
  }

  // --- 7. Bottom section: Payment Conditions + Bank Details (Left) & Stamp/Signature (Right) ---
  const targetBottomBaseline = footerY - 5.5; // 277.5mm, crisp clearance above footer banner

  interface CondLineSpec {
    text: string;
    bold: boolean;
    fontSize: number;
    color: [number, number, number];
    stepAfter: number;
  }

  const condLinesToDraw: CondLineSpec[] = [];
  if (input.kind === 'quote') {
    condLinesToDraw.push({
      text: 'Notes',
      bold: true,
      fontSize: 7.5,
      color: [17, 24, 39],
      stepAfter: 3.4,
    });

    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    doc.setFontSize(6.7);
    const quoteNoteText =
      'Merci de bien vouloir nous envoyer le Bon de Commande correspondant ou nous retourner la proforma signée avec la mention "bon pour accord" pour valider la commande';
    const wrappedQuoteNote = doc.splitTextToSize(quoteNoteText, 182) as string[];
    wrappedQuoteNote.forEach((wLine) => {
      condLinesToDraw.push({
        text: wLine,
        bold: false,
        fontSize: 6.7,
        color: [31, 41, 55],
        stepAfter: 2.9,
      });
    });
  } else {
    condLinesToDraw.push({
      text: 'Conditions et modalités de paiement:',
      bold: true,
      fontSize: 7.5,
      color: [17, 24, 39],
      stepAfter: 3.4,
    });

    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    doc.setFontSize(6.7);
    const paymentTermsLines = (ctx.legal?.paymentTerms || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    for (const term of paymentTermsLines) {
      const prefix = term.startsWith('•') || term.startsWith('-') ? '' : '• ';
      const wrapped = doc.splitTextToSize(`${prefix}${term}`, 118) as string[];
      wrapped.forEach((wLine) => {
        condLinesToDraw.push({
          text: wLine,
          bold: false,
          fontSize: 6.7,
          color: [31, 41, 55],
          stepAfter: 2.9,
        });
      });
    }

    if (ctx.legal?.iban || ctx.legal?.bankName || ctx.legal?.bankAccountHolder) {
      if (condLinesToDraw.length > 0) {
        condLinesToDraw[condLinesToDraw.length - 1].stepAfter += 1.0;
      }
      condLinesToDraw.push({
        text: '• Coordonnées Bancaires:',
        bold: true,
        fontSize: 6.7,
        color: [17, 24, 39],
        stepAfter: 3.0,
      });
      if (ctx.legal.bankAccountHolder) {
        condLinesToDraw.push({
          text: `Titulaire du compte: ${ctx.legal.bankAccountHolder}`,
          bold: false,
          fontSize: 6.7,
          color: [31, 41, 55],
          stepAfter: 2.9,
        });
      }
      if (ctx.legal.bankName) {
        condLinesToDraw.push({
          text: `Banque: ${ctx.legal.bankName}`,
          bold: false,
          fontSize: 6.7,
          color: [31, 41, 55],
          stepAfter: 2.9,
        });
      }
      if (ctx.legal.bankAddress) {
        const bankAddrLines = doc.splitTextToSize(`Adresse: ${ctx.legal.bankAddress}`, 118) as string[];
        bankAddrLines.forEach((bLine) => {
          condLinesToDraw.push({
            text: bLine,
            bold: false,
            fontSize: 6.7,
            color: [31, 41, 55],
            stepAfter: 2.9,
          });
        });
      }
      if (ctx.legal.iban) {
        condLinesToDraw.push({
          text: `IBAN: ${ctx.legal.iban}`,
          bold: false,
          fontSize: 6.7,
          color: [31, 41, 55],
          stepAfter: 2.9,
        });
      }
      if (ctx.legal.bic) {
        condLinesToDraw.push({
          text: `BIC: ${ctx.legal.bic}`,
          bold: false,
          fontSize: 6.7,
          color: [31, 41, 55],
          stepAfter: 2.9,
        });
      }
    }

    const chequeOrder = ctx.legal?.chequePayableTo?.trim();
    const mvolaNum = ctx.legal?.mvolaNumber?.trim();
    const orangeNum = ctx.legal?.orangeMoneyNumber?.trim();
    if (chequeOrder || mvolaNum || orangeNum) {
      if (condLinesToDraw.length > 0) {
        condLinesToDraw[condLinesToDraw.length - 1].stepAfter += 1.0;
      }
      condLinesToDraw.push({
        text: '• Chèque & Mobile Money:',
        bold: true,
        fontSize: 6.7,
        color: [17, 24, 39],
        stepAfter: 3.0,
      });
      if (chequeOrder) {
        const chequeLines = doc.splitTextToSize(`Chèque à l'ordre de: ${chequeOrder}`, 118) as string[];
        chequeLines.forEach((cLine) => {
          condLinesToDraw.push({
            text: cLine,
            bold: false,
            fontSize: 6.7,
            color: [31, 41, 55],
            stepAfter: 2.9,
          });
        });
      }
      if (mvolaNum) {
        const mvolaLines = doc.splitTextToSize(`MVola : ${mvolaNum}`, 118) as string[];
        mvolaLines.forEach((mLine) => {
          condLinesToDraw.push({
            text: mLine,
            bold: false,
            fontSize: 6.7,
            color: [31, 41, 55],
            stepAfter: 2.9,
          });
        });
      }
      if (orangeNum) {
        const omLines = doc.splitTextToSize(`Orange Money : ${orangeNum}`, 118) as string[];
        omLines.forEach((oLine) => {
          condLinesToDraw.push({
            text: oLine,
            bold: false,
            fontSize: 6.7,
            color: [31, 41, 55],
            stepAfter: 2.9,
          });
        });
      }
    }
  }

  const baselineSpan = condLinesToDraw
    .slice(0, -1)
    .reduce((sum, item) => sum + item.stepAfter, 0);

  const bottomY = targetBottomBaseline - baselineSpan;
  const footerBlockTopY = includeStampAndSignature ? Math.min(bottomY, footerY - 46) : bottomY;

  let pageAddedForFooter = false;
  if (wordsY + 6 > footerBlockTopY) {
    startContinuationPage(false);
    pageAddedForFooter = true;
  }

  let condY = bottomY;
  for (const line of condLinesToDraw) {
    doc.setFont(fonts.bodyFamily, line.bold ? fonts.bodyBoldStyle : fonts.bodyNormalStyle);
    doc.setFontSize(line.fontSize);
    doc.setTextColor(...line.color);
    doc.text(line.text, 14, condY);
    condY += line.stepAfter;
  }

  // Right side: Tampon + Signature bottom-aligned beside conditions above footer (factures uniquement)
  if (includeStampAndSignature) {
    const effectiveWordsY = pageAddedForFooter ? CONTINUATION_TOP_Y + 3 : wordsY;
    const sigBoxY = Math.max(effectiveWordsY + 4, footerY - 46);
    const stampMaxH = Math.max(28, footerY - 4 - sigBoxY);
    if (stampData) {
      drawFittedImage(doc, stampData, 128, sigBoxY, 68, stampMaxH, true);
    }
    if (signatureData) {
      const sigMaxH = Math.min(24, stampMaxH * 0.6);
      const sigTopY = sigBoxY + Math.max(10, stampMaxH - sigMaxH);
      drawFittedImage(doc, signatureData, 134, sigTopY, 56, sigMaxH, true);
    }
  }

  // --- 8. Bottom angled footer banner on EVERY page + 'page X sur Y' at bottom right when > 1 page ---
  const totalPages = doc.getNumberOfPages();
  const contactPhone = ctx.legal?.phone || '—';
  const contactEmail = ctx.legal?.email || '—';
  const [rightTextR, rightTextG, rightTextB] = getFooterRightTextRgb(theme.secondaryRgb);

  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    doc.setPage(pageNum);

    doc.setFillColor(...theme.secondaryRgb);
    doc.triangle(122, footerY, 210, footerY, 210, 297, 'F');
    doc.triangle(122, footerY, 110, 297, 210, 297, 'F');

    doc.setFillColor(...theme.primaryRgb);
    doc.triangle(0, footerY, 134, footerY, 122, 297, 'F');
    doc.triangle(0, footerY, 0, 297, 122, 297, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont(fonts.bodyFamily, fonts.bodyNormalStyle);
    doc.setFontSize(8.5);
    doc.text(`Tél : ${contactPhone}`, 14, 291.5);
    const phoneWidth = doc.getTextWidth(`Tél : ${contactPhone}`);
    const emailX = Math.max(62, 14 + phoneWidth + 6);
    doc.text(`Email : ${contactEmail}`, emailX, 291.5);

    const pageLabel = formatPageNumberLabel(pageNum, totalPages);
    if (pageLabel) {
      doc.setTextColor(rightTextR, rightTextG, rightTextB);
      doc.setFont(fonts.bodyFamily, fonts.bodySemiBoldStyle);
      doc.setFontSize(8.5);
      doc.text(pageLabel, 196, 291.5, { align: 'right' });
    }
  }

  return { doc, fontsEmbedded: fonts.fontsEmbedded };
}

export async function exportQuotePdf(
  quote: Quote,
  items: QuoteItem[],
  ctx: PdfDocContext
): Promise<string> {
  const { doc } = await buildArenaA4Pdf(
    {
      kind: 'quote',
      documentNumber: quote.quoteNumber,
      entityId: quote.entityId,
      issueDate: quote.issueDate,
      secondaryDate: quote.validUntil,
      currency: quote.currency,
      subtotal: quote.subtotal,
      total: quote.total,
      showEuroConversion: quote.showEuroConversion,
      euroExchangeRate: quote.euroExchangeRate,
      euroBankName: quote.euroBankName,
      euroRateDate: quote.euroRateDate,
      notes: quote.notes,
      items,
    },
    ctx
  );

  const filename = `${quote.quoteNumber}.pdf`;
  doc.save(filename);
  return filename;
}

export async function exportInvoicePdf(
  invoice: Invoice,
  items: InvoiceItem[],
  ctx: PdfDocContext
): Promise<string> {
  const effectiveStatus = resolveInvoiceStatus(invoice, new Date().toISOString());
  const { doc } = await buildArenaA4Pdf(
    {
      kind: 'invoice',
      documentNumber: invoice.invoiceNumber,
      entityId: invoice.entityId,
      issueDate: invoice.issueDate,
      secondaryDate: invoice.dueDate,
      currency: invoice.currency,
      subtotal: invoice.subtotal,
      total: invoice.total,
      invoiceType: invoice.invoiceType,
      invoiceStatus: effectiveStatus,
      paymentDate: ctx.paymentDate,
      depositPercentage: invoice.depositPercentage,
      deductedDepositAmount: invoice.deductedDepositAmount,
      showEuroConversion: invoice.showEuroConversion,
      euroExchangeRate: invoice.euroExchangeRate,
      euroBankName: invoice.euroBankName,
      euroRateDate: invoice.euroRateDate,
      notes: invoice.notes,
      items,
    },
    ctx
  );

  const filename = `${invoice.invoiceNumber}.pdf`;
  doc.save(filename);
  return filename;
}
