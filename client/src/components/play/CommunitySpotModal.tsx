import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  MapPin,
  CheckCircle2,
  Users,
  Calendar,
  Pencil,
  Trash2,
  Flag,
  AlertCircle,
  Loader2,
  Plus,
} from 'lucide-react';
import {
  CommunitySpot,
  CommunitySpotDetail,
  CommunitySpotReportReason,
  RestrictionScope,
} from '../../types';
import { Language } from '../../i18n/translations';
import { useLanguage } from '../../i18n/LanguageContext';
import { formatTemplate, localizeApiError, localizeSportName } from '../../i18n/helpers';
import { formatDayMonth, formatTimeHHMM } from '../../i18n/dateFormat';
import { getSportConfig } from '../../config/sports';
import { api, UserProfile } from '../../services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Toggle } from '@/components/ui/toggle';

interface CommunitySpotModalProps {
  isOpen: boolean;
  spotId: string | null;
  initialSpot?: CommunitySpot | null;
  currentUser: UserProfile | null;
  currentLang?: Language;
  onClose: () => void;
  onSelectLobby: (lobbyId: string) => void;
  onCreateLobbyAtSpot: (spot: CommunitySpot) => void;
  onSpotUpdated?: (spot: CommunitySpot) => void;
  onSpotDeleted?: (spotId: string) => void;
  onRequireAuth?: () => void;
  onRestricted?: (info: {
    scope?: RestrictionScope;
    reason?: string | null;
    blockedUntil?: string | null;
  }) => void;
}

const SPOT_SPORT_OPTIONS = [
  { id: 'football', emoji: '⚽' },
  { id: 'basketball', emoji: '🏀' },
  { id: 'volleyball', emoji: '🏐' },
  { id: 'hockey', emoji: '🏒' },
  { id: 'table_tennis', emoji: '🏓' },
  { id: 'tennis', emoji: '🎾' },
  { id: 'workout', emoji: '💪' },
  { id: 'other', emoji: '🏆' },
];

export const CommunitySpotModal: React.FC<CommunitySpotModalProps> = ({
  isOpen,
  spotId,
  initialSpot,
  currentUser,
  currentLang,
  onClose,
  onSelectLobby,
  onCreateLobbyAtSpot,
  onSpotUpdated,
  onSpotDeleted,
  onRequireAuth,
  onRestricted,
}) => {
  const { lang, t } = useLanguage(currentLang);
  const pm = t.playMod;

  const [spot, setSpot] = useState<CommunitySpotDetail | null>(
    initialSpot
      ? {
          ...initialSpot,
          active_lobbies: [],
          total_games_count: initialSpot.games_count ?? 0,
        }
      : null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Edit mode state
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editSports, setEditSports] = useState<string[]>([]);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Delete confirm state
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Report state
  const [isReportOpen, setIsReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<CommunitySpotReportReason>('NOT_EXISTS');
  const [reportComment, setReportComment] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !spotId) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    setSuccessMsg(null);
    setIsEditing(false);
    setIsConfirmingDelete(false);
    setIsReportOpen(false);
    setReportReason('NOT_EXISTS');
    setReportComment('');

    if (initialSpot && initialSpot.id === spotId) {
      setSpot({
        ...initialSpot,
        active_lobbies: [],
        total_games_count: initialSpot.games_count ?? 0,
      });
    }

    api
      .getCommunitySpotById(spotId)
      .then((res) => {
        if (cancelled) return;
        if (res.success && res.data) {
          setSpot(res.data);
          setEditName(res.data.name || '');
          setEditDesc(res.data.description || '');
          setEditSports(Array.isArray(res.data.sports) ? res.data.sports : []);
        } else {
          setError(localizeApiError(res.message, lang, pm.spotLoadError));
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(localizeApiError(err?.message, lang, pm.spotLoadError));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, spotId, initialSpot, lang, pm.spotLoadError]);

  if (!isOpen || !spotId || typeof document === 'undefined') return null;

  const toggleEditSport = (sportIdVal: string) => {
    setEditSports((prev) =>
      prev.includes(sportIdVal)
        ? prev.filter((s) => s !== sportIdVal)
        : [...prev, sportIdVal]
    );
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spot || isSavingEdit) return;
    const trimmedName = editName.trim();
    if (trimmedName.length < 3 || trimmedName.length > 60) {
      setError(pm.spotNameLengthError);
      return;
    }
    if (editSports.length === 0) {
      setError(pm.spotSportsRequiredError);
      return;
    }

    setIsSavingEdit(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.updateCommunitySpot(spot.id, {
        name: trimmedName,
        description: editDesc.trim(),
        sports: editSports,
      });
      if (res.success && res.data) {
        const updatedDetail: CommunitySpotDetail = {
          ...spot,
          ...res.data,
        };
        setSpot(updatedDetail);
        setIsEditing(false);
        setSuccessMsg(pm.spotEditSuccess);
        onSpotUpdated?.(res.data);
      } else {
        setError(localizeApiError(res.message, lang, pm.spotUpdateError));
      }
    } catch (err: any) {
      if (err?.error === 'PROFANITY_DETECTED') {
        setError(pm.profanityError);
      } else {
        setError(localizeApiError(err?.message, lang, pm.spotUpdateError));
      }
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!spot || isDeleting) return;
    setIsDeleting(true);
    setError(null);
    try {
      const res = await api.deleteCommunitySpot(spot.id);
      if (res.success) {
        onSpotDeleted?.(spot.id);
        onClose();
      } else {
        setError(localizeApiError(res.message, lang, pm.spotDeleteError));
      }
    } catch (err: any) {
      if (err?.error === 'SPOT_HAS_ACTIVE_LOBBIES') {
        setError(pm.spotDeleteActiveLobbiesError);
      } else {
        setError(localizeApiError(err?.message, lang, pm.spotDeleteError));
      }
      setIsConfirmingDelete(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!spot || isSubmittingReport) return;
    if (!api.getToken()) {
      onClose();
      onRequireAuth?.();
      return;
    }

    setIsSubmittingReport(true);
    setError(null);
    try {
      const res = await api.reportCommunitySpot(spot.id, {
        reason: reportReason,
        comment: reportComment.trim() || undefined,
      });
      if (res.success) {
        const hidden = Boolean(res.data?.hidden);
        if (hidden) {
          onSpotDeleted?.(spot.id);
          onClose();
          return;
        }
        const updated: CommunitySpotDetail = {
          ...spot,
          has_reported: true,
        };
        setSpot(updated);
        setIsReportOpen(false);
        setReportComment('');
        setSuccessMsg(pm.spotReportSentToast);
        onSpotUpdated?.(updated);
      } else {
        setError(localizeApiError(res.message, lang, pm.spotReportError));
      }
    } catch (err: any) {
      setError(localizeApiError(err?.message, lang, pm.spotReportError));
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const handleCreateHere = () => {
    if (!spot) return;
    if (!api.getToken()) {
      onClose();
      onRequireAuth?.();
      return;
    }
    if (currentUser?.active_restriction) {
      onClose();
      onRestricted?.({
        scope: currentUser.active_restriction.scope,
        reason: currentUser.active_restriction.reason,
        blockedUntil: currentUser.active_restriction.blocked_until,
      });
      return;
    }
    onClose();
    onCreateLobbyAtSpot(spot);
  };

  const reportReasonOptions: Array<{ value: CommunitySpotReportReason; label: string }> = [
    { value: 'NOT_EXISTS', label: pm.spotReportReasonNotExists },
    { value: 'DUPLICATE', label: pm.spotReportReasonDuplicate },
    { value: 'PROFANITY_SPAM', label: pm.spotReportReasonProfanity },
    { value: 'OTHER', label: pm.spotReportReasonOther },
  ];

  return createPortal(
    <div
      data-testid="community-spot-modal"
      role="dialog"
      aria-modal="true"
      aria-label={spot?.name || pm.spotCommunityBadge}
      className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[420px] max-h-[88dvh] bg-background rounded-t-[18px] sm:rounded-[14px] border border-border shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 pt-4 pb-3 border-b border-border flex items-start justify-between gap-2 bg-background">
          <div className="min-w-0 flex-1 space-y-1">
            {spot && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {spot.is_verified ? (
                  <Badge
                    data-testid="spot-verified-badge"
                    className="rounded-full px-2 py-0.5 text-[11px] font-semibold bg-mint-surface text-brand-dark border border-primary/25 gap-1"
                  >
                    <CheckCircle2 className="w-3 h-3 text-primary shrink-0" />
                    <span>{pm.spotVerifiedBadge}</span>
                  </Badge>
                ) : (
                  <Badge
                    data-testid="spot-community-badge"
                    className="rounded-full px-2 py-0.5 text-[11px] font-semibold bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE]"
                  >
                    {pm.spotCommunityBadge}
                  </Badge>
                )}
              </div>
            )}
            <h2
              data-testid="spot-modal-title"
              className="text-base font-bold text-foreground leading-6 break-words"
            >
              {spot?.name || pm.loadingOffer}
            </h2>
            {spot?.address && (
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{spot.address}</span>
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="spot-modal-close"
            onClick={onClose}
            aria-label={t.close}
            title={t.close}
            className="w-7 h-7 rounded-[8px] bg-secondary hover:bg-secondary/80 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
          {error && (
            <Alert variant="destructive" role="alert" data-testid="spot-modal-error" className="rounded-[10px]">
              <AlertCircle className="w-4 h-4" />
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {successMsg && (
            <Alert data-testid="spot-modal-success" className="bg-mint-surface border-primary/25 text-brand-dark rounded-[10px]">
              <CheckCircle2 className="w-4 h-4 text-primary" />
              <AlertDescription className="text-xs font-medium">{successMsg}</AlertDescription>
            </Alert>
          )}

          {isLoading && !spot ? (
            <div className="py-10 flex flex-col items-center gap-2 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <span className="text-xs">{pm.loadingOffer}</span>
            </div>
          ) : spot ? (
            <>
              {/* Sports & Stats */}
              <div className="bg-secondary rounded-[10px] p-3 space-y-2">
                {Array.isArray(spot.sports) && spot.sports.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {spot.sports.map((sp) => {
                      const cfg = getSportConfig(sp, undefined, lang);
                      return (
                        <Badge
                          key={sp}
                          variant="secondary"
                          className="rounded-full px-2.5 py-0.5 text-xs font-medium bg-background border border-border gap-1"
                        >
                          <span>{cfg.icon}</span>
                          <span>{cfg.label}</span>
                        </Badge>
                      );
                    })}
                  </div>
                )}

                {spot.description && !isEditing && (
                  <p className="text-xs text-foreground/90 leading-relaxed break-words">
                    {spot.description}
                  </p>
                )}

                <div className="flex items-center gap-3 text-xs text-muted-foreground pt-0.5">
                  <span>
                    {formatTemplate(pm.spotGamesCount, { count: spot.total_games_count ?? spot.games_count ?? 0 })}
                  </span>
                  <span>•</span>
                  <span>
                    {formatTemplate(pm.spotActiveCount, { count: spot.active_lobbies?.length ?? spot.active_lobbies_count ?? 0 })}
                  </span>
                </div>
              </div>

              {/* Author Inline Edit Form */}
              {isEditing && (
                <form
                  onSubmit={handleSaveEdit}
                  data-testid="spot-edit-form"
                  className="bg-secondary border border-border rounded-[10px] p-3 space-y-2.5"
                >
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground block">
                      {pm.spotNameLabel}
                    </label>
                    <Input
                      type="text"
                      data-testid="spot-edit-name-input"
                      maxLength={60}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="h-9 rounded-[8px] text-sm bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground block">
                      {pm.spotDescLabel}
                    </label>
                    <Textarea
                      rows={2}
                      maxLength={300}
                      data-testid="spot-edit-desc-input"
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className="min-h-[60px] rounded-[8px] text-xs bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground block">
                      {pm.spotSportsLabel}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {SPOT_SPORT_OPTIONS.map((opt) => {
                        const active = editSports.includes(opt.id);
                        return (
                          <Toggle
                            key={opt.id}
                            type="button"
                            variant="outline"
                            pressed={active}
                            onPressedChange={() => toggleEditSport(opt.id)}
                            className={`h-7 px-2 rounded-[8px] text-xs border gap-1 ${
                              active
                                ? 'bg-emerald-tint border-primary text-brand-dark'
                                : 'bg-background border-border text-foreground'
                            }`}
                          >
                            <span>{opt.emoji}</span>
                            <span>{localizeSportName(opt.id, lang)}</span>
                          </Toggle>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setIsEditing(false)}
                      className="flex-1 h-8 rounded-[8px] text-xs bg-background"
                    >
                      {t.cancel}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      data-testid="spot-edit-save-btn"
                      disabled={isSavingEdit}
                      className="flex-1 h-8 rounded-[8px] bg-primary hover:bg-primary/90 text-primary-foreground text-xs gap-1"
                    >
                      {isSavingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{pm.spotSaveBtn}</span>
                    </Button>
                  </div>
                </form>
              )}

              {/* Active Lobbies List */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-foreground">
                  {pm.spotActiveLobbiesTitle}
                </div>

                {!spot.active_lobbies || spot.active_lobbies.length === 0 ? (
                  <div className="bg-secondary/60 border border-border rounded-[10px] p-4 text-center space-y-1">
                    <Calendar className="w-6 h-6 text-muted-foreground/50 mx-auto" />
                    <p className="text-xs text-muted-foreground">{pm.spotActiveLobbiesEmpty}</p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {spot.active_lobbies.map((lob) => {
                      const spCfg = getSportConfig(lob.sportType, lob.customSportName, lang);
                      const dtLabel = `${formatDayMonth(lob.startTime, lang, false)}, ${formatTimeHHMM(
                        lob.startTime
                      )} – ${formatTimeHHMM(lob.endTime)}`;
                      return (
                        <button
                          key={lob.id}
                          type="button"
                          data-testid={`spot-active-lobby-${lob.id}`}
                          onClick={() => {
                            onClose();
                            onSelectLobby(lob.id);
                          }}
                          className="w-full text-left bg-secondary hover:bg-secondary/70 border border-border rounded-[10px] p-2.5 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-xs font-bold text-foreground truncate">
                              {spCfg.icon} {lob.title}
                            </div>
                            <div className="text-[11px] text-muted-foreground">{dtLabel}</div>
                          </div>
                          <Badge className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold bg-mint-surface text-brand-dark border-0 gap-1">
                            <Users className="w-3 h-3" />
                            <span>
                              {lob.approvedCount}/{lob.targetPlayers}
                            </span>
                          </Badge>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Author Actions (Edit / Delete) */}
              {(spot.can_edit || spot.can_delete) && !isEditing && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-2">
                    {spot.can_edit && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="spot-edit-btn"
                        onClick={() => {
                          setEditName(spot.name || '');
                          setEditDesc(spot.description || '');
                          setEditSports(Array.isArray(spot.sports) ? spot.sports : []);
                          setIsEditing(true);
                          setIsConfirmingDelete(false);
                        }}
                        className="flex-1 h-8 rounded-[8px] text-xs gap-1.5 border-border bg-background"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>{pm.spotEditBtn}</span>
                      </Button>
                    )}
                    {spot.can_delete && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="spot-delete-btn"
                        onClick={() => setIsConfirmingDelete((prev) => !prev)}
                        className="flex-1 h-8 rounded-[8px] text-xs gap-1.5 border-destructive/30 text-destructive hover:bg-destructive-soft bg-background"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{pm.spotDeleteBtn}</span>
                      </Button>
                    )}
                  </div>

                  {isConfirmingDelete && (
                    <div
                      data-testid="spot-delete-confirm-box"
                      className="bg-destructive-soft border border-destructive/25 rounded-[10px] p-3 space-y-2"
                    >
                      <div className="text-xs font-bold text-destructive">
                        {pm.spotDeleteConfirmTitle}
                      </div>
                      <p className="text-[11px] text-destructive/90 leading-relaxed">
                        {pm.spotDeleteConfirmDesc}
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setIsConfirmingDelete(false)}
                          disabled={isDeleting}
                          className="flex-1 h-7 rounded-[6px] text-xs bg-background"
                        >
                          {t.cancel}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          data-testid="spot-delete-confirm-btn"
                          onClick={handleConfirmDelete}
                          disabled={isDeleting}
                          className="flex-1 h-7 rounded-[6px] bg-destructive hover:bg-destructive/90 text-destructive-foreground text-xs gap-1"
                        >
                          {isDeleting && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{pm.spotDeleteConfirmBtn}</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Report Section for Non-Owners */}
              {!spot.is_owner && (
                <div className="pt-1">
                  {spot.has_reported ? (
                    <div
                      data-testid="spot-reported-badge"
                      className="w-full py-2 px-3 rounded-[8px] bg-secondary border border-border text-xs font-medium text-muted-foreground flex items-center justify-center gap-1.5"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>{pm.spotReportedBadge}</span>
                    </div>
                  ) : !isReportOpen ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid="spot-report-btn"
                      onClick={() => setIsReportOpen(true)}
                      className="w-full h-8 rounded-[8px] text-xs text-muted-foreground hover:text-destructive hover:bg-destructive-soft gap-1.5"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>{pm.spotReportBtn}</span>
                    </Button>
                  ) : (
                    <form
                      onSubmit={handleSubmitReport}
                      data-testid="spot-report-form"
                      className="bg-secondary border border-border rounded-[10px] p-3 space-y-2"
                    >
                      <div className="text-xs font-bold text-foreground">
                        {pm.spotReportTitle}
                      </div>
                      <div className="space-y-1.5">
                        {reportReasonOptions.map((opt) => (
                          <label
                            key={opt.value}
                            className="flex items-center gap-2 text-xs text-foreground cursor-pointer"
                          >
                            <input
                              type="radio"
                              name="spot-report-reason"
                              value={opt.value}
                              checked={reportReason === opt.value}
                              onChange={() => setReportReason(opt.value)}
                              className="accent-primary"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>
                      <Textarea
                        rows={2}
                        maxLength={300}
                        data-testid="spot-report-comment-input"
                        value={reportComment}
                        onChange={(e) => setReportComment(e.target.value)}
                        placeholder={pm.spotReportCommentPlaceholder}
                        className="min-h-[54px] rounded-[8px] text-xs bg-background"
                      />
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setIsReportOpen(false)}
                          disabled={isSubmittingReport}
                          className="flex-1 h-7 rounded-[6px] text-xs bg-background"
                        >
                          {t.cancel}
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          data-testid="spot-report-submit-btn"
                          disabled={isSubmittingReport}
                          className="flex-1 h-7 rounded-[6px] bg-destructive hover:bg-destructive/90 text-destructive-foreground text-xs gap-1"
                        >
                          {isSubmittingReport && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{pm.spotReportSubmit}</span>
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer CTA */}
        <div className="shrink-0 bg-secondary border-t border-border p-4 flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-9 px-3.5 rounded-[10px] bg-background hover:bg-secondary/80 border-border text-foreground text-sm font-medium shadow-none shrink-0"
          >
            {t.close}
          </Button>
          {spot && (
            <Button
              type="button"
              data-testid="spot-create-lobby-btn"
              onClick={handleCreateHere}
              className="flex-1 h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none gap-1.5"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="truncate">{pm.spotCreateLobbyCta}</span>
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
