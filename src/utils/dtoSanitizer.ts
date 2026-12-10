/**
 * Strips physical lock identifiers and static door QR secrets from public Ground DTOs.
 */
export function sanitizePublicGround<T extends Record<string, any> | null | undefined>(ground: T): T {
  if (!ground || typeof ground !== 'object') return ground;

  const {
    ttlock_lock_id,
    ttlock_mac_address: _mac,
    qr_code_token: _qr,
    gateways,
    ...rest
  } = ground;

  const sanitized: Record<string, any> = {
    ...rest,
    has_smart_lock: Boolean(ttlock_lock_id && String(ttlock_lock_id).trim()),
  };

  if (Array.isArray(gateways)) {
    sanitized.gateways = gateways.map((gw: any) => {
      if (!gw || typeof gw !== 'object') return gw;
      const { ttlock_gateway_id: _gwId, ...gwRest } = gw;
      return gwRest;
    });
  }

  return sanitized as T;
}

/**
 * Strips private booking invite token and nested ground hardware secrets from public Booking DTOs.
 */
export function sanitizePublicBooking<T extends Record<string, any> | null | undefined>(booking: T): T {
  if (!booking || typeof booking !== 'object') return booking;

  const { invite_token: _invite, ground, ...rest } = booking;
  return {
    ...rest,
    ...(ground !== undefined ? { ground: sanitizePublicGround(ground) } : {}),
  } as T;
}
