import express from 'express';
import cors from 'cors';
import createSunoAccount from './suno_task.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

const PORT = 3001;
const RESULTS_FILE = 'output.txt';

let jobs = []; // [{ id, status, data, results }]

app.post('/api/start', async (req, res) => {
    const { input, gpmPort, concurrency = 1 } = req.body;
    
    // input is list of "MAIL|PASS|REFRESH_TOKEN|CLIENT_ID"
    const accounts = input.split('\n').filter(line => line.trim() !== '').map(line => {
        const parts = line.split('|');
        return {
            mail: parts[0]?.trim(),
            pass: parts[1]?.trim(),
            refreshToken: parts[2]?.trim(),
            clientId: parts[3]?.trim(),
            proxy: parts[4]?.trim() // ip:port:user:pass
        };
    });

    const jobId = Date.now().toString();
    const job = { id: jobId, status: 'running', total: accounts.length, completed: 0, results: [] };
    jobs.push(job);

    res.json({ jobId, message: 'Process started' });

    // Internal processing
    (async () => {
        for (let i = 0; i < accounts.length; i += concurrency) {
            if (job.status === 'stopped' || job.status === 'finished') break;

            const chunk = accounts.slice(i, i + concurrency);
            const promises = chunk.map(account => createSunoAccount(account, gpmPort, req.body.captchaKey));
            const results = await Promise.all(promises);

            results.forEach(result => {
                if (result.status === 'success') {
                    const outputLine = `${result.mail}|${result.pass}|${result.stripeUrl}\n`;
                    fs.appendFileSync(RESULTS_FILE, outputLine);
                }
                job.results.push(result);
            });

            job.completed += chunk.length;
        }
        if (job.status !== 'stopped') job.status = 'finished';
    })();
});

app.post('/api/stop/:id', (req, res) => {
    const job = jobs.find(j => j.id === req.params.id);
    if (job) {
        job.status = 'stopped';
        res.json({ message: 'Job stopping...' });
    } else {
        res.status(404).json({ error: 'Job not found' });
    }
});

app.get('/api/jobs/:id', (req, res) => {
    const job = jobs.find(j => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
});

app.listen(PORT, () => {
    console.log(`Backend server running on http://localhost:${PORT}`);
});
