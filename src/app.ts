import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import router from './routes';

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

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
  console.error('[GlobalErrorHandler]', err);
  res.status(500).json({
    success: false,
    message: err.message || 'Внутренняя ошибка сервера',
  });
});

export default app;
