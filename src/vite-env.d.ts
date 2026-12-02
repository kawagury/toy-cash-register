/// <reference types="vite/client" />

/** package.json の version（vite.config.ts の define で注入） */
declare const __APP_VERSION__: string;

declare module "qrcode" {
  interface QRCodeToDataURLOptions {
    errorCorrectionLevel?: "L" | "M" | "Q" | "H";
    type?: "image/png" | "image/jpeg" | "image/webp";
    margin?: number;
    width?: number;
    color?: { dark?: string; light?: string };
  }

  function toDataURL(
    text: string,
    options?: QRCodeToDataURLOptions,
  ): Promise<string>;

  export default { toDataURL };
}
