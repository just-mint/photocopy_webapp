"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  ImagePlus,
  Images,
  Lightbulb,
  Loader2,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import { QuoteBreakdown } from "./QuoteBreakdown";
import { useRouter } from "next/navigation";
import { PDFDocument } from "pdf-lib";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ACCEPTED_FILE_INPUT,
  MAX_FILES_PER_IMAGE_JOB,
  MAX_FILE_SIZE_BYTES,
  MAX_PRINT_JOBS_PER_ORDER,
  classifyFile,
  normalizeVietnamPhone,
} from "@/domain/files";
import { inspectOfficeBuffer } from "@/domain/office-metadata";
import {
  evaluatePreflight,
  type DocumentPreflightReport,
} from "@/domain/preflight";
import {
  COVER_LABELS,
  FINISHING_LABELS,
  formatBytes,
} from "@/domain/labels";
import {
  calculateOrderQuote,
  formatVnd,
  parsePageRange,
  resolvePageRangePages,
  type PricingRulesConfig,
} from "@/domain/pricing";
import type {
  ColorMode,
  CoverType,
  FinishingType,
  OrderChannel,
  PagesPerSide,
  PaperOrientation,
  PaperSize,
  PrintJobKind,
  SidesMode,
} from "@/domain/types";
import { PrintBookletPreview } from "./print-preview/PrintBookletPreview";
import {
  detectImageOrientationInBrowser,
  resolvePreviewOrientation,
  type DetectedPageOrientation,
} from "./print-preview/orientation";
import {
  readPdfPageOrientationsInBrowser,
  scanPdfPreflightInBrowser,
} from "./print-preview/pdf-preflight";
import type { PrintPreviewSpec } from "./print-preview/types";

interface DraftJob {
  localId: string;
  jobKind: PrintJobKind;
  files: File[];
  detectedPages: number | null;
  manualPages: string;
  pageCountStatus: "ready" | "counting" | "unknown";
  copies: number;
  colorMode: ColorMode;
  sides: SidesMode;
  paperSize: PaperSize;
  paperOrientation: PaperOrientation;
  coverType: CoverType;
  pageRange: string;
  pagesPerSide: PagesPerSide;
  finishing: FinishingType;
  bindingGutter: boolean;
  customerNote: string;
  showAdvanced: boolean;
  pdfLoadError?: boolean;
  preflightStatus: "idle" | "scanning" | "ready" | "unavailable";
  preflightReport: DocumentPreflightReport | null;
  imageOrientations?: Array<DetectedPageOrientation | null>;
  extraPdfOrientations?: Record<number, "portrait" | "landscape">;
  dismissedSuggestionIds: string[];
  convertedPdfFile?: File | null;
  convertingToPdf?: boolean;
}

interface OrderUploadFormProps {
  pricingRules: PricingRulesConfig;
  depositThresholdVnd: number;
  roundingUnitVnd: number;
  orderChannel?: OrderChannel;
  officeConverterEnabled?: boolean;
  initialCustomerName?: string;
  initialCustomerPhone?: string;
  sidebarExtras?: ReactNode;
}

function makeDefaultJob(
  jobKind: PrintJobKind,
  files: File[],
  detectedPages: number | null,
  pageCountStatus: DraftJob["pageCountStatus"],
): DraftJob {
  return {
    localId: crypto.randomUUID(),
    jobKind,
    files,
    detectedPages,
    manualPages: "",
    pageCountStatus,
    copies: 1,
    colorMode: "bw",
    sides: "duplex",
    paperSize: "A4",
    paperOrientation: "auto",
    coverType: "none",
    pageRange: "all",
    pagesPerSide: 1,
    finishing: "none",
    bindingGutter: false,
    customerNote: "",
    showAdvanced: false,
    preflightStatus: "idle",
    preflightReport: null,
    dismissedSuggestionIds: [],
  };
}

function uploadWithProgress(
  url: string,
  file: File,
  contentType: string,
  onProgress: (loadedBytes: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(file.size);
        resolve();
      } else {
        reject(new Error(`Tải tệp "${file.name}" thất bại (HTTP ${xhr.status}).`));
      }
    };
    xhr.onerror = () => {
      reject(new Error(`Lỗi mạng khi tải tệp "${file.name}".`));
    };
    xhr.send(file);
  });
}

function SegmentedOption<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex border-2 border-[#291B16] bg-[#F2E3C5] p-0.5">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`flex-1 select-none px-2.5 py-1.5 text-xs transition-colors ${
              active
                ? "bg-[#176347] font-bold text-white"
                : "font-medium text-[#291B16] hover:bg-[#FFF3D9]"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function OrderUploadForm({
  pricingRules,
  depositThresholdVnd,
  roundingUnitVnd,
  orderChannel = "direct",
  officeConverterEnabled = false,
  initialCustomerName = "",
  initialCustomerPhone = "",
  sidebarExtras,
}: OrderUploadFormProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const pendingOrder = useRef<{ signature: string; body: string } | null>(null);
  const generalInputRef = useRef<HTMLInputElement>(null);
  const imageBundleInputRef = useRef<HTMLInputElement>(null);
  const preflightAbortMapRef = useRef<Map<string, AbortController>>(new Map());

  const [jobs, setJobs] = useState<DraftJob[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [customerName, setCustomerName] = useState(initialCustomerName);
  const [customerPhone, setCustomerPhone] = useState(initialCustomerPhone);
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgressPct, setUploadProgressPct] = useState<number>(0);

  useEffect(() => {
    const abortMap = preflightAbortMapRef.current;
    return () => {
      for (const controller of abortMap.values()) {
        controller.abort();
      }
      abortMap.clear();
    };
  }, []);

  async function detectPdfFallbackPageCount(file: File): Promise<number | null> {
    // Fallback only for smaller files to avoid freezing main thread on huge PDFs
    if (file.size >= 15 * 1024 * 1024) {
      return null;
    }
    try {
      const buf = await file.arrayBuffer();
      const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
      return doc.getPageCount();
    } catch {
      return null;
    }
  }

  async function processIncomingFiles(
    selected: File[],
    forceSingleImageBundle: boolean,
  ) {
    if (selected.length === 0) return;

    setFileError(null);
    setSubmitError(null);

    const validated: Array<{ file: File; jobKind: PrintJobKind }> = [];
    for (const file of selected) {
      if (file.size <= 0) {
        setFileError(`Tệp "${file.name}" rỗng và không thể tải lên.`);
        return;
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        setFileError(`Tệp "${file.name}" vượt quá giới hạn 100 MB.`);
        return;
      }
      const classified = classifyFile(file.name);
      if (!classified.allowed) {
        setFileError(classified.error);
        return;
      }
      if (forceSingleImageBundle && classified.jobKind !== "image_bundle") {
        setFileError("Mục gộp ảnh chỉ nhận định dạng JPG, PNG, WEBP hoặc HEIC.");
        return;
      }
      validated.push({ file, jobKind: classified.jobKind });
    }

    const docEntries = validated.filter((v) => v.jobKind !== "image_bundle");
    const imageEntries = validated.filter((v) => v.jobKind === "image_bundle");

    if (imageEntries.length > MAX_FILES_PER_IMAGE_JOB) {
      setFileError(
        `Mỗi mục gộp ảnh chỉ nhận tối đa ${MAX_FILES_PER_IMAGE_JOB} ảnh.`,
      );
      return;
    }

    const newJobsCount =
      docEntries.length + (imageEntries.length > 0 ? 1 : 0);
    if (jobs.length + newJobsCount > MAX_PRINT_JOBS_PER_ORDER) {
      setFileError(
        `Mỗi đơn chỉ tối đa ${MAX_PRINT_JOBS_PER_ORDER} mục in.`,
      );
      return;
    }

    const addedJobs: DraftJob[] = [];

    for (const entry of docEntries) {
      if (entry.jobKind === "pdf") {
        const draft = makeDefaultJob("pdf", [entry.file], null, "counting");
        draft.preflightStatus = "scanning";
        addedJobs.push(draft);

        const controller = new AbortController();
        preflightAbortMapRef.current.set(draft.localId, controller);
        let knownCount: number | null = null;

        void scanPdfPreflightInBrowser(entry.file, {
          signal: controller.signal,
          onPageCount: (count) => {
            knownCount = count;
            setJobs((prev) =>
              prev.map((j) =>
                j.localId === draft.localId
                  ? {
                      ...j,
                      detectedPages: count,
                      pageCountStatus: "ready",
                      pdfLoadError: false,
                    }
                  : j,
              ),
            );
          },
        })
          .then((report) => {
            preflightAbortMapRef.current.delete(draft.localId);
            setJobs((prev) =>
              prev.map((j) =>
                j.localId === draft.localId
                  ? {
                      ...j,
                      detectedPages: report.totalPages,
                      pageCountStatus: "ready",
                      pdfLoadError: false,
                      preflightStatus: "ready",
                      preflightReport: report,
                    }
                  : j,
              ),
            );
          })
          .catch(async (err) => {
            preflightAbortMapRef.current.delete(draft.localId);
            if (
              controller.signal.aborted ||
              (err instanceof DOMException && err.name === "AbortError")
            ) {
              return;
            }
            const fallbackCount =
              knownCount ?? (await detectPdfFallbackPageCount(entry.file));
            setJobs((prev) =>
              prev.map((j) =>
                j.localId === draft.localId
                  ? {
                      ...j,
                      detectedPages: fallbackCount,
                      pageCountStatus: fallbackCount ? "ready" : "unknown",
                      pdfLoadError: fallbackCount === null,
                      preflightStatus: "unavailable",
                    }
                  : j,
              ),
            );
          });
      } else {
        const draft = makeDefaultJob("office", [entry.file], null, "counting");
        draft.preflightStatus = "scanning";
        const canPreviewConvert =
          officeConverterEnabled && entry.file.size <= 4 * 1024 * 1024;
        if (canPreviewConvert) {
          draft.convertingToPdf = true;
        }
        addedJobs.push(draft);

        const controller = new AbortController();
        preflightAbortMapRef.current.set(draft.localId, controller);

        void (async () => {
          try {
            const buf = await entry.file.arrayBuffer();
            const res = await inspectOfficeBuffer(
              new Uint8Array(buf),
              entry.file.name,
            );
            if (controller.signal.aborted) return;

            setJobs((prev) =>
              prev.map((j) =>
                j.localId === draft.localId
                  ? {
                      ...j,
                      detectedPages: j.detectedPages ?? res.pageCount,
                      pageCountStatus:
                        (j.detectedPages ?? res.pageCount) !== null
                          ? "ready"
                          : "unknown",
                      preflightStatus: j.convertedPdfFile
                        ? j.preflightStatus
                        : res.pageCount !== null || res.isSlideDeck
                          ? "ready"
                          : "idle",
                      preflightReport:
                        j.convertedPdfFile && j.preflightReport
                          ? j.preflightReport
                          : {
                              kind: "office",
                              ext: res.ext,
                              pageCount: res.pageCount,
                              isSlideDeck: res.isSlideDeck,
                              orientation: res.orientation,
                              unitLabel: res.unitLabel,
                            },
                    }
                  : j,
              ),
            );

            if (!canPreviewConvert) {
              preflightAbortMapRef.current.delete(draft.localId);
              return;
            }

            const previewRes = await fetch("/api/office/preview-pdf", {
              method: "POST",
              headers: {
                "Content-Type": "application/octet-stream",
                "X-Filename": encodeURIComponent(entry.file.name),
              },
              body: entry.file,
              signal: controller.signal,
            });
            if (!previewRes.ok || controller.signal.aborted) {
              setJobs((prev) =>
                prev.map((j) =>
                  j.localId === draft.localId
                    ? { ...j, convertingToPdf: false }
                    : j,
                ),
              );
              return;
            }

            const pdfBlob = await previewRes.blob();
            if (controller.signal.aborted) return;
            const convertedFile = new File(
              [pdfBlob],
              `${entry.file.name}.pdf`,
              { type: "application/pdf" },
            );
            const headerPages = Number(previewRes.headers.get("x-page-count"));
            const exactPages =
              Number.isInteger(headerPages) && headerPages > 0
                ? headerPages
                : null;

            setJobs((prev) =>
              prev.map((j) =>
                j.localId === draft.localId
                  ? {
                      ...j,
                      convertedPdfFile: convertedFile,
                      convertingToPdf: false,
                      detectedPages: exactPages ?? j.detectedPages,
                      pageCountStatus:
                        (exactPages ?? j.detectedPages) !== null
                          ? "ready"
                          : j.pageCountStatus,
                      preflightStatus: "scanning",
                    }
                  : j,
              ),
            );

            const pdfReport = await scanPdfPreflightInBrowser(convertedFile, {
              signal: controller.signal,
              onPageCount: (count) => {
                setJobs((prev) =>
                  prev.map((j) =>
                    j.localId === draft.localId
                      ? {
                          ...j,
                          detectedPages: count,
                          pageCountStatus: "ready",
                        }
                      : j,
                  ),
                );
              },
            });
            if (controller.signal.aborted) return;

            setJobs((prev) =>
              prev.map((j) =>
                j.localId === draft.localId
                  ? {
                      ...j,
                      detectedPages: pdfReport.totalPages,
                      pageCountStatus: "ready",
                      preflightStatus: "ready",
                      preflightReport: pdfReport,
                    }
                  : j,
              ),
            );
          } catch {
            if (controller.signal.aborted) return;
            setJobs((prev) =>
              prev.map((j) =>
                j.localId === draft.localId
                  ? {
                      ...j,
                      convertingToPdf: false,
                      pageCountStatus:
                        j.detectedPages !== null ? "ready" : "unknown",
                      preflightStatus: j.preflightReport
                        ? "ready"
                        : "unavailable",
                    }
                  : j,
              ),
            );
          } finally {
            preflightAbortMapRef.current.delete(draft.localId);
          }
        })();
      }
    }

    if (imageEntries.length > 0) {
      const files = imageEntries.map((e) => e.file);
      const imageDraft = makeDefaultJob(
        "image_bundle",
        files,
        files.length,
        "ready",
      );
      addedJobs.push(imageDraft);

      void Promise.all(
        files.map(async (file) => [
          file,
          await detectImageOrientationInBrowser(file),
        ] as const),
      ).then((pairs) => {
        const map = new Map<File, DetectedPageOrientation | null>(pairs);
        setJobs((prev) =>
          prev.map((j) =>
            j.localId === imageDraft.localId
              ? {
                  ...j,
                  imageOrientations: j.files.map((f) => map.get(f) ?? null),
                }
              : j,
          ),
        );
      });
    }

    setJobs((prev) => [...prev, ...addedJobs]);
    if (addedJobs[0]) {
      setActiveJobId(addedJobs[0].localId);
    }
  }

  function handleFilesSelected(
    event: ChangeEvent<HTMLInputElement>,
    forceSingleImageBundle: boolean,
  ) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    void processIncomingFiles(selected, forceSingleImageBundle);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(event.dataTransfer.files ?? []);
    void processIncomingFiles(dropped, false);
  }

  function updateJob(localId: string, patch: Partial<DraftJob>) {
    setActiveJobId(localId);
    setJobs((prev) =>
      prev.map((job) => (job.localId === localId ? { ...job, ...patch } : job)),
    );
  }

  function removeJob(localId: string) {
    const controller = preflightAbortMapRef.current.get(localId);
    if (controller) {
      controller.abort();
      preflightAbortMapRef.current.delete(localId);
    }
    setJobs((prev) => {
      const next = prev.filter((job) => job.localId !== localId);
      if (activeJobId === localId) {
        setActiveJobId(next[0]?.localId ?? null);
      }
      return next;
    });
  }

  function moveImageInJob(localId: string, index: number, delta: -1 | 1) {
    setActiveJobId(localId);
    setJobs((prev) =>
      prev.map((job) => {
        if (job.localId !== localId) return job;
        const nextIndex = index + delta;
        if (nextIndex < 0 || nextIndex >= job.files.length) return job;
        const copy = [...job.files];
        const [item] = copy.splice(index, 1);
        copy.splice(nextIndex, 0, item);
        let nextOrientations = job.imageOrientations;
        if (nextOrientations && nextOrientations.length === job.files.length) {
          const oriCopy = [...nextOrientations];
          const [oriItem] = oriCopy.splice(index, 1);
          oriCopy.splice(nextIndex, 0, oriItem);
          nextOrientations = oriCopy;
        }
        return { ...job, files: copy, imageOrientations: nextOrientations };
      }),
    );
  }

  function removeImageFromJob(localId: string, index: number) {
    setJobs((prev) =>
      prev
        .map((job) => {
          if (job.localId !== localId) return job;
          const copy = job.files.filter((_, i) => i !== index);
          const nextOrientations =
            job.imageOrientations &&
            job.imageOrientations.length === job.files.length
              ? job.imageOrientations.filter((_, i) => i !== index)
              : job.imageOrientations;
          return {
            ...job,
            files: copy,
            imageOrientations: nextOrientations,
            detectedPages: copy.length,
          };
        })
        .filter((job) => job.files.length > 0),
    );
  }

  const jobValidations = useMemo(() => {
    return jobs.map((job) => {
      const effectivePages =
        job.detectedPages ??
        (job.manualPages.trim() && /^\d+$/.test(job.manualPages.trim())
          ? Number(job.manualPages.trim())
          : null);
      if (effectivePages !== null) {
        const rangeRes = parsePageRange(job.pageRange, effectivePages);
        if (!rangeRes.valid) {
          return { effectivePages, rangeError: rangeRes.error };
        }
      }
      return { effectivePages, rangeError: null as string | null };
    });
  }, [jobs]);

  const quoteResult = useMemo(() => {
    if (jobs.length === 0) return null;
    try {
      const specs = jobs.map((job, idx) => ({
        jobKind: job.jobKind,
        detectedPages: jobValidations[idx].effectivePages,
        copies: job.copies,
        colorMode: job.colorMode,
        sides: job.sides,
        paperSize: job.paperSize,
        paperOrientation: job.paperOrientation,
        coverType: job.coverType,
        pageRange: jobValidations[idx].rangeError ? "all" : job.pageRange,
        pagesPerSide: job.pagesPerSide,
        finishing: job.finishing,
      }));
      return calculateOrderQuote(specs, pricingRules, {
        roundingUnitVnd,
        depositThresholdVnd,
      });
    } catch {
      return null;
    }
  }, [jobs, jobValidations, pricingRules, roundingUnitVnd, depositThresholdVnd]);

  const jobPreflights = useMemo(() => {
    return jobs.map((job, idx) => {
      if (job.preflightStatus !== "ready" || !job.preflightReport) {
        return null;
      }
      const evaluation = evaluatePreflight(
        job.preflightReport,
        {
          jobKind: job.jobKind,
          detectedPages:
            jobValidations[idx]?.effectivePages ?? job.detectedPages,
          pageRange: jobValidations[idx]?.rangeError ? "all" : job.pageRange,
          copies: job.copies,
          colorMode: job.colorMode,
          sides: job.sides,
          paperSize: job.paperSize,
          coverType: job.coverType,
          pagesPerSide: job.pagesPerSide,
          finishing: job.finishing,
          bindingGutter: job.bindingGutter,
          customerNote: job.customerNote,
        },
        pricingRules,
      );
      const dismissed = new Set(job.dismissedSuggestionIds);
      return {
        summaryText: evaluation.summaryText,
        suggestions: evaluation.suggestions.filter((s) => !dismissed.has(s.id)),
      };
    });
  }, [jobs, jobValidations, pricingRules]);

  const activeJobIndex = useMemo(() => {
    if (jobs.length === 0) return -1;
    const idx = jobs.findIndex((j) => j.localId === activeJobId);
    return idx >= 0 ? idx : 0;
  }, [jobs, activeJobId]);

  const activeJob = activeJobIndex >= 0 ? jobs[activeJobIndex] : null;
  const activeValidation =
    activeJobIndex >= 0 ? jobValidations[activeJobIndex] : null;
  const activeJobQuote =
    activeJobIndex >= 0 ? quoteResult?.jobQuotes[activeJobIndex] : null;

  const activeSelectedPages = useMemo(() => {
    if (!activeJob) return undefined;
    if (activeJob.jobKind === "image_bundle") {
      const totalImgs = Math.max(1, activeJob.files.length);
      return resolvePageRangePages(
        activeValidation?.rangeError ? "all" : activeJob.pageRange,
        totalImgs,
      );
    }
    if (activeValidation?.effectivePages && activeValidation.effectivePages > 0) {
      return resolvePageRangePages(
        activeValidation.rangeError ? "all" : activeJob.pageRange,
        activeValidation.effectivePages,
      );
    }
    return undefined;
  }, [activeJob, activeValidation]);

  const activePdfFile = activeJob
    ? (activeJob.convertedPdfFile ??
      (activeJob.jobKind === "pdf" ? (activeJob.files[0] ?? null) : null))
    : null;
  const activeSelectedKey = (activeSelectedPages ?? []).join(",");

  useEffect(() => {
    if (
      !activeJob ||
      !activePdfFile ||
      activeJob.paperOrientation !== "auto" ||
      !activeSelectedPages ||
      activeSelectedPages.length === 0
    ) {
      return;
    }

    const scannedLimit =
      activeJob.preflightReport?.kind === "pdf"
        ? activeJob.preflightReport.scannedPages
        : activeJob.preflightStatus === "scanning"
          ? 100
          : 0;
    const knownExtra = activeJob.extraPdfOrientations ?? {};
    const missing = activeSelectedPages.filter(
      (pageNum) => pageNum > scannedLimit && !(pageNum in knownExtra),
    );
    if (missing.length === 0) return;

    const controller = new AbortController();
    const targetJobId = activeJob.localId;
    void readPdfPageOrientationsInBrowser(
      activePdfFile,
      missing,
      controller.signal,
    ).then((found) => {
      if (controller.signal.aborted || Object.keys(found).length === 0) return;
      setJobs((prev) =>
        prev.map((j) =>
          j.localId === targetJobId
            ? {
                ...j,
                extraPdfOrientations: {
                  ...(j.extraPdfOrientations ?? {}),
                  ...found,
                },
              }
            : j,
        ),
      );
    });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeJob?.localId,
    activeJob?.paperOrientation,
    activeJob?.preflightStatus,
    activePdfFile,
    activeSelectedKey,
  ]);

  const activePreviewSpec: PrintPreviewSpec = useMemo(() => {
    if (!activeJob || activeJobIndex < 0) {
      return {
        jobKind: "sample",
        paperSize: "A4",
        paperOrientation: "portrait",
        colorMode: "bw",
        sides: "duplex",
        pagesPerSide: 1,
        coverType: "none",
        finishing: "none",
        physicalSheets: 8,
        copies: 1,
        titleLabel: "Tài liệu mẫu A4",
      };
    }

    const physicalSheets =
      activeJobQuote?.physicalSheetsPerCopy &&
      activeJobQuote.physicalSheetsPerCopy > 0
        ? activeJobQuote.physicalSheetsPerCopy
        : 6;
    const titleLabel =
      activeJob.jobKind === "image_bundle"
        ? `Bộ ${activeJob.files.length} ảnh`
        : activeJob.files[0]?.name ?? "Tài liệu";

    return {
      jobKind: activeJob.convertedPdfFile ? "pdf" : activeJob.jobKind,
      paperSize: activeJob.paperSize,
      paperOrientation: resolvePreviewOrientation({
        paperOrientation: activeJob.paperOrientation,
        report: activeJob.preflightReport,
        imageOrientations: activeJob.imageOrientations,
        extraPdfOrientations: activeJob.extraPdfOrientations,
        selectedPages: activeSelectedPages,
      }),
      paperOrientationAuto: activeJob.paperOrientation === "auto",
      colorMode: activeJob.colorMode,
      sides: activeJob.sides,
      pagesPerSide: activeJob.pagesPerSide,
      coverType: activeJob.coverType,
      finishing: activeJob.finishing,
      physicalSheets,
      copies: activeJob.copies,
      titleLabel,
      pdfFile:
        activeJob.convertedPdfFile ??
        (activeJob.jobKind === "pdf" ? activeJob.files[0] ?? null : null),
      imageFiles:
        activeJob.jobKind === "image_bundle" ? activeJob.files : undefined,
      selectedPages: activeSelectedPages,
      pdfLoadError: Boolean(activeJob.pdfLoadError),
    };
  }, [activeJob, activeJobIndex, activeJobQuote, activeSelectedPages]);

  const incompleteQuote =
    jobs.length > 0 &&
    (!quoteResult ||
      quoteResult.jobQuotes.some((line) => line.totalSheets === null));
  const hasRangeErrors = jobValidations.some((v) => v.rangeError !== null);

  async function uploadOrderFiles(flatFiles: Array<{ file: File }>) {
    const totalBytes = flatFiles.reduce((sum, item) => sum + item.file.size, 0);

    const presignRes = await fetch("/api/uploads/presign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        files: flatFiles.map((item) => ({
          filename: item.file.name,
          sizeBytes: item.file.size,
        })),
      }),
    });
    const presignData = (await presignRes.json().catch(() => ({}))) as {
      error?: string;
      uploadProof?: string;
      targets?: Array<{
        key: string;
        uploadUrl: string;
        contentType: string;
      }>;
    };
    if (!presignRes.ok || !presignData.targets || !presignData.uploadProof) {
      throw new Error(presignData.error ?? "Không thể chuẩn bị tải tệp lên.");
    }

    const uploadedBytesPerFile = new Array<number>(flatFiles.length).fill(0);
    const targets = presignData.targets;

    let cursor = 0;
    async function worker() {
      while (cursor < flatFiles.length) {
        const i = cursor++;
        const item = flatFiles[i];
        const target = targets[i];
        await uploadWithProgress(
          target.uploadUrl,
          item.file,
          target.contentType,
          (loaded) => {
            uploadedBytesPerFile[i] = loaded;
            const sumLoaded = uploadedBytesPerFile.reduce((a, b) => a + b, 0);
            setUploadProgressPct(
              totalBytes > 0
                ? Math.min(99, Math.round((sumLoaded / totalBytes) * 100))
                : 99,
            );
          },
        );
      }
    }

    await Promise.all([worker(), worker(), worker()]);
    setUploadProgressPct(100);

    return { targets, uploadProof: presignData.uploadProof };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setSubmitError(null);

    if (jobs.length === 0) {
      setSubmitError("Vui lòng chọn ít nhất 1 tệp tài liệu hoặc ảnh để in.");
      return;
    }
    if (hasRangeErrors) {
      setSubmitError("Vui lòng kiểm tra lại khoảng trang in bị lỗi.");
      return;
    }
    if (!customerName.trim()) {
      setSubmitError("Vui lòng nhập tên hoặc biệt danh để quầy gọi tên.");
      return;
    }
    const normalizedPhone = normalizeVietnamPhone(customerPhone);
    if (!normalizedPhone) {
      setSubmitError("Số điện thoại phải gồm 10 chữ số (bắt đầu bằng số 0).");
      return;
    }

    setSubmitting(true);
    setUploadProgressPct(0);

    try {
      const flatFiles = jobs.flatMap((job, jobIndex) =>
        job.files.map((file) => ({ jobIndex, file })),
      );
      const details = {
        customerName: customerName.trim(),
        customerPhone: normalizedPhone,
        orderChannel,
      };
      const specs = jobs.map((job) => ({
        jobKind: job.jobKind,
        originalFilenames: job.files.map((f) => f.name),
        totalSizeBytes: job.files.reduce((s, f) => s + f.size, 0),
        copies: job.copies,
        colorMode: job.colorMode,
        sides: job.sides,
        paperSize: job.paperSize,
        paperOrientation: job.paperOrientation,
        coverType: job.coverType,
        pageRange: job.pageRange.trim() || "all",
        pagesPerSide: job.pagesPerSide,
        finishing: job.finishing,
        bindingGutter: job.bindingGutter,
        customerNote: job.customerNote.trim() || null,
      }));
      // Keep the exact submitted payload across network errors, even when
      // background page detection finishes between attempts.
      const signature = JSON.stringify([details, specs, jobs.map((job) => [job.localId, job.manualPages])]);
      if (pendingOrder.current?.signature !== signature) {
        const { targets, uploadProof } = await uploadOrderFiles(flatFiles);
        let offset = 0;
        const orderJobs = specs.map((spec, index) => {
          const count = jobs[index].files.length;
          const storageKeys = targets.slice(offset, offset + count).map((target) => target.key);
          offset += count;
          return { ...spec, storageKeys, detectedPages: jobValidations[index].effectivePages };
        });
        pendingOrder.current = {
          signature,
          body: JSON.stringify({ ...details, jobs: orderJobs, uploadProof }),
        };
      }

      const orderRes = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: pendingOrder.current.body,
      });
      const orderData = (await orderRes.json().catch(() => ({}))) as {
        error?: string;
        orderId?: string;
      };
      if (!orderRes.ok || !orderData.orderId) {
        if (orderRes.status === 410) {
          pendingOrder.current = null;
        }
        throw new Error(orderData.error ?? "Không thể gửi đơn in.");
      }

      router.push(`/orders/${orderData.orderId}`);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Đã có lỗi xảy ra khi gửi đơn.",
      );
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Main Upload + Options Form (Left 7 cols) */}
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="space-y-5 pb-20 lg:col-span-7 lg:pb-0"
        >
          {/* Step 1: Drag-and-Drop Hero Upload Zone */}
          <div className="pixel-card p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="font-pixel flex h-7 w-7 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] text-xs font-bold text-white shadow-[2px_2px_0px_#291B16]">
                  1
                </span>
                <h1 className="text-base font-bold tracking-tight text-[#291B16] sm:text-lg">
                  Chọn tệp gửi in
                </h1>
              </div>
              <span className="font-mono text-xs text-[#685046]">
                Tối đa {MAX_PRINT_JOBS_PER_ORDER} mục · 100 MB/tệp
              </span>
            </div>

            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`mt-4 border-2 border-dashed p-5 text-center transition-colors sm:p-6 ${
                isDragging
                  ? "border-[#176347] bg-[#D6EED9]"
                  : "border-[#291B16] bg-[#FFF3D9]"
              }`}
            >
              <input
                ref={generalInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILE_INPUT}
                onChange={(e) => handleFilesSelected(e, false)}
                className="hidden"
              />
              <input
                ref={imageBundleInputRef}
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp,.heic,image/*"
                onChange={(e) => handleFilesSelected(e, true)}
                className="hidden"
              />

              <div className="mx-auto flex h-10 w-10 items-center justify-center border-2 border-[#291B16] bg-[#FFFCF2] text-[#176347] shadow-[2px_2px_0px_#291B16]">
                <Upload className="h-5 w-5" />
              </div>

              <p className="mt-3 text-sm font-bold text-[#291B16]">
                Kéo thả tệp vào đây hoặc bấm chọn từ máy
              </p>
              <p className="mt-1 text-xs text-[#685046]">
                Hỗ trợ PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx) và
                ảnh (JPG, PNG, WEBP, HEIC)
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => generalInputRef.current?.click()}
                  className="pixel-btn inline-flex select-none items-center gap-2 bg-[#176347] px-4 py-2 text-sm font-bold text-white hover:bg-[#104632]"
                >
                  <FileText className="h-4 w-4" />
                  <span>Chọn tệp để in</span>
                </button>
                <button
                  type="button"
                  onClick={() => imageBundleInputRef.current?.click()}
                  className="pixel-btn inline-flex select-none items-center gap-2 bg-[#FFFCF2] px-3.5 py-2 text-sm font-bold text-[#291B16] hover:bg-[#F2E3C5]"
                >
                  <ImagePlus className="h-4 w-4 text-[#B9231B]" />
                  <span>Gộp nhiều ảnh thành 1 PDF</span>
                </button>
              </div>
            </div>

            {fileError ? (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-[#B9231B] bg-[#FFD9CB] px-3.5 py-2.5 text-sm text-[#AE1423]"
              >
                {fileError}
              </div>
            ) : null}

            {/* Mobile collapsible 3D Preview right below upload zone once files exist */}
            {jobs.length > 0 ? (
              <div className="mt-4 lg:hidden">
                <PrintBookletPreview
                  spec={activePreviewSpec}
                  collapsibleOnMobile
                  defaultOpenOnMobile={false}
                />
              </div>
            ) : null}

            {/* Job cards */}
            {jobs.length > 0 ? (
              <div className="mt-5 space-y-4">
                {jobs.map((job, idx) => {
                  const validation = jobValidations[idx];
                  const jobQuote = quoteResult?.jobQuotes[idx];
                  const totalJobBytes = job.files.reduce(
                    (s, f) => s + f.size,
                    0,
                  );
                  const isActive = idx === activeJobIndex;

                  return (
                    <div
                      key={job.localId}
                      onClick={() => setActiveJobId(job.localId)}
                      className={`border-2 p-4 transition-colors ${
                        isActive
                          ? "border-[#176347] bg-[#FFFCF2] shadow-[3px_3px_0px_#176347]"
                          : "border-[#291B16] bg-[#FFF3D9] shadow-[2px_2px_0px_#291B16]"
                      }`}
                    >
                      {/* Job card header */}
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#F2E3C5] pb-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="flex h-5 w-5 items-center justify-center rounded bg-[#291B16] font-mono text-[11px] font-semibold text-white">
                              {idx + 1}
                            </span>
                            <span className="truncate text-sm font-semibold text-[#291B16]">
                              {job.jobKind === "image_bundle"
                                ? `Bộ ${job.files.length} ảnh (tự gộp PDF A4)`
                                : job.files[0].name}
                            </span>
                            <span className="rounded-md border border-[#F2E3C5] bg-white px-2 py-0.5 font-mono text-xs text-[#685046] tabular-nums">
                              {formatBytes(totalJobBytes)}
                            </span>
                            {job.pageCountStatus === "counting" ? (
                              <span className="text-xs text-[#685046]">
                                Đang đếm trang...
                              </span>
                            ) : job.detectedPages !== null ? (
                              <span className="rounded-md border border-[#176347] bg-[#D6EED9] px-2 py-0.5 font-mono text-xs font-medium text-[#176347] tabular-nums">
                                {job.detectedPages}{" "}
                                {job.files[0]?.name
                                  .toLowerCase()
                                  .endsWith(".pptx")
                                  ? "slide"
                                  : "trang"}
                              </span>
                            ) : (
                              <span className="rounded-md border border-[#FFC83D] bg-[#FFEDAB] px-2 py-0.5 text-xs text-[#984500]">
                                Quầy kiểm tra số trang
                              </span>
                            )}
                            {job.convertingToPdf ? (
                              <span className="rounded-md border border-[#176347] bg-[#D6EED9] px-2 py-0.5 text-[11px] font-medium text-[#176347]">
                                Đang dựng 3D...
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <span className="font-mono text-sm font-semibold text-[#291B16] tabular-nums">
                            {jobQuote
                              ? jobQuote.totalSheets === null
                                ? "Quầy báo giá"
                                : formatVnd(jobQuote.jobPriceVnd)
                              : "—"}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeJob(job.localId);
                            }}
                            aria-label="Xóa mục in"
                            className="inline-flex select-none items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#AE1423] transition-colors hover:bg-[#FFD9CB]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Xóa</span>
                          </button>
                        </div>
                      </div>

                      {/* Pre-flight Check Strip (non-blocking) */}
                      {job.preflightStatus === "scanning" ? (
                        <div className="mt-3 flex items-center gap-2 border border-[#291B16]/25 bg-[#FFF3D9] px-3 py-1.5 text-xs text-[#685046]">
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#176347]" />
                          <span>
                            Đang kiểm tra nhanh trang trắng, lề đóng gáy & màu
                            sắc...
                          </span>
                        </div>
                      ) : jobPreflights[idx] ? (
                        <div className="mt-3 space-y-2 border border-[#291B16]/30 bg-[#FFF3D9] p-2.5 text-xs">
                          <div className="flex items-center gap-1.5 font-medium text-[#291B16]">
                            {jobPreflights[idx].suggestions.length === 0 ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#176347]" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#984500]" />
                            )}
                            <span>
                              Kiểm tra tệp: {jobPreflights[idx].summaryText}
                            </span>
                          </div>

                          {jobPreflights[idx].suggestions.map((suggestion) => (
                            <div
                              key={suggestion.id}
                              className={`flex flex-col gap-2 border px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between ${
                                suggestion.severity === "warning"
                                  ? "border-[#FFC83D] bg-[#FFEDAB] text-[#875500]"
                                  : "border-[#176347] bg-[#D6EED9] text-[#104632]"
                              }`}
                            >
                              <div className="flex items-start gap-1.5">
                                {suggestion.severity === "warning" ? (
                                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                ) : (
                                  <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                )}
                                <span>{suggestion.message}</span>
                              </div>
                              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                {suggestion.actions.map((action) => (
                                  <button
                                    key={action.label}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      updateJob(job.localId, action.patch);
                                    }}
                                    className="border border-[#291B16] bg-[#FFFCF2] px-2 py-1 text-[11px] font-bold text-[#291B16] shadow-[1px_1px_0px_#291B16] transition-colors hover:bg-[#FFC83D]/30"
                                  >
                                    {action.label}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    updateJob(job.localId, {
                                      dismissedSuggestionIds: [
                                        ...job.dismissedSuggestionIds,
                                        suggestion.id,
                                      ],
                                    });
                                  }}
                                  className="px-1.5 py-1 text-[11px] font-medium underline-offset-2 opacity-75 hover:underline hover:opacity-100"
                                >
                                  Ẩn
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* Image bundle reorder list */}
                      {job.jobKind === "image_bundle" ? (
                        <div className="mt-3 space-y-1.5 border-b border-[#F2E3C5] pb-3">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-[#685046]">
                            <Images className="h-3.5 w-3.5" />
                            <span>Thứ tự ảnh trong tệp PDF:</span>
                          </div>
                          {job.files.map((imgFile, imgIdx) => (
                            <div
                              key={`${imgFile.name}-${imgIdx}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-xs"
                            >
                              <span className="truncate text-[#291B16]">
                                {imgIdx + 1}. {imgFile.name}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  disabled={imgIdx === 0}
                                  onClick={() =>
                                    moveImageInJob(job.localId, imgIdx, -1)
                                  }
                                  className="rounded border border-[#F2E3C5] p-1 text-[#685046] hover:bg-[#FFF3D9] disabled:opacity-30"
                                >
                                  <ChevronUp className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={imgIdx === job.files.length - 1}
                                  onClick={() =>
                                    moveImageInJob(job.localId, imgIdx, 1)
                                  }
                                  className="rounded border border-[#F2E3C5] p-1 text-[#685046] hover:bg-[#FFF3D9] disabled:opacity-30"
                                >
                                  <ChevronDown className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    removeImageFromJob(job.localId, imgIdx)
                                  }
                                  className="rounded px-1.5 py-0.5 text-[#AE1423] hover:bg-[#FFD9CB]"
                                >
                                  ×
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* 1-Tap Segmented Controls */}
                      <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#685046]">
                            Màu in
                          </label>
                          <SegmentedOption
                            value={job.colorMode}
                            options={[
                              { value: "bw", label: "Đen trắng" },
                              { value: "color", label: "In màu" },
                            ]}
                            onChange={(colorMode) =>
                              updateJob(job.localId, { colorMode })
                            }
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#685046]">
                            Số mặt
                          </label>
                          <SegmentedOption
                            value={job.sides}
                            options={[
                              { value: "duplex", label: "2 mặt" },
                              { value: "simplex", label: "1 mặt" },
                            ]}
                            onChange={(sides) =>
                              updateJob(job.localId, { sides })
                            }
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#685046]">
                            Khổ giấy
                          </label>
                          <SegmentedOption
                            value={job.paperSize}
                            options={[
                              { value: "A4", label: "A4" },
                              { value: "A3", label: "A3" },
                              { value: "A5", label: "A5" },
                            ]}
                            onChange={(paperSize) =>
                              updateJob(job.localId, { paperSize })
                            }
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#685046]">
                            Hướng giấy
                          </label>
                          <SegmentedOption
                            value={job.paperOrientation}
                            options={[
                              { value: "auto", label: "Theo tệp" },
                              { value: "portrait", label: "Khổ dọc" },
                              { value: "landscape", label: "Khổ ngang" },
                            ]}
                            onChange={(paperOrientation) =>
                              updateJob(job.localId, { paperOrientation })
                            }
                          />
                        </div>
                      </div>

                      {/* Copies stepper + Cover + Finishing */}
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#685046]">
                            Số bản
                          </label>
                          <div className="flex border-2 border-[#291B16] bg-[#FFFCF2]">
                            <button
                              type="button"
                              onClick={() =>
                                updateJob(job.localId, {
                                  copies: Math.max(1, job.copies - 1),
                                })
                              }
                              className="select-none border-r-2 border-[#291B16] bg-[#FFF3D9] px-3 py-1.5 text-sm font-bold text-[#291B16] hover:bg-[#F2E3C5]"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min={1}
                              max={999}
                              value={job.copies}
                              onChange={(e) =>
                                updateJob(job.localId, {
                                  copies: Math.max(
                                    1,
                                    Math.min(999, Number(e.target.value) || 1),
                                  ),
                                })
                              }
                              className="w-full min-w-0 bg-transparent text-center font-mono text-sm font-bold text-[#291B16] tabular-nums outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateJob(job.localId, {
                                  copies: Math.min(999, job.copies + 1),
                                })
                              }
                              className="select-none border-l-2 border-[#291B16] bg-[#FFF3D9] px-3 py-1.5 text-sm font-bold text-[#291B16] hover:bg-[#F2E3C5]"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#685046]">
                            Bìa
                          </label>
                          <select
                            value={job.coverType}
                            onChange={(e) =>
                              updateJob(job.localId, {
                                coverType: e.target.value as CoverType,
                              })
                            }
                            className="w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-sm text-[#291B16] outline-none focus:border-[#176347]"
                          >
                            {Object.entries(COVER_LABELS).map(
                              ([val, label]) => (
                                <option key={val} value={val}>
                                  {label}
                                </option>
                              ),
                            )}
                          </select>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#685046]">
                            Gia công
                          </label>
                          <select
                            value={job.finishing}
                            onChange={(e) =>
                              updateJob(job.localId, {
                                finishing: e.target.value as FinishingType,
                              })
                            }
                            className="w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-sm text-[#291B16] outline-none focus:border-[#176347]"
                          >
                            {Object.entries(FINISHING_LABELS).map(
                              ([val, label]) => (
                                <option key={val} value={val}>
                                  {label}
                                </option>
                              ),
                            )}
                          </select>
                        </div>
                      </div>

                      {/* Dedicated Binding Gutter Scaling Feature */}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-2 border-[#291B16]/25 bg-[#FFF3D9] px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-[#291B16]">
                              Chừa lề đóng cuốn
                            </span>
                            <span className="border border-[#291B16]/30 bg-[#FFFCF2] px-1.5 py-0.5 font-mono text-[10px] text-[#685046]">
                              thu nhỏ ~94% & đẩy lề gáy
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#685046]">
                            {job.bindingGutter
                              ? job.jobKind === "office"
                                ? "Đã bật · Gắn nhãn nhắc quầy căn chừa lề đóng cuốn khi in"
                                : "Đã bật · Server tự xuất sẵn bản PDF chừa lề trái/phải (theo 1 hoặc 2 mặt) cho quầy bấm in"
                              : jobQuote?.physicalSheetsPerCopy != null &&
                                  jobQuote.physicalSheetsPerCopy < 10
                                ? "Đang tắt · File nhỏ (< 10 tờ) thường bấm kim góc, không cần scale lề trái"
                                : "Đang tắt · Bật khi đóng cuốn băng keo hoặc đóng lò xo dày từ 10 tờ trở lên"}
                          </p>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={job.bindingGutter}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateJob(job.localId, {
                              bindingGutter: !job.bindingGutter,
                            });
                          }}
                          className={`inline-flex shrink-0 select-none items-center gap-2 border-2 border-[#291B16] px-3 py-1.5 text-xs font-bold transition-colors ${
                            job.bindingGutter
                              ? "bg-[#176347] text-white shadow-[2px_2px_0px_#291B16]"
                              : "bg-[#FFFCF2] text-[#291B16] hover:bg-[#F2E3C5]"
                          }`}
                        >
                          <span
                            className={`inline-block h-2.5 w-2.5 border border-[#291B16] ${
                              job.bindingGutter ? "bg-[#FFC83D]" : "bg-[#D9C7AA]"
                            }`}
                          />
                          <span>{job.bindingGutter ? "Đang bật" : "Đang tắt"}</span>
                        </button>
                      </div>

                      {/* Collapsible Advanced Options */}
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() =>
                            updateJob(job.localId, {
                              showAdvanced: !job.showAdvanced,
                            })
                          }
                          className="inline-flex select-none items-center gap-1.5 text-xs font-medium text-[#176347] hover:underline"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          <span>
                            {job.showAdvanced
                              ? "Thu gọn tùy chọn trang & ghi chú"
                              : "Chọn khoảng trang, in gộp 2 trang/mặt, ghi chú"}
                          </span>
                        </button>

                        {job.showAdvanced ? (
                          <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#F2E3C5] pt-3 sm:grid-cols-3">
                            <div>
                              <label className="block text-xs font-medium text-[#685046]">
                                Khoảng trang (vd: 1-20, 25)
                              </label>
                              <input
                                type="text"
                                value={job.pageRange}
                                onChange={(e) =>
                                  updateJob(job.localId, {
                                    pageRange: e.target.value,
                                  })
                                }
                                placeholder="all"
                                className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-sm text-[#291B16] outline-none focus:border-[#176347]"
                              />
                              {validation.rangeError ? (
                                <p className="mt-1 text-xs text-[#AE1423]">
                                  {validation.rangeError}
                                </p>
                              ) : null}
                            </div>

                            <div>
                              <label className="block text-xs font-medium text-[#685046]">
                                Gộp trang trên 1 mặt
                              </label>
                              <select
                                value={job.pagesPerSide}
                                onChange={(e) =>
                                  updateJob(job.localId, {
                                    pagesPerSide: Number(
                                      e.target.value,
                                    ) as PagesPerSide,
                                  })
                                }
                                className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-sm text-[#291B16] outline-none focus:border-[#176347]"
                              >
                                <option value={1}>
                                  1 trang / mặt (bình thường)
                                </option>
                                <option value={2}>
                                  2 trang / mặt (in slide)
                                </option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-xs font-medium text-[#685046]">
                                {job.jobKind === "office" &&
                                job.detectedPages === null
                                  ? "Số trang dự kiến (nếu biết)"
                                  : "Ghi chú cho quầy"}
                              </label>
                              {job.jobKind === "office" &&
                              job.detectedPages === null ? (
                                <input
                                  type="number"
                                  min={1}
                                  max={9999}
                                  value={job.manualPages}
                                  onChange={(e) =>
                                    updateJob(job.localId, {
                                      manualPages: e.target.value,
                                    })
                                  }
                                  placeholder="Tùy chọn"
                                  className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 font-mono text-sm text-[#291B16] tabular-nums outline-none focus:border-[#176347]"
                                />
                              ) : (
                                <input
                                  type="text"
                                  maxLength={500}
                                  value={job.customerNote}
                                  onChange={(e) =>
                                    updateJob(job.localId, {
                                      customerNote: e.target.value,
                                    })
                                  }
                                  placeholder="Ví dụ: Bìa xanh dương, đóng gáy trái"
                                  className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-sm text-[#291B16] outline-none focus:border-[#176347]"
                                />
                              )}
                            </div>

                            {job.jobKind === "office" &&
                            job.detectedPages === null ? (
                              <div className="sm:col-span-3">
                                <label className="block text-xs font-medium text-[#685046]">
                                  Ghi chú cho quầy
                                </label>
                                <input
                                  type="text"
                                  maxLength={500}
                                  value={job.customerNote}
                                  onChange={(e) =>
                                    updateJob(job.localId, {
                                      customerNote: e.target.value,
                                    })
                                  }
                                  placeholder="Ví dụ: Căn lề chuẩn trước khi in"
                                  className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-sm text-[#291B16] outline-none focus:border-[#176347]"
                                />
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Step 2: Customer Contact & Submit */}
          <div className="pixel-card p-5 sm:p-6">
            <div className="flex items-center gap-2.5">
              <span className="font-pixel flex h-7 w-7 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] text-xs font-bold text-white shadow-[2px_2px_0px_#291B16]">
                2
              </span>
              <h2 className="text-base font-bold tracking-tight text-[#291B16]">
                Thông tin nhận đơn
              </h2>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="customer-name"
                  className="block text-sm font-semibold text-[#291B16]"
                >
                  Tên / Biệt danh nhận đơn
                </label>
                <input
                  id="customer-name"
                  type="text"
                  required
                  maxLength={60}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Ví dụ: Minh, Chị Lan"
                  className="pixel-inset mt-1.5 w-full px-3 py-2 text-sm text-[#291B16] outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="customer-phone"
                  className="block text-sm font-semibold text-[#291B16]"
                >
                  Số điện thoại (10 số)
                </label>
                <input
                  id="customer-phone"
                  type="tel"
                  inputMode="tel"
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="0901234567"
                  className="pixel-inset mt-1.5 w-full px-3 py-2 font-mono text-sm text-[#291B16] tabular-nums outline-none"
                />
                <p className="mt-1 font-mono text-xs text-[#685046]">
                  Bảng công khai chỉ hiện ***
                  {customerPhone.replace(/\D/g, "").slice(-3) || "000"}.
                </p>
              </div>
            </div>

            <div className="mt-5 border-t-2 border-dashed border-[#291B16]/30 pt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <span className="text-sm font-semibold text-[#685046]">
                    {quoteResult?.isPriceEstimate
                      ? "Tổng tạm tính (quầy xác nhận lại)"
                      : "Tổng tiền dự kiến"}
                  </span>
                  {orderChannel === "remote" && !incompleteQuote && !hasRangeErrors && quoteResult?.requiresDeposit && quoteResult.estimatedPriceVnd > 0 ? (
                    <p className="mt-1 text-xs font-medium text-[#984500]">
                      Đơn đặt từ xa từ {formatVnd(depositThresholdVnd)} trở lên
                      cần chuyển khoản đặt cọc qua VietQR ở bước sau (hoặc nếu
                      đang ở quầy, hãy chọn Đặt in trực tiếp).
                    </p>
                  ) : null}
                </div>
                <div className="font-mono text-2xl font-bold text-[#291B16] tabular-nums">
                  {hasRangeErrors
                    ? "Kiểm tra trang"
                    : incompleteQuote
                      ? "Chờ báo giá"
                      : quoteResult
                        ? formatVnd(quoteResult.estimatedPriceVnd)
                        : "0đ"}
                </div>
              </div>

              {quoteResult && !hasRangeErrors && (
                <QuoteBreakdown quote={quoteResult} jobs={jobs} rules={pricingRules}
                  remote={orderChannel === "remote"} />
              )}

              {submitting ? (
                <div className="mt-4">
                  <div className="flex justify-between font-mono text-xs text-[#685046] tabular-nums">
                    <span>Đang tải tệp lên máy chủ...</span>
                    <span>{uploadProgressPct}%</span>
                  </div>
                  <div className="mt-1.5 h-3 w-full border-2 border-[#291B16] bg-[#F2E3C5]">
                    <div
                      className="h-full bg-[#176347] transition-all duration-150"
                      style={{ width: `${uploadProgressPct}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {submitError ? (
                <div
                  role="alert"
                  className="mt-4 border-2 border-[#B9231B] bg-[#FFD9CB] px-3.5 py-2.5 text-sm font-medium text-[#861B16]"
                >
                  {submitError}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={submitting || jobs.length === 0 || hasRangeErrors}
                className="pixel-btn mt-5 w-full select-none bg-[#176347] px-5 py-3 text-sm font-bold text-white hover:bg-[#104632] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? "Đang gửi đơn..." : "Gửi đơn in ngay"}
              </button>
            </div>
          </div>
        </form>

        {/* Right Sidebar (Desktop 3D Preview + Public Pickup Board + Quick Rates) */}
        <aside className="space-y-5 lg:col-span-5">
          <div className="hidden lg:block">
            <PrintBookletPreview spec={activePreviewSpec} />
          </div>
          {sidebarExtras}
        </aside>
      </div>

      {/* Sticky Mobile Summary & Submit Bar */}
      {jobs.length > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-[#291B16] bg-[#FFFCF2] px-4 py-3 shadow-[0_-4px_0px_rgba(36,25,23,0.12)] lg:hidden">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <div>
              <p className="font-mono text-[11px] text-[#685046]">
                {jobs.length} mục in ·{" "}
                {quoteResult?.isPriceEstimate ? "Tạm tính" : "Dự kiến"}
              </p>
              <p className="font-mono text-lg font-bold text-[#291B16] tabular-nums">
                {hasRangeErrors
                  ? "Kiểm tra trang"
                  : incompleteQuote
                    ? "Chờ báo giá"
                    : quoteResult
                      ? formatVnd(quoteResult.estimatedPriceVnd)
                      : "0đ"}
              </p>
            </div>
            <button
              type="button"
              disabled={submitting || hasRangeErrors}
              onClick={() => formRef.current?.requestSubmit()}
              className="pixel-btn select-none bg-[#176347] px-5 py-2 text-sm font-bold text-white hover:bg-[#104632] disabled:opacity-50"
            >
              {submitting ? `${uploadProgressPct}%...` : "Gửi đơn in"}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
