import React, { useEffect, useRef, useState } from 'react';
import { CloudOff, Clock, RefreshCw, WifiOff, X } from 'lucide-react';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import {
  SERVICE_STATUS_EVENT,
  ServiceStatusEventDetail,
  TransientErrorCode,
} from '../services/api';
import { Button } from '@/components/ui/button';

interface ConnectionStatusBannerProps {
  currentLang?: Language;
  onRetry?: () => Promise<void> | void;
}

export const ConnectionStatusBanner: React.FC<ConnectionStatusBannerProps> = ({
  currentLang,
  onRetry,
}) => {
  const { t } = useLanguage(currentLang);
  const ut = t.utils;

  const [issueCode, setIssueCode] = useState<TransientErrorCode | null>(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'NETWORK_OFFLINE';
    }
    return null;
  });
  const [isDismissed, setIsDismissed] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const lastUnavailableAtRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOffline = () => {
      lastUnavailableAtRef.current = Date.now();
      setIssueCode('NETWORK_OFFLINE');
      setIsDismissed(false);
    };

    const handleOnline = () => {
      setIssueCode((prev) => (prev === 'NETWORK_OFFLINE' ? null : prev));
      setIsDismissed(false);
    };

    const handleServiceStatus = (event: Event) => {
      const customEvent = event as CustomEvent<ServiceStatusEventDetail>;
      const detail = customEvent?.detail;
      if (!detail) return;

      if (detail.status === 'ok') {
        if ((detail.startedAt ?? 0) >= lastUnavailableAtRef.current) {
          setIssueCode(null);
          setIsDismissed(false);
        }
      } else if (detail.status === 'unavailable') {
        lastUnavailableAtRef.current = Date.now();
        const nextCode = detail.code || 'SERVICE_UNAVAILABLE';
        setIssueCode(nextCode);
        setIsDismissed(false);
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    window.addEventListener(SERVICE_STATUS_EVENT, handleServiceStatus);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener(SERVICE_STATUS_EVENT, handleServiceStatus);
    };
  }, []);

  if (!issueCode || isDismissed) return null;

  const isOffline = issueCode === 'NETWORK_OFFLINE';
  const isTimeout = issueCode === 'REQUEST_TIMEOUT';

  const title = isOffline
    ? ut.connectionBannerTitleOffline
    : isTimeout
    ? ut.connectionBannerTitleTimeout
    : ut.connectionBannerTitleUnavailable;

  const description = isOffline
    ? ut.networkOffline
    : isTimeout
    ? ut.requestTimeout
    : ut.serviceUnavailable;

  const Icon = isOffline ? WifiOff : isTimeout ? Clock : CloudOff;

  const handleRetryClick = async () => {
    if (isRetrying) return;
    setIsRetrying(true);
    try {
      await onRetry?.();
    } finally {
      setIsRetrying(false);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="connection-status-banner"
      data-error-code={issueCode}
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[120] w-[calc(100%-24px)] max-w-[420px] pointer-events-auto animate-fade-in"
    >
      <div className="bg-background/95 backdrop-blur-md border border-warning-foreground/30 shadow-lg rounded-2xl px-3.5 py-2.5 flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-[10px] bg-warning-surface text-warning-foreground flex items-center justify-center shrink-0 mt-0.5">
          <Icon className="w-4 h-4" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-foreground leading-snug">{title}</p>
            <button
              type="button"
              data-testid="connection-banner-close"
              onClick={() => setIsDismissed(true)}
              aria-label={t.close}
              title={t.close}
              className="w-5 h-5 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors cursor-pointer shrink-0 -mr-1 -mt-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p
            data-testid="connection-banner-message"
            className="text-[11px] text-muted-foreground leading-snug mt-0.5 break-words"
          >
            {description}
          </p>

          <div className="mt-2 flex items-center justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="connection-retry-btn"
              disabled={isRetrying}
              onClick={handleRetryClick}
              className="h-7 px-2.5 rounded-[8px] text-[11px] font-semibold border-border bg-background hover:bg-secondary text-foreground gap-1.5 shadow-none whitespace-nowrap"
            >
              <RefreshCw className={`w-3 h-3 ${isRetrying ? 'animate-spin' : ''}`} />
              <span>{isRetrying ? ut.retryingBtn : ut.retryBtn}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
