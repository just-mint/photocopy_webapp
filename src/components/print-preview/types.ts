import type {
  ColorMode,
  CoverType,
  FinishingType,
  PagesPerSide,
  PaperSize,
  PrintJobKind,
  SidesMode,
} from "@/domain/types";

export interface PrintPreviewSpec {
  jobKind: PrintJobKind | "sample";
  paperSize: PaperSize;
  paperOrientation?: "portrait" | "landscape";
  paperOrientationAuto?: boolean;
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
