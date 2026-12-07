import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import router from './routes';
import { ENV } from './config/env';
import { securityHeadersMiddleware } from './middlewares/securityHeadersMiddleware';
import { getPublicErrorMessage } from './utils/errorHandler';

const app = express();

// Running behind Cloudflare Tunnel / reverse proxy
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(securityHeadersMiddleware);

const normalizeOrigin = (val: string) => val.trim().replace(/\/+$/, '').toLowerCase();
const allowedOrigins = new Set(
  [
    ENV.FRONTEND_URL,
    'https://igraem.kz',
    'https://www.igraem.kz',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5173',
  ]
    .filter(Boolean)
    .map(normalizeOrigin)
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        return callback(null, true);
      }
      if (allowedOrigins.has(normalizeOrigin(origin))) {
        return callback(null, true);
      }
      const corsErr: any = new Error('Not allowed by CORS');
      corsErr.status = 403;
      corsErr.code = 'CORS_NOT_ALLOWED';
      return callback(corsErr);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  })
);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Dedicated route for Interactive Web Test & Admin Dashboard (TTLock Mock toggle, Gateways, IIN Validator, Akimat Dashboard, Events Moderation)
app.get(['/admin', '/admin/events', '/dashboard', '/test-dashboard'], (req, res) => {
  const srcPath = path.resolve(process.cwd(), 'src', 'public', 'index.html');
  const distPath = path.join(__dirname, 'public', 'index.html');
  const targetPath = fs.existsSync(srcPath) ? srcPath : distPath;
  res.sendFile(targetPath);
});

// Serve static React frontend files from client/dist (if built) or public
const clientDistPath = path.join(__dirname, '../client/dist');
app.use(express.static(clientDistPath));
const srcPublicDir = path.resolve(process.cwd(), 'src', 'public');
if (fs.existsSync(srcPublicDir)) {
  app.use(express.static(srcPublicDir));
}
app.use(express.static(path.join(__dirname, 'public')));

// Dedicated TTLock Webhook & Developer Console Callback (returns 200 OK for GET/POST verification)
app.all(['/ttlock/callback', '/api/v1/ttlock/callback'], (req, res) => {
  console.log(`[TTLock Webhook] Received ${req.method} request on ${req.originalUrl}:`, req.method === 'GET' ? req.query : req.body);
  return res.status(200).send('OK');
});

// Mask raw 500 internal/Prisma errors across all API controllers when running in production
app.use(['/api/v1', '/api'], (req, res, next) => {
  if (process.env.NODE_ENV === 'production') {
    const originalJson = res.json.bind(res);
    res.json = ((body: any) => {
      if (res.statusCode >= 500 && body && typeof body === 'object' && !Array.isArray(body)) {
        const maskedBody = { ...body, message: 'Внутренняя ошибка сервера' };
        if ('error' in maskedBody) {
          maskedBody.error = 'INTERNAL_SERVER_ERROR';
        }
        return originalJson(maskedBody);
      }
      return originalJson(body);
    }) as any;
  }
  next();
});

// API Routes
app.use(['/api/v1', '/api'], router);

// SPA Fallback for non-API GET routes to serve React app
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  const indexHtml = path.join(clientDistPath, 'index.html');
  res.sendFile(indexHtml, (err) => {
    if (err) {
      res.sendFile(path.join(__dirname, 'public', 'index.html'));
    }
  });
});


// Global Error Handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.code === 'CORS_NOT_ALLOWED' || err?.status === 403) {
    return res.status(403).json({
      success: false,
      error: 'CORS_FORBIDDEN',
      message: 'Источник запроса не разрешен политикой CORS',
    });
  }

  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({
      success: false,
      error: 'PAYLOAD_TOO_LARGE',
      message: 'Размер тела запроса превышает допустимый лимит (1 МБ)',
    });
  }

  if (err instanceof SyntaxError && (err as any).status === 400 && 'body' in err) {
    return res.status(400).json({
      success: false,
      message: 'Некорректный формат JSON в теле запроса',
    });
  }

  console.error('[GlobalErrorHandler]', err);
  return res.status(500).json({
    success: false,
    message: getPublicErrorMessage(err, 'Внутренняя ошибка сервера'),
  });
});

export default app;
