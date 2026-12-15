/**
 * @file NotificationBell.tsx
 * @description Центр внутриигровых уведомлений (колокольчик) в шапке сайта.
 */

import React, { useState, useEffect, useRef } from 'react';
import { Bell, CheckCheck, X, ExternalLink, Loader2 } from 'lucide-react';
import { InAppNotification } from '../../types';
import { api } from '../../services/api';
import { playNotificationSound, triggerVibration } from '../../utils/soundAndVibrate';
import { useLanguage } from '../../i18n/LanguageContext';
import { formatTemplate, getIntlLocale } from '../../i18n/helpers';

interface NotificationBellProps {
  onOpenLobby?: (lobbyId: string) => void;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({ onOpenLobby }) => {
  const { lang, t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const prevUnreadCountRef = useRef(0);
  const isInitialLoadRef = useRef(true);

  const fetchNotifications = async () => {
    try {
      const res = await api.getNotifications(1, 15);
      if (res.success && res.data) {
        setNotifications(res.data);
        const count = res.unreadCount || 0;
        setUnreadCount(count);

        if (!isInitialLoadRef.current && count > prevUnreadCountRef.current) {
          // New incoming notification: sound, vibration & push
          playNotificationSound();
          triggerVibration([200, 100, 200]);

          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            const latest = res.data[0];
            if (latest) {
              try {
                new Notification(latest.title, {
                  body: latest.message,
                  icon: '/favicon.ico',
                });
              } catch (_) {}
            }
          }
        }

        prevUnreadCountRef.current = count;
        isInitialLoadRef.current = false;
      }
    } catch {
      // Ignored for unauthenticated users
    }
  };

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 10000);
    return () => clearInterval(interval);
  }, []);

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      console.error('[NotificationBell] Mark all read error:', err);
    }
  };

  const handleNotificationClick = async (notif: InAppNotification) => {
    if (!notif.isRead) {
      api.markNotificationRead(notif.id).catch(console.error);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }

    if (notif.lobbyId && onOpenLobby) {
      setIsOpen(false);
      onOpenLobby(notif.lobbyId);
    }
  };

  const getIconForType = (type: string) => {
    if (type === 'INVITE_JOINED') return '🔗';
    if (type === 'CONFIRM_GAME_REMINDER') return '⏰';
    if (type === 'REQUEST_APPROVED') return '✅';
    if (type === 'REQUEST_REJECTED') return '❌';
    if (type.includes('LOBBY')) return '👥';
    if (type.includes('JOIN')) return '👋';
    if (type.includes('EVENT') || type.includes('TOURNAMENT')) return '🏆';
    if (type.includes('LOCK')) return '🔓';
    return '🔔';
  };

  return (
    <div className="relative shrink-0" ref={popoverRef}>
      {/* Bell Button */}
      <button
        type="button"
        onClick={() => {
          setIsOpen(!isOpen);
          if (!isOpen) fetchNotifications();
        }}
        className="w-8 h-8 rounded-full bg-[#F8FAFC] hover:bg-slate-100 text-slate-700 flex items-center justify-center border border-slate-200/80 shadow-2xs transition-all active:scale-95 cursor-pointer relative shrink-0"
        title={t.sectionNotifications}
        aria-label={t.sectionNotifications}
      >
        <Bell className="w-4 h-4 text-slate-600" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 w-4 h-4 min-w-[16px] bg-[#00B050] text-white text-[10px] font-bold rounded-full flex items-center justify-center px-0.5 shadow-xs border border-white animate-pulse">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Popover Dropdown */}
      {isOpen && (
        <>
          <div className="fixed inset-0 z-[9998]" onClick={() => setIsOpen(false)} />
          <div className="fixed top-16 right-4 w-[calc(100vw-2rem)] sm:w-96 max-w-sm z-[9999] bg-white border border-slate-200/90 rounded-3xl shadow-2xl overflow-hidden animate-fade-in flex flex-col max-h-[80vh]">
            {/* Header */}
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/80">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-800">{t.sectionNotifications}</span>
                {unreadCount > 0 && (
                  <span className="text-[10px] font-bold bg-[#E8F8F0] text-[#00B050] px-2 py-0.5 rounded-full border border-[#00B050]/20">
                    {formatTemplate(t.bookingMod.newNotificationsCount, { count: unreadCount })}
                  </span>
                )}
              </div>
              {notifications.some((n) => !n.isRead) && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="text-[11px] font-semibold text-[#00B050] hover:text-[#009643] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  {t.bookingMod.markAllRead}
                </button>
              )}
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {notifications.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-xs">
                  <Bell className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                  {t.bookingMod.noNotifications}
                </div>
              ) : (
                notifications.map((notif) => (
                  <div
                    key={notif.id}
                    onClick={() => handleNotificationClick(notif)}
                    className={`p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer transition-colors ${
                      notif.isRead ? 'bg-white hover:bg-slate-50/80' : 'bg-emerald-50/40 hover:bg-emerald-50/70'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 shadow-2xs flex items-center justify-center text-base shrink-0 mt-0.5">
                      {getIconForType(notif.type)}
                    </div>
                    <div className="min-w-0 flex-1 break-words">
                      <div className="flex items-center justify-between gap-1 mb-0.5">
                        <span className="text-xs font-bold text-slate-800 truncate">
                          {notif.title}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0 ml-1">
                          {new Date(notif.createdAt).toLocaleTimeString(getIntlLocale(lang), {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-snug break-words">
                        {notif.message}
                      </p>
                    </div>
                    {!notif.isRead && (
                      <span className="w-2 h-2 rounded-full bg-[#00B050] shrink-0 mt-1.5" />
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
