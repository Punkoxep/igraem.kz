import React, { useState } from 'react';
import { CheckCircle2, MessageSquare, Check } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { formatTemplate, getIntlLocale } from '../i18n/helpers';

export interface UnreadReply {
  id: string;
  message: string;
  adminReply: string;
  repliedAt?: string | null;
  created_at?: string;
  createdAt?: string;
  status: string;
  ground?: {
    id: string;
    name: string;
    address?: string;
  };
}

interface IssueReplyModalProps {
  isOpen: boolean;
  replies: UnreadReply[];
  onMarkRead: (issueId: string) => Promise<void>;
  onClose: () => void;
}

export const IssueReplyModal: React.FC<IssueReplyModalProps> = ({
  isOpen,
  replies,
  onMarkRead,
  onClose,
}) => {
  const { lang, t } = useLanguage();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen || !replies || replies.length === 0) return null;

  const currentReply = replies[currentIndex] || replies[0];
  if (!currentReply) return null;

  const locale = getIntlLocale(lang);
  const groundName = currentReply.ground?.name || t.bookingMod.defaultGroundGenitive;
  const rawDate = currentReply.created_at || currentReply.createdAt;
  const d = rawDate ? new Date(rawDate) : null;
  const dateStr = d && !isNaN(d.getTime())
    ? d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
    : '';

  const repD = currentReply.repliedAt ? new Date(currentReply.repliedAt) : null;
  const repDateStr = repD && !isNaN(repD.getTime())
    ? formatTemplate(t.bookingMod.dateAtTime, {
        date: repD.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' }),
        time: repD.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
      })
    : '';

  const handleAcknowledge = async () => {
    setIsSubmitting(true);
    try {
      await onMarkRead(currentReply.id);
      if (currentIndex + 1 < replies.length) {
        setCurrentIndex(currentIndex + 1);
      } else {
        onClose();
      }
    } catch (e) {
      console.error('Error marking reply as read:', e);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[99999] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#111827] border border-emerald-500/30 rounded-2xl max-w-md w-full shadow-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-5 pb-3 border-b border-slate-800 flex items-start justify-between gap-3 bg-gradient-to-r from-slate-900 to-slate-850">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center flex-shrink-0 text-xl shadow-inner border border-emerald-500/30">
              📩
            </div>
            <div>
              <h3 className="font-extrabold text-base text-white tracking-tight flex items-center gap-2">
                📩 {t.bookingMod.adminReplyTitle}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {formatTemplate(t.bookingMod.adminReplySubtitle, {
                  ground: groundName,
                  date: dateStr ? ` (${dateStr})` : '',
                })}
              </p>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {/* User's Original Message Quote */}
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
              {t.bookingMod.yourOriginalMessage}
            </span>
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 italic whitespace-pre-wrap break-words leading-relaxed">
              «{currentReply.message}»
            </div>
          </div>

          {/* Admin Reply Highlighted Box */}
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                {t.bookingMod.officialAdminReply}
              </span>
              {repDateStr && (
                <span className="text-[10px] text-slate-400 font-normal lowercase">{repDateStr}</span>
              )}
            </span>
            <div className="bg-emerald-950/30 border border-emerald-500/40 border-l-4 border-l-emerald-500 rounded-xl p-3.5 text-sm text-emerald-100 font-medium whitespace-pre-wrap break-words leading-relaxed shadow-sm">
              {currentReply.adminReply}
            </div>
          </div>

          {/* Status Badge */}
          <div className="flex items-center justify-between bg-slate-900/60 rounded-xl px-3 py-2 border border-slate-800/80 text-xs">
            <span className="text-slate-400">{t.bookingMod.currentIssueStatus}</span>
            {currentReply.status === 'RESOLVED' ? (
              <span className="inline-flex items-center gap-1 text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20">
                🟢 {t.bookingMod.issueStatusResolved}
              </span>
            ) : currentReply.status === 'IN_PROGRESS' ? (
              <span className="inline-flex items-center gap-1 text-amber-400 font-bold bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20">
                🟡 {t.bookingMod.issueStatusInProgress}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-sky-400 font-bold bg-sky-500/10 px-2 py-0.5 rounded-md border border-sky-500/20">
                🔴 {t.bookingMod.issueStatusPending}
              </span>
            )}
          </div>

          {replies.length > 1 && (
            <div className="text-center text-[11px] text-slate-400 font-medium">
              {formatTemplate(t.bookingMod.replyCounter, { current: currentIndex + 1, total: replies.length })}
            </div>
          )}
        </div>

        {/* Footer Button */}
        <div className="p-4 border-t border-slate-800/80 bg-slate-900/80">
          <button
            type="button"
            onClick={handleAcknowledge}
            disabled={isSubmitting}
            className="w-full bg-[#00B050] hover:bg-[#009242] active:scale-[0.99] text-white font-extrabold py-3.5 px-4 rounded-xl text-sm transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/50 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-4 h-4 stroke-[3]" />
            <span>{isSubmitting ? t.bookingMod.savingBtn : t.bookingRestricted.gotItButton}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
