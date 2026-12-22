export type OrderStatus =
  | "queued"
  | "awaiting_deposit"
  | "printing"
  | "ready"
  | "picked_up"
  | "cancelled";

export type OrderChannel = "direct" | "remote";

export type PaymentMethod = "none" | "cash" | "vietqr";

export type PrintJobKind = "pdf" | "office" | "image_bundle";

export type ColorMode = "bw" | "color";

export type SidesMode = "simplex" | "duplex";

export type PaperSize = "A4" | "A3" | "A5";

export type PaperOrientation = "auto" | "portrait" | "landscape";

export type CoverType =
  | "none"
  | "clear_plastic"
  | "colored_cardstock"
  | "thick_cardstock";

export type FinishingType =
  | "none"
  | "staple"
  | "tape_bind"
  | "spiral_bind"
  | "laminate";

export type PagesPerSide = 1 | 2;

export interface PrintJobSpec {
  jobKind: PrintJobKind;
  detectedPages: number | null;
  copies: number;
  colorMode: ColorMode;
  sides: SidesMode;
  paperSize: PaperSize;
  paperOrientation?: PaperOrientation;
  coverType: CoverType;
  pageRange: string;
  pagesPerSide: PagesPerSide;
  finishing: FinishingType;
  bindingGutter?: boolean;
}

export type SupportSenderRole = "customer" | "counter";

export type BugReportStatus = "open" | "in_progress" | "resolved";

export type PrinterCapability = "bw" | "color";

export type DuplexEdge = "long" | "short";

export type PrintDispatchKind = "order" | "test";

export type PrintDispatchStatus =
  | "pending"
  | "printing"
  | "completed"
  | "failed"
  | "unknown"
  | "cancelled";
