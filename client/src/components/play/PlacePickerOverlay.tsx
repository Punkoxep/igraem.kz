/**
 * @file PlacePickerOverlay.tsx
 * @description Map / address place picker overlay strictly matching Figma #4194:15147 («Указать место»).
 */
import React, { useState, useCallback, useEffect } from 'react';
import { ChevronLeft, Pencil, MapPin, Loader2 } from 'lucide-react';
import { CityName, Venue } from '../../types';
import { Language } from '../../i18n/translations';
import { useLanguage } from '../../i18n/LanguageContext';
import { getCityCoords } from '../../i18n/helpers';
import { isGenericAddress } from '../../utils/geo';
import { MapView } from '../MapView';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface PlacePickerOverlayProps {
  currentCity: CityName;
  venues: Venue[];
  initialVenue?: Venue | null;
  initialCustomPoint?: { lat: number; lng: number; address?: string } | null;
  userCoords?: { lat: number; lng: number } | null;
  currentLang: Language;
  onBack: () => void;
  onConfirmVenue: (venue: Venue) => void;
  onConfirmCustomPoint: (coords: { lat: number; lng: number; address: string }) => void;
}

export const PlacePickerOverlay: React.FC<PlacePickerOverlayProps> = ({
  currentCity,
  venues,
  initialVenue,
  initialCustomPoint,
  userCoords,
  currentLang,
  onBack,
  onConfirmVenue,
  onConfirmCustomPoint,
}) => {
  const { t } = useLanguage(currentLang);
  const cityConfig = getCityCoords(currentCity);

  const [pendingPoint, setPendingPoint] = useState<{
    lat: number;
    lng: number;
    address: string;
    isGeocoding: boolean;
  } | null>(
    initialCustomPoint
      ? {
          lat: initialCustomPoint.lat,
          lng: initialCustomPoint.lng,
          address:
            initialCustomPoint.address ||
            `${t.utils.coordsLabel} ${initialCustomPoint.lat.toFixed(5)}, ${initialCustomPoint.lng.toFixed(5)}`,
          isGeocoding: false,
        }
      : null
  );

  const [selectedVenueId, setSelectedVenueId] = useState<string>(initialVenue?.id || '');
  const [isManualOpen, setIsManualOpen] = useState<boolean>(false);
  const [manualAddress, setManualAddress] = useState<string>(initialCustomPoint?.address || '');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedVenueId(initialVenue?.id || '');
    setManualAddress(initialCustomPoint?.address || '');
  }, [initialVenue, initialCustomPoint]);

  const handlePendingPointChange = useCallback(
    (pt: { lat: number; lng: number; address: string; isGeocoding: boolean } | null) => {
      if (!pt) return;
      setPendingPoint(pt);
      setSelectedVenueId('');
      setValidationError(null);
      if (pt.address && !isGenericAddress(pt.address)) {
        setManualAddress(pt.address);
      }
    },
    []
  );

  const selectedVenue = venues.find((v) => v.id === selectedVenueId) || null;

  const displayAddress = selectedVenue
    ? `${selectedVenue.title}, ${selectedVenue.address}`
    : manualAddress.trim() ||
      pendingPoint?.address ||
      t.playMod.selectPointOrAddress;

  const canConfirm = Boolean(selectedVenue || manualAddress.trim() || pendingPoint);

  const handleConfirm = () => {
    if (selectedVenue) {
      onConfirmVenue(selectedVenue);
      return;
    }

    const trimmedAddr = manualAddress.trim();
    if (pendingPoint) {
      onConfirmCustomPoint({
        lat: pendingPoint.lat,
        lng: pendingPoint.lng,
        address: trimmedAddr || pendingPoint.address,
      });
      return;
    }

    if (trimmedAddr) {
      onConfirmCustomPoint({
        lat: userCoords?.lat ?? cityConfig.lat,
        lng: userCoords?.lng ?? cityConfig.lng,
        address: trimmedAddr,
      });
      return;
    }

    setValidationError(t.playMod.tapMapOrEnterAddress);
  };

  return (
    <div
      data-testid="place-picker-overlay"
      className="flex-1 flex flex-col min-h-0 w-full h-full bg-secondary overflow-hidden animate-fade-in"
    >
      {/* Top Bar matching Figma #4194:15289 */}
      <div className="shrink-0 bg-background border-b border-border px-3 py-2.5 flex items-center justify-between gap-2 relative z-20">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="pick-place-back-btn"
          onClick={onBack}
          className="h-8 px-2.5 rounded-[10px] bg-background border-border text-foreground text-sm font-medium gap-1 shadow-none shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>{t.back}</span>
        </Button>

        <h2 className="text-lg font-bold text-foreground text-center truncate pointer-events-none">
          {t.play.pickPlace}
        </h2>

        <div className="w-20 shrink-0" />
      </div>

      {/* Interactive Map Canvas */}
      <div className="flex-1 relative min-h-0 overflow-hidden">
        <MapView
          currentCity={currentCity}
          venues={venues}
          selectedVenue={selectedVenue}
          onSelectVenue={(v) => {
            setSelectedVenueId(v.id);
            setManualAddress('');
            setPendingPoint(null);
            setValidationError(null);
          }}
          onOpenVenue={() => {}}
          userCoords={userCoords}
          isPickingMapPoint={true}
          hideDefaultPickerOverlay={true}
          onPendingPointChange={handlePendingPointChange}
          onCancelPickMapPoint={onBack}
        />

        {/* Subtle visual crosshair / drop-pin hint when no point picked yet */}
        {!pendingPoint && !selectedVenue && (
          <div className="pointer-events-none absolute top-3 left-3 right-3 flex justify-center z-10">
            <div className="bg-background/95 border border-border rounded-full px-3 py-1.5 shadow-sm flex items-center gap-1.5 text-xs font-medium text-foreground">
              <MapPin className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>{t.playMod.tapMapHint}</span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Footer matching Figma #4194:15267 */}
      <div className="shrink-0 bg-background border-t border-border p-4 flex flex-col gap-2 z-20">
        <div className="text-base font-semibold text-foreground text-center truncate flex items-center justify-center gap-1.5">
          {pendingPoint?.isGeocoding && (
            <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
          )}
          <span className="truncate">{displayAddress}</span>
        </div>

        {validationError && (
          <p className="text-xs text-destructive text-center font-medium">{validationError}</p>
        )}

        {isManualOpen && (
          <div className="space-y-2 pt-1 pb-1 animate-fade-in">
            <Input
              type="text"
              data-testid="pick-place-address-input"
              maxLength={120}
              value={manualAddress}
              onChange={(e) => {
                setManualAddress(e.target.value);
                if (e.target.value.trim()) setSelectedVenueId('');
                setValidationError(null);
              }}
              placeholder={t.playMod.landmarkPlaceholder}
              className="h-9 rounded-[10px] bg-background border-border text-sm"
            />
            {venues.length > 0 && (
              <select
                data-testid="pick-place-venue-select"
                value={selectedVenueId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedVenueId(id);
                  if (id) setManualAddress('');
                  setValidationError(null);
                }}
                className="w-full h-9 px-3 rounded-[10px] bg-secondary border border-border text-xs font-medium text-foreground outline-none focus:border-primary"
              >
                <option value="">{t.playMod.orSelectCourtOption}</option>
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} ({v.address})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        <Button
          type="button"
          variant="outline"
          data-testid="pick-place-manual-btn"
          onClick={() => setIsManualOpen((prev) => !prev)}
          className="w-full h-9 rounded-[10px] bg-background hover:bg-secondary/60 border-border text-foreground text-sm font-medium gap-1.5 shadow-none"
        >
          <Pencil className="w-4 h-4" />
          <span>{t.play.enterAddress}</span>
        </Button>

        <Button
          type="button"
          data-testid="pick-place-confirm-btn"
          disabled={!canConfirm}
          onClick={handleConfirm}
          className="w-full h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none disabled:opacity-50"
        >
          {t.play.confirmPlace}
        </Button>
      </div>
    </div>
  );
};
