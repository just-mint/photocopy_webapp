import type {
  ColorMode,
  CoverType,
  FinishingType,
  PagesPerSide,
  PaperOrientation,
  PaperSize,
  PrintJobKind,
  SidesMode,
} from "@/domain/types";

export interface PrintPreviewSpec {
  jobKind: PrintJobKind | "sample";
  paperSize: PaperSize;
  paperOrientation?: PaperOrientation;
  colorMode: ColorMode;
  sides: SidesMode;
  pagesPerSide: PagesPerSide;
  coverType: CoverType;
  finishing: FinishingType;
  physicalSheets: number;
  copies: number;
  titleLabel: string;
  pdfFile?: File | null;
  imageFiles?: File[];
  selectedPages?: number[];
  pdfLoadError?: boolean;
}
