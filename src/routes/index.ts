import { Router } from 'express';
import { AuthController } from '../controllers/authController';
import { GroundsController } from '../controllers/groundsController';
import { CitiesController } from '../controllers/citiesController';
import { BookingsController } from '../controllers/bookingsController';
import { LocksController } from '../controllers/locksController';
import { AdminController } from '../controllers/adminController';
import { NotificationsController } from '../controllers/notificationsController';
import { IssuesController } from '../controllers/issuesController';
import { EventsController } from '../controllers/eventsController';
import { AdminEventsController } from '../controllers/adminEventsController';
import { LobbiesController } from '../controllers/lobbiesController';
import { InAppNotificationsController } from '../controllers/inAppNotificationsController';
import { TeamsController } from '../controllers/teamsController';
import { TournamentsController } from '../controllers/tournamentsController';
import { MatchesController } from '../controllers/matchesController';
import { ReliabilityController } from '../controllers/reliabilityController';
import { CommunitySpotsController } from '../controllers/communitySpotsController';
import { authenticateJwt, optionalAuthenticateJwt, requireAdmin } from '../middlewares/authMiddleware';
import { authRateLimiter, lockRateLimiter, createContentRateLimiter } from '../middlewares/rateLimitMiddleware';
import { requireFeature } from '../middlewares/featureMiddleware';
import { FEATURES, isFeatureEnabled } from '../config/features';
import { validateIIN } from '../utils/iinValidator';

const router = Router();

// --- Notifications & Web Push Routes ---
router.get('/notifications/vapid-key', NotificationsController.getVapidKey as any);
router.get('/notifications/vapid-public-key', NotificationsController.getVapidKey as any);
router.get('/notifications/status', authenticateJwt, NotificationsController.getStatus as any);
router.post('/notifications/subscribe', authenticateJwt, NotificationsController.subscribe as any);
router.post('/push/subscribe', authenticateJwt, NotificationsController.subscribe as any);
router.post('/notifications/unsubscribe', authenticateJwt, NotificationsController.unsubscribe as any);
router.post('/push/unsubscribe', authenticateJwt, NotificationsController.unsubscribe as any);
router.post('/notifications/toggle-reminders', authenticateJwt, NotificationsController.toggleReminders as any);
router.post('/notifications/test-push', authenticateJwt, NotificationsController.sendTestPush as any);

// --- Auth & User Registration Routes ---
router.post('/auth/register', authRateLimiter, AuthController.register as any);
router.post('/users/register', authRateLimiter, AuthController.register as any);
router.post('/auth/google', authRateLimiter, AuthController.googleAuth as any);
router.post('/auth/complete-profile', authenticateJwt, AuthController.completeProfile as any);
router.post('/auth/login', authRateLimiter, AuthController.login as any);
router.post('/auth/forgot-password', authRateLimiter, AuthController.forgotPassword as any);
router.post('/auth/reset-password', authRateLimiter, AuthController.resetPassword as any);
router.get('/auth/me', authenticateJwt, AuthController.getMe as any);

// --- User Profile & Email Verification Routes ---
router.post('/user/send-email-verification', authRateLimiter, authenticateJwt, AuthController.sendEmailVerification as any);
router.post('/user/verify-email', authRateLimiter, authenticateJwt, AuthController.verifyEmail as any);
router.post('/auth/send-email-verification', authRateLimiter, authenticateJwt, AuthController.sendEmailVerification as any);
router.post('/auth/verify-email', authRateLimiter, authenticateJwt, AuthController.verifyEmail as any);
router.patch('/user/iin', authenticateJwt, AuthController.updateIin as any);
router.post('/user/iin', authenticateJwt, AuthController.updateIin as any);
router.patch('/user/avatar', authenticateJwt, AuthController.updateAvatar as any);
router.post('/user/avatar', authenticateJwt, AuthController.updateAvatar as any);

// --- IIN Validation Utility Endpoint ---
router.post('/iin/validate', (req, res) => {
  const { iin } = req.body;
  const result = validateIIN(iin);
  return res.json({ success: result.isValid, data: result });
});

// --- Cities Catalog Routes ---
router.get('/cities', CitiesController.getPublicCities as any);

// --- Sports Grounds Routes ---
router.get('/grounds/available', GroundsController.getAvailableGrounds as any);
router.get('/grounds', GroundsController.getAllGrounds as any);
router.post('/grounds', authenticateJwt, requireAdmin, GroundsController.createGround as any);
router.put('/grounds/:id', authenticateJwt, requireAdmin, GroundsController.updateGround as any);
router.put('/courts/:id', authenticateJwt, requireAdmin, GroundsController.updateGround as any);
router.get('/grounds/qr/:qr_code_token', optionalAuthenticateJwt, GroundsController.getGroundByQrToken as any);
router.post('/grounds/:id/reviews', authenticateJwt, GroundsController.addReview as any);

// --- Bookings & Slot Management Routes ---
router.get('/bookings/occupied', BookingsController.getOccupiedSlots as any);
router.get('/grounds/:id/slots', BookingsController.getOccupiedSlots as any);
router.get('/bookings', BookingsController.getAllBookings as any);
router.get('/bookings/all', BookingsController.getAllBookings as any);
router.get('/bookings/open-matchmaking', BookingsController.getOpenMatchmakingBookings as any);
router.post('/bookings', authenticateJwt, BookingsController.createBooking as any);
router.patch('/bookings/:id/matchmaking-settings', authenticateJwt, BookingsController.updateMatchmakingSettings as any);
router.get('/bookings/my', authenticateJwt, BookingsController.getMyBookings as any);
router.get('/bookings/my-active', authenticateJwt, BookingsController.getMyActiveBookings as any);
router.post('/bookings/:id/cancel', authenticateJwt, BookingsController.cancelBooking as any);
router.delete('/bookings/:id', authenticateJwt, BookingsController.cancelBooking as any);
router.post('/bookings/:id/extend', authenticateJwt, BookingsController.extendBooking as any);
router.post('/bookings/:id/complete', authenticateJwt, lockRateLimiter, BookingsController.completeBooking as any);
router.post('/bookings/:id/finish', authenticateJwt, lockRateLimiter, BookingsController.completeBooking as any);
router.post('/bookings/:id/leave', authenticateJwt, BookingsController.leaveBooking as any);
router.delete('/bookings/:id/leave', authenticateJwt, BookingsController.leaveBooking as any);
router.delete('/bookings/:id/participants/me', authenticateJwt, BookingsController.leaveBooking as any);
router.delete('/bookings/:bookingId/guests/:guestId', authenticateJwt, BookingsController.removeGuest as any);
router.post('/bookings/:id/invite-link', authenticateJwt, BookingsController.getInviteLink as any);
router.get('/invitations/:token', BookingsController.getInvitationByToken as any);
router.post('/invitations/:token/accept', authenticateJwt, BookingsController.acceptInvitation as any);

// --- Matchmaking & Slot Join Requests Routes ---
router.get('/matchmaking/open', BookingsController.getOpenMatchmakingBookings as any);
router.post('/matchmaking/join-requests', authenticateJwt, BookingsController.requestJoinSlot as any);
router.post('/matchmaking/join-requests/:id/approve', authenticateJwt, (req: any, res: any, next: any) => {
  req.params.requestId = req.params.id;
  req.body.status = 'APPROVED';
  return (BookingsController.respondJoinRequest as any)(req, res, next);
});
router.post('/matchmaking/join-requests/:id/reject', authenticateJwt, (req: any, res: any, next: any) => {
  req.params.requestId = req.params.id;
  req.body.status = 'REJECTED';
  return (BookingsController.respondJoinRequest as any)(req, res, next);
});

// Standard Join Requests Routes
router.post('/join-requests', authenticateJwt, BookingsController.requestJoinSlot as any);
router.get('/join-requests/my', authenticateJwt, BookingsController.getMyJoinRequests as any);
router.get('/join-requests/incoming', authenticateJwt, BookingsController.getHostIncomingRequests as any);
router.get('/join-requests', authenticateJwt, BookingsController.getHostIncomingRequests as any);
router.get('/requests/incoming', authenticateJwt, BookingsController.getHostIncomingRequests as any);
router.get('/requests', authenticateJwt, BookingsController.getHostIncomingRequests as any);
router.patch('/join-requests/:id/approve', authenticateJwt, (req: any, res: any, next: any) => {
  req.params.requestId = req.params.id;
  req.body.status = 'APPROVED';
  return (BookingsController.respondJoinRequest as any)(req, res, next);
});
router.post('/join-requests/:id/approve', authenticateJwt, (req: any, res: any, next: any) => {
  req.params.requestId = req.params.id;
  req.body.status = 'APPROVED';
  return (BookingsController.respondJoinRequest as any)(req, res, next);
});
router.patch('/join-requests/:id/reject', authenticateJwt, (req: any, res: any, next: any) => {
  req.params.requestId = req.params.id;
  req.body.status = 'REJECTED';
  return (BookingsController.respondJoinRequest as any)(req, res, next);
});
router.post('/join-requests/:id/reject', authenticateJwt, (req: any, res: any, next: any) => {
  req.params.requestId = req.params.id;
  req.body.status = 'REJECTED';
  return (BookingsController.respondJoinRequest as any)(req, res, next);
});

router.get('/bookings/requests', authenticateJwt, BookingsController.getHostIncomingRequests as any);
router.get('/bookings/my-requests-incoming', authenticateJwt, BookingsController.getHostIncomingRequests as any);
router.get('/bookings/:id/participants', authenticateJwt, BookingsController.getBookingParticipants as any);
router.post('/bookings/:id/request-join', authenticateJwt, BookingsController.requestJoinSlot as any);
router.post('/bookings/:id/join-request', authenticateJwt, BookingsController.requestJoinSlot as any);
router.get('/bookings/:id/requests', authenticateJwt, BookingsController.getBookingJoinRequests as any);
router.get('/bookings/:id/join-requests', authenticateJwt, BookingsController.getBookingJoinRequests as any);
router.post('/bookings/requests/:requestId/respond', authenticateJwt, BookingsController.respondJoinRequest as any);
router.post('/bookings/requests/:requestId/approve', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'APPROVED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });
router.post('/bookings/requests/:requestId/accept', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'APPROVED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });
router.post('/bookings/requests/:requestId/reject', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'REJECTED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });
router.post('/bookings/join-requests/:requestId/accept', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'APPROVED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });
router.post('/bookings/join-requests/:requestId/reject', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'REJECTED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });
router.post('/bookings/:id/requests/:requestId/approve', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'APPROVED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });
router.post('/bookings/:id/join-requests/:requestId/accept', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'APPROVED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });
router.post('/bookings/:id/join-requests/:requestId/reject', authenticateJwt, (req: any, res: any, next: any) => { req.body.status = 'REJECTED'; return (BookingsController.respondJoinRequest as any)(req, res, next); });

// --- Dynamic QR & Spontaneous Check-in ---
router.post('/bookings/spontaneous-join', authenticateJwt, BookingsController.spontaneousQrCheckIn as any);
router.post('/grounds/qr-check-in', authenticateJwt, BookingsController.spontaneousQrCheckIn as any);

// --- TTLock Developer Webhook & Callback Validation Endpoint ---
router.all('/ttlock/callback', (req, res) => {
  console.log(`[TTLock Webhook] Received ${req.method} request on /api/v1/ttlock/callback:`, req.method === 'GET' ? req.query : req.body);
  return res.status(200).send('OK');
});

// --- Hybrid Door Entry Access Control (TTLock) ---
router.get('/locks/status', LocksController.getLockStatus as any);
router.get('/locks/:lockId/status', LocksController.getLockStatus as any);
router.post('/locks/open', authenticateJwt, lockRateLimiter, LocksController.unlockByAppButton as any);
router.post('/locks/unlock', authenticateJwt, lockRateLimiter, LocksController.unlockByAppButton as any);
router.post('/locks/:id/unlock', authenticateJwt, lockRateLimiter, LocksController.unlockByAppButton as any);
router.post('/bookings/:id/unlock', authenticateJwt, lockRateLimiter, LocksController.unlockByAppButton as any);
router.post('/ttlock/unlock', authenticateJwt, lockRateLimiter, LocksController.unlockByAppButton as any);
router.post('/open-door', authenticateJwt, lockRateLimiter, LocksController.unlockByAppButton as any);
router.post('/locks/unlock-button', authenticateJwt, lockRateLimiter, LocksController.unlockByAppButton as any);
router.post('/locks/unlock-qr', authenticateJwt, lockRateLimiter, LocksController.unlockByDoorQr as any);
router.get('/locks/active-access', authenticateJwt, LocksController.getActiveAccess as any);

// --- Events & Tournaments Routes (Feature Gated: events_tournaments) ---
router.post('/events/apply', authenticateJwt, requireFeature('events_tournaments'), EventsController.apply as any);
router.get(['/events', '/events/approved'], optionalAuthenticateJwt, EventsController.getApprovedEvents as any);
router.get('/events/ground/:groundId', optionalAuthenticateJwt, EventsController.getGroundEvents as any);
router.get('/events/my/organized', authenticateJwt, requireFeature('events_tournaments'), EventsController.getMyOrganized as any);
router.get('/events/my/participating', authenticateJwt, requireFeature('events_tournaments'), EventsController.getMyParticipating as any);
router.get('/events/:id', optionalAuthenticateJwt, EventsController.getById as any);
router.post('/events/:id/join', authenticateJwt, requireFeature('events_tournaments'), EventsController.join as any);

// --- Admin Events & Tournaments Management ---
router.get('/admin/events', authenticateJwt, requireAdmin, AdminEventsController.listEvents as any);
router.patch('/admin/events/:id', authenticateJwt, requireAdmin, AdminEventsController.updateEvent as any);
router.put('/admin/events/:id', authenticateJwt, requireAdmin, AdminEventsController.updateEvent as any);
router.delete('/admin/events/:id/participants/:userId', authenticateJwt, requireAdmin, AdminEventsController.removeParticipant as any);

// --- Admin & Gateway Health Monitoring Routes (Strict RBAC Protected) ---
router.get('/admin/locks/status', authenticateJwt, requireAdmin, LocksController.getLockStatus as any);
router.get('/admin/locks/:lockId/status', authenticateJwt, requireAdmin, LocksController.getLockStatus as any);
router.get('/admin/ttlock/locks', authenticateJwt, requireAdmin, AdminController.getTTLockLocks as any);
router.get('/admin/ttlock/fleet', authenticateJwt, requireAdmin, AdminController.getTTLockFleet as any);
router.post('/admin/ttlock/sync', authenticateJwt, requireAdmin, AdminController.syncTTLockFleet as any);
router.post('/admin/ttlock/locks/:lockId/check', authenticateJwt, requireAdmin, AdminController.checkTTLockLock as any);
router.post('/admin/ttlock/locks/:lockId/test-unlock', authenticateJwt, requireAdmin, lockRateLimiter, AdminController.testUnlockTTLockLock as any);
router.post('/admin/locks/force-unlock', authenticateJwt, requireAdmin, LocksController.forceUnlockByAdmin as any);
router.post('/ttlock/force-unlock', authenticateJwt, requireAdmin, LocksController.forceUnlockByAdmin as any);
router.post('/locks/force-unlock', authenticateJwt, requireAdmin, LocksController.forceUnlockByAdmin as any);
router.get('/admin/gateways', authenticateJwt, requireAdmin, AdminController.getGatewayStatus as any);
router.post('/admin/gateways/toggle', authenticateJwt, requireAdmin, AdminController.toggleGatewayStatus as any);
router.get('/admin/lock-logs', authenticateJwt, requireAdmin, AdminController.getLockLogs as any);
router.get('/admin/stats', authenticateJwt, requireAdmin, AdminController.getSystemStats as any);

// --- Admin Analytics & Metrics Routes ---
router.get('/analytics/akimat', authenticateJwt, requireAdmin, AdminController.getAkimatAnalytics as any);
router.get('/admin/analytics/akimat', authenticateJwt, requireAdmin, AdminController.getAkimatAnalytics as any);
router.get('/admin/analytics/overview', authenticateJwt, requireAdmin, AdminController.getAnalyticsOverview as any);
router.get('/admin/analytics/venues/:venueId/heatmap', authenticateJwt, requireAdmin, AdminController.getVenueHeatmap as any);
router.get('/admin/analytics/venues/:venueId/players', authenticateJwt, requireAdmin, AdminController.getVenuePlayersAnalytics as any);
router.get('/admin/grounds/:groundId/slots/:slotTime/bookings', authenticateJwt, requireAdmin, AdminController.getSlotBookings as any);
router.get('/admin/venues/:venueId/slots/:slotTime/bookings', authenticateJwt, requireAdmin, AdminController.getSlotBookings as any);
router.post('/admin/bookings/:id/cancel', authenticateJwt, requireAdmin, AdminController.adminCancelBooking as any);
router.get('/admin/cities', authenticateJwt, requireAdmin, CitiesController.getAdminCities as any);
router.post('/admin/cities', authenticateJwt, requireAdmin, CitiesController.createAdminCity as any);
router.put('/admin/cities/:id', authenticateJwt, requireAdmin, CitiesController.updateAdminCity as any);
router.get('/admin/grounds', authenticateJwt, requireAdmin, GroundsController.getAdminGrounds as any);
router.post('/admin/grounds', authenticateJwt, requireAdmin, GroundsController.createGround as any);
router.put('/admin/grounds/:id', authenticateJwt, requireAdmin, GroundsController.updateGround as any);
router.put('/admin/courts/:id', authenticateJwt, requireAdmin, GroundsController.updateGround as any);
router.patch('/admin/grounds/:id/status', authenticateJwt, requireAdmin, GroundsController.updateGroundStatus as any);
router.post('/admin/bookings/check-noshows', authenticateJwt, requireAdmin, BookingsController.checkNoShows as any);
router.get('/admin/bans', authenticateJwt, requireAdmin, AdminController.getBansList as any);

// --- Admin Users Management Endpoints ---
router.get('/admin/users', authenticateJwt, requireAdmin, AdminController.getUsersList as any);
router.get('/users', authenticateJwt, requireAdmin, AdminController.getUsersList as any);
router.patch('/admin/users/:id/status', authenticateJwt, requireAdmin, AdminController.updateUserStatus as any);
router.post('/admin/users/:id/status', authenticateJwt, requireAdmin, AdminController.updateUserStatus as any);
router.patch('/admin/users/:id/role', authenticateJwt, requireAdmin, AdminController.updateUserRole as any);
router.post('/admin/users/:id/role', authenticateJwt, requireAdmin, AdminController.updateUserRole as any);
router.patch('/admin/users/:id/roles', authenticateJwt, requireAdmin, AdminController.updateUserRoles as any);
router.post('/admin/users/:id/roles', authenticateJwt, requireAdmin, AdminController.updateUserRoles as any);
router.post('/admin/users/:id/reset-password', authenticateJwt, requireAdmin, AdminController.adminResetPassword as any);
router.patch('/admin/users/:id/email', authenticateJwt, requireAdmin, AdminController.updateUserEmail as any);
router.post('/admin/users/:id/email', authenticateJwt, requireAdmin, AdminController.updateUserEmail as any);
router.post('/admin/users/:userId/ban', authenticateJwt, requireAdmin, AdminController.banUser as any);
router.post('/admin/users/:userId/unban', authenticateJwt, requireAdmin, AdminController.unbanUser as any);

// --- Player Reliability, Disputes & Admin Controls Routes ---
router.get('/reliability/me', authenticateJwt, ReliabilityController.getMyReliability as any);
router.get('/users/:id/reliability', optionalAuthenticateJwt, ReliabilityController.getPublicUserReliability as any);
router.post('/reliability/reviews/:reviewId/dispute', authenticateJwt, ReliabilityController.disputeAttendanceReview as any);
router.get('/admin/reliability/disputes', authenticateJwt, requireAdmin, ReliabilityController.getAdminDisputes as any);
router.post('/admin/reliability/disputes/:reviewId/resolve', authenticateJwt, requireAdmin, ReliabilityController.resolveAdminDispute as any);
router.post('/admin/users/:id/reliability-adjust', authenticateJwt, requireAdmin, ReliabilityController.adminAdjustReliability as any);

// --- Feature Flags Endpoints ---
router.get('/features', (req: any, res: any) => {
  const user = req.user ? { roles: req.user.roles || (req.user.role ? [req.user.role] : ['user']) } : undefined;
  const featuresList = Object.values(FEATURES).map((f) => ({
    ...f,
    isEnabled: isFeatureEnabled(f.key, user),
  }));
  return res.json({ success: true, data: featuresList });
});

// --- Teams & Roster Management Routes ---
router.post('/teams', authenticateJwt, TeamsController.createTeam as any);
router.get('/teams', optionalAuthenticateJwt, TeamsController.getTeams as any);
router.get('/teams/my', authenticateJwt, TeamsController.getMyTeams as any);
router.get('/teams/by-invite/:inviteCode', TeamsController.getTeamByInvite as any);
router.get('/teams/:id', optionalAuthenticateJwt, TeamsController.getTeamById as any);
router.post('/teams/join/:inviteCode', authenticateJwt, TeamsController.joinTeamByInvite as any);
router.delete('/teams/:id/roster/:userId', authenticateJwt, TeamsController.removeRosterMember as any);
router.patch('/teams/:id/roster/:userId', authenticateJwt, TeamsController.updateRosterMember as any);

// --- Tournament Engine Routes ---
router.post('/tournaments', authenticateJwt, TournamentsController.createTournament as any);
router.get('/tournaments', optionalAuthenticateJwt, TournamentsController.getTournaments as any);
router.get('/tournaments/:id', optionalAuthenticateJwt, TournamentsController.getTournamentById as any);
router.put('/tournaments/:id', authenticateJwt, TournamentsController.updateTournament as any);
router.patch('/tournaments/:id', authenticateJwt, TournamentsController.updateTournament as any);
router.delete('/tournaments/:id', authenticateJwt, TournamentsController.deleteTournament as any);
router.post('/tournaments/:id/teams/manual', authenticateJwt, TournamentsController.manualAddTeam as any);
router.delete('/tournaments/:id/teams/:teamId', authenticateJwt, TournamentsController.removeTeamFromTournament as any);
router.post('/tournaments/:id/apply', authenticateJwt, TournamentsController.applyTeam as any);
router.get('/tournaments/:id/applications', authenticateJwt, TournamentsController.getApplications as any);
router.patch('/tournaments/:id/applications/:appId', authenticateJwt, TournamentsController.updateApplicationStatus as any);
router.put('/tournaments/:id/applications/:appId', authenticateJwt, TournamentsController.updateApplicationStatus as any);
router.patch('/tournaments/:id/roster/:rosterId/verify', authenticateJwt, TournamentsController.verifyPlayerPhoto as any);
router.post('/tournaments/:id/generate-bracket', authenticateJwt, TournamentsController.generateBracket as any);
router.get('/tournaments/:id/standings', TournamentsController.getStandings as any);

// --- Tournament Matches & Referee Console Routes ---
router.get('/matches/:id', optionalAuthenticateJwt, MatchesController.getMatchById as any);
router.post('/matches/:id/action', authenticateJwt, MatchesController.handleMatchAction as any);

// --- Issue Reports & User Complaints Routes ---
router.post('/issues', authenticateJwt, createContentRateLimiter, IssuesController.createIssue as any);
router.post('/reports', authenticateJwt, createContentRateLimiter, IssuesController.createIssue as any);
router.get('/admin/issues', authenticateJwt, requireAdmin, IssuesController.getAdminIssues as any);
router.get('/admin/reports', authenticateJwt, requireAdmin, IssuesController.getAdminIssues as any);
router.patch('/admin/issues/:id', authenticateJwt, requireAdmin, IssuesController.updateAdminIssueStatus as any);
router.patch('/admin/reports/:id', authenticateJwt, requireAdmin, IssuesController.updateAdminIssueStatus as any);
router.post('/admin/issues/:id/status', authenticateJwt, requireAdmin, IssuesController.updateAdminIssueStatus as any);
router.post('/admin/reports/:id/status', authenticateJwt, requireAdmin, IssuesController.updateAdminIssueStatus as any);
router.post('/admin/issues/:id/reply', authenticateJwt, requireAdmin, IssuesController.replyToIssue as any);
router.post('/admin/reports/:id/reply', authenticateJwt, requireAdmin, IssuesController.replyToIssue as any);
router.get('/reports/unread-replies', authenticateJwt, IssuesController.getUnreadReplies as any);
router.get('/issues/unread-replies', authenticateJwt, IssuesController.getUnreadReplies as any);
router.patch('/reports/:id/mark-reply-read', authenticateJwt, IssuesController.markReplyRead as any);
router.patch('/issues/:id/mark-reply-read', authenticateJwt, IssuesController.markReplyRead as any);
router.post('/reports/:id/mark-reply-read', authenticateJwt, IssuesController.markReplyRead as any);
router.post('/issues/:id/mark-reply-read', authenticateJwt, IssuesController.markReplyRead as any);

// --- Pickup Games / Matchmaking (Lobbies) Routes ---
router.post('/lobbies', authenticateJwt, createContentRateLimiter, LobbiesController.createLobby as any);
router.get('/lobbies', optionalAuthenticateJwt, LobbiesController.getLobbies as any);
router.get('/lobbies/my', authenticateJwt, LobbiesController.getMyLobbies as any);
router.get('/lobbies/:id', optionalAuthenticateJwt, LobbiesController.getLobbyById as any);
router.post('/lobbies/invite/:inviteCode', authenticateJwt, LobbiesController.joinByInviteCode as any);
router.post('/lobbies/:id/request', authenticateJwt, LobbiesController.requestJoin as any);
router.patch('/lobbies/:id/participants/:userId', authenticateJwt, LobbiesController.respondParticipant as any);
router.post('/lobbies/:id/cancel', authenticateJwt, LobbiesController.cancelLobby as any);
router.post('/lobbies/:id/verify', authenticateJwt, LobbiesController.verifyGame as any);
router.post('/lobbies/:id/report-organizer-noshow', authenticateJwt, LobbiesController.reportOrganizerNoShow as any);
router.get('/lobbies/:id/messages', authenticateJwt, LobbiesController.getMessages as any);
router.post('/lobbies/:id/messages', authenticateJwt, LobbiesController.postMessage as any);
router.post('/lobbies/:id/leave', authenticateJwt, LobbiesController.leaveLobby as any);

// --- In-App Notifications Routes ---
router.get('/in-app-notifications', authenticateJwt, InAppNotificationsController.getMyNotifications as any);
router.patch('/in-app-notifications/read-all', authenticateJwt, InAppNotificationsController.markAllAsRead as any);
router.patch('/in-app-notifications/:id/read', authenticateJwt, InAppNotificationsController.markAsRead as any);
router.get('/notifications', authenticateJwt, InAppNotificationsController.getMyNotifications as any);
router.patch('/notifications/read-all', authenticateJwt, InAppNotificationsController.markAllAsRead as any);
router.patch('/notifications/:id/read', authenticateJwt, InAppNotificationsController.markAsRead as any);

// --- Community Spots ("Народные площадки в Сыграем") Routes ---
router.get('/community-spots/nearby', optionalAuthenticateJwt, CommunitySpotsController.getNearbySpots as any);
router.get('/community-spots', optionalAuthenticateJwt, CommunitySpotsController.getSpots as any);
router.get('/community-spots/:id', optionalAuthenticateJwt, CommunitySpotsController.getSpotById as any);
router.post('/community-spots', authenticateJwt, CommunitySpotsController.createSpot as any);
router.patch('/community-spots/:id', authenticateJwt, CommunitySpotsController.updateSpot as any);
router.delete('/community-spots/:id', authenticateJwt, CommunitySpotsController.deleteSpot as any);
router.post('/community-spots/:id/report', authenticateJwt, CommunitySpotsController.reportSpot as any);

// --- Admin Community Spots Post-Moderation Routes ---
router.get('/admin/community-spots', authenticateJwt, requireAdmin, CommunitySpotsController.getAdminSpots as any);
router.patch('/admin/community-spots/:id', authenticateJwt, requireAdmin, CommunitySpotsController.adminUpdateSpot as any);
router.post('/admin/community-spots/:id/merge', authenticateJwt, requireAdmin, CommunitySpotsController.adminMergeSpot as any);
router.delete('/admin/community-spots/:id', authenticateJwt, requireAdmin, CommunitySpotsController.adminDeleteSpot as any);

export default router;
