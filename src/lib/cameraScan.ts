/**
 * 本体カメラでのバーコード／QR 読取。
 * BarcodeDetector を優先し、無い環境（主に iOS Safari）は @zxing/browser を動的 import。
 * 成功・停止時は必ず MediaStream を止めてバッテリーを守る。
 */

export type CameraScanErrorKind =
  | "insecure"
  | "unsupported"
  | "permission"
  | "device"
  | "unknown";

export class CameraScanError extends Error {
  readonly kind: CameraScanErrorKind;

  constructor(kind: CameraScanErrorKind, message: string) {
    super(message);
    this.name = "CameraScanError";
    this.kind = kind;
  }
}

export type CameraScanHandle = {
  /** ストリーム停止・検出ループ解除 */
  stop: () => void;
};

type DetectedBarcodeLike = { rawValue?: string };

type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcodeLike[]>;
};

type BarcodeDetectorCtor = new (options?: {
  formats?: string[];
}) => BarcodeDetectorLike;

const DETECTOR_FORMATS = [
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_128",
  "qr_code",
] as const;

/** getUserMedia が使えるセキュアコンテキストか */
export function isCameraScanEnvironmentOk(
  win: Window = window,
): { ok: true } | { ok: false; kind: CameraScanErrorKind; message: string } {
  if (!win.isSecureContext) {
    return {
      ok: false,
      kind: "insecure",
      message:
        "カメラは HTTPS（または localhost）でのみ使えます。GitHub Pages かローカル開発で開いてください。",
    };
  }
  if (!win.navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      kind: "unsupported",
      message: "このブラウザではカメラを開けません。",
    };
  }
  return { ok: true };
}

function getBarcodeDetectorCtor(
  win: Window = window,
): BarcodeDetectorCtor | null {
  const ctor = (win as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
    .BarcodeDetector;
  return typeof ctor === "function" ? ctor : null;
}

function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* ignore */
    }
  }
}

function normalizeDetectedText(raw: string): string {
  return raw.trim();
}

/**
 * video 要素に背面カメラ（理想）を付け、1 件検出したら onDetected を呼ぶ。
 * 呼び出し側で stop() するか、検出成功時に自動 stop する。
 */
export async function startCameraScan(
  video: HTMLVideoElement,
  onDetected: (text: string) => void,
  options?: {
    /** 検出後に自動 stop（既定 true） */
    stopOnDetect?: boolean;
    signal?: AbortSignal;
  },
): Promise<CameraScanHandle> {
  const env = isCameraScanEnvironmentOk();
  if (!env.ok) {
    throw new CameraScanError(env.kind, env.message);
  }

  const stopOnDetect = options?.stopOnDetect !== false;
  let stopped = false;
  let stream: MediaStream | null = null;
  let rafId = 0;
  let timerId = 0;
  let zxingControls: { stop: () => void } | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (timerId) window.clearTimeout(timerId);
    try {
      zxingControls?.stop();
    } catch {
      /* ignore */
    }
    zxingControls = null;
    stopStream(stream);
    stream = null;
    try {
      video.srcObject = null;
    } catch {
      /* ignore */
    }
  };

  if (options?.signal?.aborted) {
    throw new CameraScanError("unknown", "カメラ起動がキャンセルされました。");
  }
  options?.signal?.addEventListener("abort", () => stop(), { once: true });

  const emit = (raw: string) => {
    const text = normalizeDetectedText(raw);
    if (!text || stopped) return;
    if (stopOnDetect) stop();
    onDetected(text);
  };

  const mapGetUserMediaError = (err: unknown): CameraScanError => {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return new CameraScanError(
        "permission",
        "カメラの許可が必要です。ブラウザの設定でカメラを許可して、もう一度試してください。",
      );
    }
    if (
      name === "NotFoundError" ||
      name === "DevicesNotFoundError" ||
      name === "OverconstrainedError"
    ) {
      return new CameraScanError(
        "device",
        "使えるカメラが見つかりませんでした。",
      );
    }
    return new CameraScanError(
      "unknown",
      "カメラを開けませんでした。時間をおいて再度お試しください。",
    );
  };

  video.setAttribute("playsinline", "true");
  video.muted = true;
  video.autoplay = true;

  const Detector = getBarcodeDetectorCtor();
  if (Detector) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
    } catch (err) {
      throw mapGetUserMediaError(err);
    }

    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      stop();
      throw new CameraScanError(
        "unknown",
        "カメラ映像を再生できませんでした。",
      );
    }

    let detector: BarcodeDetectorLike;
    try {
      detector = new Detector({ formats: [...DETECTOR_FORMATS] });
    } catch {
      detector = new Detector();
    }

    let busy = false;
    const tick = async () => {
      if (stopped) return;
      if (
        !busy &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0
      ) {
        busy = true;
        try {
          const codes = await detector.detect(video);
          const first = codes.find((c) => c.rawValue && c.rawValue.trim());
          if (first?.rawValue) {
            emit(first.rawValue);
            return;
          }
        } catch {
          /* 1 フレーム失敗は無視 */
        } finally {
          busy = false;
        }
      }
      if (!stopped) {
        timerId = window.setTimeout(() => {
          rafId = requestAnimationFrame(() => {
            void tick();
          });
        }, 180);
      }
    };
    void tick();
    return { stop };
  }

  // iOS 等: ZXing フォールバック（動的 import。ストリーム管理はライブラリ側）
  try {
    const { BrowserMultiFormatReader } = await import("@zxing/browser");
    const reader = new BrowserMultiFormatReader();
    zxingControls = await reader.decodeFromVideoDevice(
      undefined,
      video,
      (result) => {
        if (result) emit(result.getText());
      },
    );
  } catch (err) {
    stop();
    if (err instanceof CameraScanError) throw err;
    throw mapGetUserMediaError(err);
  }

  return { stop };
}
