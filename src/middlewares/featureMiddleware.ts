import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './authMiddleware';
import { isFeatureEnabled } from '../config/features';

export const requireFeature = (featureKey: string) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.user
      ? { roles: req.user.roles || (req.user.role ? [req.user.role] : ['user']) }
      : undefined;

    if (!isFeatureEnabled(featureKey, user)) {
      return res.status(403).json({
        success: false,
        message: 'Данная функция находится в бета-тестировании и доступна только тестировщикам и администраторам',
        feature: featureKey,
      });
    }
    next();
  };
};
