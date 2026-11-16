import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { apiRouter } from './api/routes.js';
import { commuteMonitorService } from './monitoring/monitor.js';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const PORT = process.env.PORT || 3001;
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
// Serve frontend build in production
const clientDist = path.resolve(__dirname, '../dist');
app.use(express.static(clientDist));
app.get('*', (_req, res, next) => {
    const indexPath = path.join(clientDist, 'index.html');
    res.sendFile(indexPath, (err) => {
        if (err)
            next();
    });
});
const server = app.listen(PORT, () => {
    console.log(`[Way Finding Server] Running on http://localhost:${PORT}`);
    console.log(`[Way Finding Server] Transit monitoring initialized in America/New_York`);
    // Initialize periodic monitoring sweep every 60 seconds
    setInterval(() => {
        commuteMonitorService.refreshAllMonitoredCommutes().catch(err => {
            console.error('[Way Finding Server] Periodic commute sweep error:', err);
        });
    }, 60000);
});
export { app, server };
