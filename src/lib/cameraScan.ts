/**
 * 本体カメラでのバーコード／QR 読取。
 *
 * 方針:
 * - プレビューは必ず getUserMedia（スタブではない）
 * - 検出は **ZXing を主経路**（1D JAN が安定）。BarcodeDetector がある環境では
 *   並行で補助し、先に当たった方を採用する
 * - 「BarcodeDetector があるが弱い／空振りし続ける」環境で ZXing に落ちない問題を避ける
 * - 成功・停止時は必ず MediaStream を止める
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
  "itf",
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

/** 実装が弱くても ctor だけある端末があるため、対応フォーマットを確認 */
async function barcodeDetectorIsUseful(
  Ctor: BarcodeDetectorCtor,
): Promise<boolean> {
  const withFormats = Ctor as BarcodeDetectorCtor & {
    getSupportedFormats?: () => Promise<string[]>;
  };
  if (typeof withFormats.getSupportedFormats !== "function") {
    // フォーマット一覧が取れない実装は信用せず ZXing 主経路に任せる（補助にも使わない）
    return false;
  }
  try {
    const formats = await withFormats.getSupportedFormats();
    const set = new Set(formats.map((f) => f.toLowerCase()));
    return (
      set.has("ean_13") ||
      set.has("code_128") ||
      set.has("qr_code") ||
      set.has("ean_8")
    );
  } catch {
    return false;
  }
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

function mapGetUserMediaError(err: unknown): CameraScanError {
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
  let emitted = false;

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
    if (!text || stopped || emitted) return;
    emitted = true;
    if (stopOnDetect) stop();
    onDetected(text);
  };

  video.setAttribute("playsinline", "true");
  video.setAttribute("webkit-playsinline", "true");
  video.muted = true;
  video.autoplay = true;
  // iOS でインライン再生しやすくする
  (video as HTMLVideoElement & { playsInline?: boolean }).playsInline = true;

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
    // facingMode 厳格失敗時は制約を緩めて再試行
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: true,
      });
    } catch (err2) {
      throw mapGetUserMediaError(err2 ?? err);
    }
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

  // --- 主経路: ZXing（1D JAN 向けに安定） ---
  try {
    const zxingMod = await import("@zxing/browser");
    const lib = await import("@zxing/library");
    const hints = new Map();
    hints.set(lib.DecodeHintType.POSSIBLE_FORMATS, [
      lib.BarcodeFormat.EAN_13,
      lib.BarcodeFormat.EAN_8,
      lib.BarcodeFormat.UPC_A,
      lib.BarcodeFormat.UPC_E,
      lib.BarcodeFormat.CODE_128,
      lib.BarcodeFormat.QR_CODE,
      lib.BarcodeFormat.ITF,
      lib.BarcodeFormat.CODE_39,
    ]);
    hints.set(lib.DecodeHintType.TRY_HARDER, true);
    const reader = new zxingMod.BrowserMultiFormatReader(hints, {
      delayBetweenScanAttempts: 120,
      delayBetweenScanSuccess: 800,
    });
    // 既存の video+stream を連続デコード（別ストリームを取らない）
    zxingControls = await reader.decodeFromVideoElement(video, (result) => {
      if (result) emit(result.getText());
    });
  } catch (err) {
    // ZXing 起動失敗でも BarcodeDetector があれば続行
    console.warn("[cameraScan] ZXing start failed", err);
  }

  // --- 補助: 有用な BarcodeDetector があれば canvas 経由で並行検出 ---
  const Detector = getBarcodeDetectorCtor();
  const useDetector = Detector ? await barcodeDetectorIsUseful(Detector) : false;
  if (useDetector && Detector && !stopped) {
    let detector: BarcodeDetectorLike;
    try {
      detector = new Detector({ formats: [...DETECTOR_FORMATS] });
    } catch {
      detector = new Detector();
    }
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let busy = false;

    const tick = async () => {
      if (stopped || emitted) return;
      if (
        ctx &&
        !busy &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0
      ) {
        busy = true;
        try {
          const w = video.videoWidth;
          const h = video.videoHeight;
          // 処理負荷を抑えるため長辺を縮小
          const maxSide = 960;
          const scale = Math.min(1, maxSide / Math.max(w, h));
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const codes = await detector.detect(canvas);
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
      if (!stopped && !emitted) {
        timerId = window.setTimeout(() => {
          rafId = requestAnimationFrame(() => {
            void tick();
          });
        }, 160);
      }
    };
    void tick();
  }

  if (!zxingControls && !useDetector) {
    stop();
    throw new CameraScanError(
      "unsupported",
      "この端末ではバーコード読取に対応していません。",
    );
  }

  return { stop };
}
