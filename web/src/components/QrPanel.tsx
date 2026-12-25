import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { IconAlert, IconLink } from './icons';

export interface QrPanelProps {
  /** Full join URL the QR code should open. */
  url: string;
  code: string;
}

/** Renders the scannable join QR (client-side, nothing leaves the device). */
export function QrPanel({ url, code }: QrPanelProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    QRCode.toDataURL(url, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 520,
      color: { dark: '#0b1220', light: '#ffffff' },
    })
      .then((result) => {
        if (!cancelled) setDataUrl(result);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setDataUrl(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <div className="qr-panel">
      <div className="qr-frame">
        {dataUrl ? (
          <img src={dataUrl} alt={`رمز QR للانضمام إلى الجلسة ${code}`} width={220} height={220} />
        ) : failed ? (
          <div className="qr-fallback">
            <IconAlert size={22} />
            <span>تعذّر توليد رمز QR. استخدم الرابط أو الرمز {code}.</span>
          </div>
        ) : (
          <div className="qr-loading" aria-hidden="true" />
        )}
      </div>
      <p className="qr-caption">
        <IconLink size={15} />
        امسح الرمز بكاميرا الجوال للانضمام مباشرة
      </p>
      <p className="qr-url" dir="ltr">
        {url}
      </p>
    </div>
  );
}
