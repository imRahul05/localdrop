'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeBoxProps {
  value: string;
  size?: number;
  label?: string;
}

export function QrCodeBox({ value, size = 164, label }: QrCodeBoxProps) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let isCancelled = false;
    void QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    }).then((url) => {
      if (!isCancelled) {
        setDataUrl(url);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        className="flex items-center justify-center rounded-xl bg-slate-800/80 text-xs text-slate-400"
        style={{ width: size, height: size }}
      >
        Generating QR...
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col items-center gap-2">
      <div className="rounded-xl bg-white p-2 shadow-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={dataUrl}
          alt={label ?? 'Pairing QR Code'}
          width={size}
          height={size}
          className="block rounded-lg"
        />
      </div>
      {label ? <span className="text-xs text-slate-400">{label}</span> : null}
    </div>
  );
}
