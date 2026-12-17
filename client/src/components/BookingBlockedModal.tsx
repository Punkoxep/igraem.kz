import React from 'react';
import { RestrictionScope } from '../types';
import { Language } from '../i18n/translations';
import { BannedUserScreen } from './BannedUserScreen';

interface BookingBlockedModalProps {
  isOpen: boolean;
  onClose: () => void;
  scope?: RestrictionScope | null;
  reason?: string | null;
  blockedUntil?: string | null;
  currentLang?: Language;
}

export const BookingBlockedModal: React.FC<BookingBlockedModalProps> = ({
  isOpen,
  onClose,
  scope = 'BOOKING',
  reason,
  blockedUntil,
  currentLang,
}) => {
  return (
    <BannedUserScreen
      isOpen={isOpen}
      onClose={onClose}
      scope={scope}
      reason={reason}
      blockedUntil={blockedUntil}
      currentLang={currentLang}
    />
  );
};
