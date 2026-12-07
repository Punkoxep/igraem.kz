/**
 * Returns a safe HTTP 500 error message that hides internal error details / Prisma internals in production.
 */
export function getPublicErrorMessage(err: any, fallback = 'Внутренняя ошибка сервера'): string {
  if (process.env.NODE_ENV === 'production') {
    return fallback;
  }
  return err?.message || fallback;
}
