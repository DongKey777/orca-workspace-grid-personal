export const gridPdfAssets: Record<string, Record<string, string>>;
export const gridPdfWorker: string;
export class PDFWorker {
  static create(options: { port: Worker }): PDFWorker;
  readonly destroyed: boolean;
  destroy(): void;
}
type PdfDocument = { numPages: number };
export function getDocument(options: {
  data: Uint8Array;
  worker: PDFWorker;
  maxImageSize: number;
  enableXfa: false;
  useWorkerFetch: false;
  BinaryDataFactory: new () => {
    fetch(options: { kind: string; filename: string }): Promise<Uint8Array>;
  };
}): {
  promise: Promise<PdfDocument>;
  destroy(): Promise<void>;
};
type Notice = {
  scale?: number;
  pageNumber?: number;
  matchesCount?: { current: number; total: number };
  error?: unknown;
};
export class EventBus {
  on(type: string, handler: (ev: Notice) => void): void;
  dispatch(type: string, fields: Record<string, unknown>): void;
}
export class PDFLinkService {
  constructor(options: { eventBus: EventBus });
  setViewer(viewer: PDFViewer): void;
  setDocument(doc: PdfDocument | null): void;
}
export class PDFFindController {
  constructor(options: { linkService: PDFLinkService; eventBus: EventBus });
  setDocument(doc: PdfDocument | null): void;
}
export class PDFViewer {
  constructor(options: {
    container: HTMLDivElement;
    viewer: HTMLDivElement;
    eventBus: EventBus;
    linkService: PDFLinkService;
    findController: PDFFindController;
    abortSignal: AbortSignal;
    removePageBorders: true;
    annotationMode: 0;
    textLayerMode: 1;
    maxCanvasPixels: number;
  });
  currentScale: number;
  currentScaleValue: string;
  currentPageNumber: number;
  setDocument(doc: PdfDocument | null): void;
  update(): void;
}
