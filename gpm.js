import axios from 'axios';

class GPM {
    constructor(port = 19991) {
        this.baseUrl = `http://127.0.0.1:${port}/api/v3`;
    }

    async createProfile(name, proxy = null) {
        // Proxy format: ip:port:user:pass
        let proxyConfig = null;
        if (proxy) {
            const parts = proxy.split(':');
            proxyConfig = {
                mode: 'http',
                host: parts[0],
                port: parseInt(parts[1])
            };
            if (parts[2]) proxyConfig.user = parts[2];
            if (parts[3]) proxyConfig.pass = parts[3];
        }

        const payload = {
            name: name,
            browser: 'chrome',
            canvas: 'noise',
            audio: 'noise',
            webgl: 'noise',
            webgl_metadata: 'mask',
            audio_context: 'noise',
            fonts: 'mask',
            plugins: 'mask',
            timezone: 'match_ip',
            geolocation: 'match_ip',
            webrtc: 'fake',
            proxy: proxyConfig
        };

        try {
            const response = await axios.post(`${this.baseUrl}/profiles`, payload);
            return response.data.data; // profile id
        } catch (error) {
            console.error('Error creating profile:', error.response?.data || error.message);
            throw error;
        }
    }

    async startProfile(profileId) {
        try {
            const response = await axios.get(`${this.baseUrl}/profiles/start/${profileId}`);
            // GPM returns the debug URL for Puppeteer/Playwright
            return response.data; // { status: true, data: { remote_debug_address: "127.0.0.1:12345" } }
        } catch (error) {
            console.error('Error starting profile:', error.response?.data || error.message);
            throw error;
        }
    }

    async stopProfile(profileId) {
        try {
            await axios.get(`${this.baseUrl}/profiles/stop/${profileId}`);
        } catch (error) {
            console.error('Error stopping profile:', error.response?.data || error.message);
        }
    }

    async deleteProfile(profileId) {
        try {
            await axios.delete(`${this.baseUrl}/profiles/${profileId}`);
        } catch (error) {
            console.error('Error deleting profile:', error.response?.data || error.message);
        }
    }
}

export default GPM;
