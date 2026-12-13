import express, { Request, Response, NextFunction } from 'express';
import router from './routes/routes';
import globalErrorHandler from './middlewares/globalErrorHandler';
import NotFound from './middlewares/NotFound';
import hideCost from './middlewares/hideCost';
import path from 'path';
import cookieParser from 'cookie-parser';

const app = express();
// nginx on the same machine sets X-Forwarded-For: trust it so req.ip is the visitor's IP (rate limits)
app.set('trust proxy', 'loopback');

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:5000',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://khushbuwaala.com',
  'https://khushbuwaala.vercel.app',
  'https://khushbuwaala.com',
  'https://www.khushbuwaala.com',
  'http://www.khushbuwaala.com',
  'http://sgtm.khushbuwaala.com',
  'https://sgtm.khushbuwaala.com',
  'http://admin.khushbuwaala.com',
  'https://admin.khushbuwaala.com',
];

// 1️⃣ Dedicated CORS & Preflight Interceptor (MUST BE FIRST)
app.use((req: Request, res: Response, next: NextFunction): void => {
  const origin = req.headers.origin as string;

  // Exact localhost origins only (any port). `origin.includes('localhost')` also matched
  // sites like https://localhost.evil.com, which could then call the API with credentials.
  const isLocalDev = !!origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (origin && (allowedOrigins.includes(origin) || isLocalDev)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'http://localhost:3000');
  }

  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader(
    'Access-Control-Allow-Methods',
    'GET, HEAD, PUT, PATCH, POST, DELETE, OPTIONS'
  );
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-auth-token, x-preview-key'
  );
  res.setHeader('Access-Control-Max-Age', '86400'); // Cache preflight for 24h

  // 👉 Intercept OPTIONS preflight immediately and exit with 204 No Content
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
});

// 2️⃣ Body Parsers & Cookies
// Keep the exact request bytes: webhooks (Steadfast) verify signatures over the raw body,
// which is gone once JSON is parsed.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as express.Request).rawBody = buf;
    },
  })
);
app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Cost prices leave the API only for the Super Admin (must stay before the routes)
app.use(hideCost);

// 3️⃣ Routes
app.use('/api', router);
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

// 4️⃣ Health Check
app.get('/', (req: Request, res: Response) => {
  res.send('Welcome to Khushbuwaala Server');
});

// 5️⃣ Unknown routes -> 404, then the error handler (always last)
app.use(NotFound);
app.use(globalErrorHandler);

export default app;