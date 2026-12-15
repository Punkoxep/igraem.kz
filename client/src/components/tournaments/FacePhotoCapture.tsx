import React, { useState, useRef } from 'react';
import { Camera, Check, RefreshCw, AlertCircle } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { localizeApiError } from '../../i18n/helpers';

interface FacePhotoCaptureProps {
  value?: string;
  onChange: (dataUrl: string) => void;
  error?: string | null;
}

export const FacePhotoCapture: React.FC<FacePhotoCaptureProps> = ({ value, onChange, error }) => {
  const { lang, t } = useLanguage();
  const fp = t.tournamentsMod.facePhoto;
  const [previewUrl, setPreviewUrl] = useState<string>(value || '');
  const [fileSizeKb, setFileSizeKb] = useState<number>(0);
  const [processing, setProcessing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLocalError(null);
    setProcessing(true);

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = canvasRef.current || document.createElement('canvas');
          canvas.width = 360;
          canvas.height = 360;
          const ctx = canvas.getContext('2d');

          if (!ctx) {
            throw new Error(fp.canvasInitError);
          }

          // Квадратное кадрирование по центру (crop to square)
          const size = Math.min(img.width, img.height);
          const startX = (img.width - size) / 2;
          const startY = (img.height - size) / 2;

          ctx.clearRect(0, 0, 360, 360);
          ctx.drawImage(img, startX, startY, size, size, 0, 0, 360, 360);

          // Экспорт строго в WebP (уничтожает любые EXIF-скрипты)
          let sanitizedDataUrl = canvas.toDataURL('image/webp', 0.8);
          if (!sanitizedDataUrl.startsWith('data:image/webp')) {
            sanitizedDataUrl = canvas.toDataURL('image/jpeg', 0.85);
          }

          // Расчет размера в КБ
          const base64Length = sanitizedDataUrl.split(',')[1]?.length || 0;
          const kb = Math.round((base64Length * 0.75) / 1024);

          if (kb > 500) {
            setLocalError(fp.sizeExceeded);
            setProcessing(false);
            return;
          }

          setFileSizeKb(kb);
          setPreviewUrl(sanitizedDataUrl);
          onChange(sanitizedDataUrl);
        } catch (err: any) {
          console.error('[FacePhotoCapture] Error:', err);
          setLocalError(fp.processingError);
        } finally {
          setProcessing(false);
        }
      };

      img.onerror = () => {
        setLocalError(fp.readError);
        setProcessing(false);
      };

      img.src = event.target?.result as string;
    };

    reader.readAsDataURL(file);
  };

  const handleReset = () => {
    setPreviewUrl('');
    setFileSizeKb(0);
    onChange('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
      <div className="flex items-center justify-between">
        <div>
          <label className="text-xs font-bold text-slate-800 block">
            {fp.title}
          </label>
          <p className="text-[10px] text-slate-500">
            {fp.subtitle}
          </p>
        </div>
        {previewUrl && (
          <span className="text-[10px] font-semibold text-[#00B050] bg-[#E8F8F0] px-2 py-0.5 rounded-md flex items-center gap-1">
            <Check className="w-3 h-3" />
            {fileSizeKb} {fp.kbUnit}
          </span>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handleFileChange}
        className="hidden"
      />

      <canvas ref={canvasRef} className="hidden" width={360} height={360} />

      {previewUrl ? (
        <div className="relative flex items-center justify-center p-3 bg-white rounded-xl border border-slate-200">
          <div className="relative w-28 h-28 rounded-full overflow-hidden border-3 border-[#00B050] shadow-md">
            <img src={previewUrl} alt={fp.previewAlt} className="w-full h-full object-cover" />
            <div className="absolute inset-0 rounded-full border border-white/40 pointer-events-none" />
          </div>

          <button
            type="button"
            onClick={handleReset}
            className="absolute top-2 right-2 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            {fp.changeBtn}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={processing}
          className="w-full py-5 border-2 border-dashed border-slate-300 hover:border-[#00B050] hover:bg-[#E8F8F0]/30 rounded-xl flex flex-col items-center justify-center gap-2 transition-all cursor-pointer text-slate-500 hover:text-[#00B050]"
        >
          <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-600">
            <Camera className="w-5 h-5" />
          </div>
          <div className="text-center">
            <span className="text-xs font-bold block">{fp.uploadTitle}</span>
            <span className="text-[10px] text-slate-400">{fp.uploadHint}</span>
          </div>
        </button>
      )}

      {(error || localError) && (
        <div className="p-2 bg-red-50 border border-red-200 rounded-lg flex items-center gap-1.5 text-xs text-red-600">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error ? localizeApiError(error, lang, error) : localError}</span>
        </div>
      )}
    </div>
  );
};
