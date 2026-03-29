# SUNO ACCOUNT CREATOR + GPM-LOGIN LUXE

## Features
- **GPM-login Integration**: Automatically creates, starts, and stops antidetect profiles.
- **Proxy Support**: Connects through proxies provided in the input list.
- **Hotmail/Outlook Flow**: Handles Microsoft login, permissions, and registration.
- **Stripe Extraction**: Automatically navigates to the checkout page and extracts the subscription link.
- **Luxe UI**: Cyberpunk-themed real-time monitoring dashboard.

## Installation
1. Ensure **GPM-login** is running and the API port is enabled (Default: 19991).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the backend:
   ```bash
   node server.js
   ```
4. Open `index.html` in your browser.

## Input Format
Paste your accounts in the following format:
`MAIL|PASS|REFRESH_TOKEN|CLIENT_ID|PROXY`

Example:
`myemail@hotmail.com|mypassword|token123|client789|1.2.3.4:8080:user:pass`

## Output
Results are displayed in the UI and automatically saved to `output.txt` in the following format:
`MAIL|PASS|STRIPE_LINK`

## Requirements
- Node.js installed.
- Playwright-core installed (bundled with the script).
- GPM-login (Antidetect browser).

## Author
Built by Antigravity (Advanced Agentic Coding)
