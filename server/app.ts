import express from 'express';
import cors from 'cors';
import { apiRouter } from './api/routes.js';

/**
 * Creates the Express application shared between local Node hosting and Vercel serverless functions.
 */
export function createApp(): express.Express {
  const app = express();

  app.use(cors());
  app.use(express.json());

  // API Routes
  app.use('/api', apiRouter);

  // Health check
  app.get('/health', (_req, res) => {
    res.json({
      status: 'healthy',
      service: 'Way Finding NYC Transit API',
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}
