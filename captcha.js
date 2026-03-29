import axios from 'axios';

async function solveCloudflare(apiKey, siteKey, url) {
    try {
        const createRes = await axios.post('https://api.omocaptcha.com/api/createTask', {
            api_key: apiKey,
            task_type: 'cloudflare_turnstile',
            data: { site_key: siteKey, url: url }
        });

        if (createRes.data.error) throw new Error(createRes.data.message);
        
        const taskId = createRes.data.task_id;
        
        // Wait for result
        for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 2000));
            const resultRes = await axios.post('https://api.omocaptcha.com/api/getTaskResult', {
                api_key: apiKey,
                task_id: taskId
            });
            
            if (resultRes.data.status === 'success') return resultRes.data.data.token;
            if (resultRes.data.status === 'failed') throw new Error('Captcha failed');
        }
    } catch (error) {
        console.error('Captcha error:', error.message);
        return null;
    }
}

export default solveCloudflare;
