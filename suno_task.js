import { chromium } from 'playwright-core';
import { chromium as chromiumBase } from 'playwright';
import GPM from './gpm.js';
import solveCloudflare from './captcha.js';

async function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function createSunoAccount(inputData, gpmPort, omocaptchaKey) {
    const { mail, pass, proxy } = inputData;
    const gpm = new GPM(gpmPort);
    let profileId = null;
    let browser = null;
    let page = null;
    let useGPM = true;
    let currentStep = 'Initialization';

    try {
        console.log(`Starting account creation for: ${mail}`);

        // 1. Connection
        try {
            currentStep = 'GPM Start';
            const profile = await gpm.createProfile(`Suno_${mail}`, proxy);
            profileId = typeof profile === 'string' ? profile : profile.id;
            const startResult = await gpm.startProfile(profileId);
            const remoteAddress = startResult.data.remote_debug_address;
            browser = await chromium.connectOverCDP(`http://${remoteAddress}`);
        } catch (gpmError) {
            currentStep = 'Standard Launch';
            const launchOptions = {
                headless: false,
                args: ['--disable-blink-features=AutomationControlled']
            };
            if (proxy) {
                const [host, port, user, password] = proxy.split(':');
                launchOptions.proxy = { server: `http://${host}:${port}`, username: user, password: password };
            }
            // Fix: Actually launch and get browser instance
            browser = await chromiumBase.launch(launchOptions);
        }

        // Fix: Safe context and page retrieval
        let context;
        if (browser.contexts().length > 0) {
            context = browser.contexts()[0];
        } else {
            context = await browser.newContext();
        }
        
        if (context.pages().length > 0) {
            page = context.pages()[0];
        } else {
            page = await context.newPage();
        }
        
        await page.setViewportSize({ width: 1600, height: 900 });

        // 2. Clear Overlays
        currentStep = 'Navigate Suno Sign-in';
        await page.goto('https://suno.com/sign-in', { waitUntil: 'domcontentloaded', timeout: 60000 });
        
        currentStep = 'Handle Cookie Banner';
        try {
            const cookieSelectors = [
                'button:has-text("Accept All")',
                'button:has-text("Accept")',
                '#onetrust-accept-btn-handler'
            ];
            for (const sel of cookieSelectors) {
                const btn = page.locator(sel);
                if (await btn.isVisible({ timeout: 2000 })) {
                    await btn.click({ force: true });
                    break;
                }
            }
        } catch (e) {}

        // IMPORTANT: Wait for the Sign-in options to render
        await delay(1000);

        // Turnstile Check (Repeated if needed)
        currentStep = 'Check for Turnstile';
        for (let t = 0; t < 2; t++) {
            try {
                const turnstileFrame = page.frameLocator('iframe[src*="turnstile"], iframe[title*="Cloudflare"]');
                if (await turnstileFrame.locator('input[type="checkbox"]').isVisible({ timeout: 5000 }) && omocaptchaKey) {
                    console.log('Turnstile detected, solving...');
                    const siteKey = await page.evaluate(() => {
                        const el = document.querySelector('.cf-turnstile') || document.querySelector('[data-sitekey]');
                        return el ? el.getAttribute('data-sitekey') : null;
                    });
                    if (siteKey) {
                        const token = await solveCloudflare(omocaptchaKey, siteKey, page.url());
                        if (token) {
                             await page.evaluate((t) => {
                                 const input = document.querySelector('input[name="cf-turnstile-response"]');
                                 if (input) input.value = t;
                                 if (window.turnstile) window.turnstile.setResponse(t);
                             }, token);
                             await delay(2000);
                        }
                    }
                }
            } catch (e) {}
            if (t === 0) await delay(1000);
        }

        // Check if already authenticated
        const currentUrl = page.url();
        console.log(`[Diagnostic] URL at sign-in step: ${currentUrl}`);
        
        let msClicked = false;
        if (currentUrl === 'https://suno.com/' || currentUrl.includes('/account')) {
             console.log('Already authenticated or redirected to home.');
             msClicked = true; // Skip to next step
        } else {
            // 3. Click Microsoft in Modal
            currentStep = 'Click Microsoft Provider';
            const msSelectors = [
                'button:has-text("Continue with Microsoft")',
                '.cl-socialButtonsIconButton__microsoft',
                '[class*="cl-socialButtonsIconButton__microsoft"]',
                '[data-provider="microsoft"]',
                ':text-is("Microsoft")',
                'button:has-text("Microsoft")',
                '[aria-label*="Microsoft"]',
                'div[role="button"]:has-text("Microsoft")',
                'a:has-text("Microsoft")'
            ];
            
            for (const sel of msSelectors) {
                try {
                    const btn = page.locator(sel).first();
                    if (await btn.isVisible({ timeout: 5000 })) {
                        await btn.click({ force: true });
                        msClicked = true;
                        console.log(`Successfully clicked Microsoft button via: ${sel}`);
                        break;
                    }
                } catch (e) {}
            }
        }
        if (!msClicked) {
             console.log('--- DIAGNOSTIC PAGE TEXT ---');
             const pageText = await page.evaluate(() => document.body.innerText.substring(0, 1000));
             console.log(pageText);
             console.log('----------------------------');
             
             // Final attempt: search for any element containing the text Microsoft and click it
             try {
                 const anyMs = page.locator(':text("Microsoft")').first();
                 if (await anyMs.isVisible({ timeout: 2000 })) {
                     await anyMs.click({ force: true });
                     msClicked = true;
                 }
             } catch (e) {}
             
             if (!msClicked) {
                 // Try clicking by partial class name
                 try {
                     const btnByClass = page.locator('[class*="microsoft"]').first();
                     if (await btnByClass.isVisible({ timeout: 2000 })) {
                         await btnByClass.click({ force: true });
                         msClicked = true;
                     }
                 } catch (e) {}
             }
        }

        if (!msClicked) throw new Error(`Microsoft button not found. URL: ${page.url()}`);
        await delay(2000);
        
        // 4. Handle Microsoft Auth
        currentStep = 'Microsoft Auth Popup Detect';
        const maxWait = 10;
        let loginPage = null;
        for (let i = 0; i < maxWait; i++) {
            const allPages = browser.contexts().flatMap(c => c.pages());
            if (allPages.length > 1) {
                loginPage = allPages[allPages.length - 1];
                break;
            }
            await delay(500);
        }
        
        if (!loginPage) loginPage = page; 
        await loginPage.bringToFront();

        currentStep = 'Microsoft Login Flow';
        const findInFrames = async (selector) => {
             const mainLoc = loginPage.locator(selector).first();
             if (await mainLoc.isVisible({ timeout: 2000 })) return mainLoc;
             for (const frame of loginPage.frames()) {
                 const loc = frame.locator(selector).first();
                 if (await loc.isVisible({ timeout: 2000 })) return loc;
             }
             return null;
        };

        const emailInput = await findInFrames('input[name="loginfmt"]');
        if (emailInput) {
             currentStep = 'Microsoft Enter Email';
             await emailInput.fill(mail, { delay: 50 });
             const submitBtn = await findInFrames('input[type="submit"], #idSIButton9');
             if (submitBtn) await submitBtn.click({ force: true });
             await delay(2000);
        }

        const passInput = await findInFrames('input[name="passwd"], #passwordInput, input[type="password"]');
        if (passInput) {
             currentStep = 'Microsoft Enter Password';
             await passInput.fill(pass, { delay: 50 });
             await delay(1000);
             const submitBtn = await findInFrames('input[type="submit"], #idSIButton9, button:has-text("Next"), button:has-text("Sign in")');
             if (submitBtn) await submitBtn.click({ force: true });
             await delay(3000);
        }

        currentStep = 'Skip Microsoft Prompts';
        for (let i = 0; i < 10; i++) { // Increase to 10 to be safe
            try {
                // Stay signed in? / Consent / Other prompts
                const promptSelectors = [
                    'input[value="Yes"]',
                    'button:has-text("Yes")',
                    '#idSIButton9',
                    'input[value="Accept"]',
                    'button:has-text("Accept")',
                    '#acceptButton',
                    'button:has-text("No thanks")',
                    '#iShowSkip',
                    'a:has-text("Skip for now")',
                    'input[value="Next"]',
                    'button:has-text("Next")',
                    'input[value="Stay signed in"]',
                    'button:has-text("Stay signed in")'
                ];
                
                let promptFound = false;
                for (const sel of promptSelectors) {
                    const btn = await findInFrames(sel);
                    if (btn) {
                        await btn.click({ force: true });
                        console.log(`Bypassed MS prompt via: ${sel}`);
                        promptFound = true;
                        break;
                    }
                }
                if (!promptFound) {
                     // Last ditch: check if there's any primary blue button
                     const primaryBtn = await findInFrames('input.btn-primary, button.btn-primary');
                     if (primaryBtn) {
                         await primaryBtn.click({ force: true });
                         promptFound = true;
                     }
                }
                if (!promptFound) break;
                await delay(2500);
            } catch (e) {}
        }

        // 5. Finalize Suno
        currentStep = 'Verify Suno Redirect';
        await page.bringToFront();
        
        // Wait for Suno URL without replying on the "load" event which might hang
        for (let j = 0; j < 30; j++) {
            if (page.url().includes('suno.com') && !page.url().includes('login.live.com')) {
                break;
            }
            await delay(2000);
        }
        await delay(5000); // Give the page time to settle

        currentStep = 'Handle Birthday Step';
        try {
            let isBdayPage = page.url().includes('birthday');
            const bdayHeader = page.locator('h1, h2, div').filter({ hasText: /birthday/i }).first();
            
            // Force wait for the header so we don't interact with a blank loading page
            let headerVisible = await bdayHeader.isVisible({ timeout: 15000 });
            
            if (isBdayPage || headerVisible) {
                console.log('Birthday prompt detected, waiting for form to render...');
                
                // CRITICAL: Wait for the form fields to actually appear in the DOM
                try {
                     await page.waitForSelector('text="Month"', { timeout: 10000 });
                } catch(e) {
                     console.log('Could not find Month text, DOM might be slow. Proceeding anyway...');
                }
                
                const randomMonth = Math.floor(Math.random() * 3) + 1; // 1-3
                const randomDay = Math.floor(Math.random() * 5) + 1; // 1-5
                const randomYear = 22 + Math.floor(Math.random() * 5); // 22-26 presses (around 1998-2002)

                let nativelyFilled = false;
                try {
                    // Attempt native dropdown filling first - instantly resolves if Clerk renders <select>
                    const monthSelects = page.locator('select[name="month"], select[aria-label="Month"]');
                    if (await monthSelects.count() > 0) {
                        await monthSelects.first().selectOption({ index: randomMonth });
                        await page.locator('select[name="day"], select[aria-label="Day"]').first().selectOption({ index: randomDay });
                        await page.locator('select[name="year"], select[aria-label="Year"]').first().selectOption({ index: randomYear });
                        nativelyFilled = true;
                        console.log('Successfully filled birthday using native HTML select elements.');
                    }
                } catch(e) {}

                if (!nativelyFilled) {
                    // Coordinate-based fallback-proof clicker
                    const fillDropdownCoords = async (label, downPresses) => {
                    // Match any element containing the label, wait for it to be visible.
                    // The very first occurrence of this word on screen is the Label positioned directly above the box.
                    const elements = page.locator(`text="${label}"`);
                    if (await elements.first().isVisible({ timeout: 5000 })) {
                        const targetBox = await elements.first().boundingBox();
                        if (targetBox) {
                            // The actual dropdown button is physically located ~10-40 pixels below the label.
                            // So we click exactly 30 pixels below the label's bottom edge.
                            await page.mouse.click(targetBox.x + 10, targetBox.y + targetBox.height + 30);
                            await delay(500); // Wait for the React Portal dropdown list to open
                            
                            for(let i = 0; i < downPresses; i++) {
                                await page.keyboard.press('ArrowDown');
                                // Slow down the arrow presses so React state actually registers the change.
                                // Quick bursts get dropped by React's synthetic event batching.
                                await delay(40);
                            }
                            await delay(300); // Wait for selection highlight to settle
                            await page.keyboard.press('Enter');
                            await delay(500); // Wait for dropdown closure
                        }
                    } else {
                        console.log(`Warning: Could not find any text matching ${label}`);
                    }
                };

                // Fast defaults for Month and Day to save time, Year randomized < 2004
                const randomMonth = Math.floor(Math.random() * 3) + 1; // 1-3 presses
                const randomDay = Math.floor(Math.random() * 5) + 1; // 1-5 presses
                const randomYear = 22 + Math.floor(Math.random() * 5); // 22-26 presses (around 1998-2002)

                await fillDropdownCoords('Month', randomMonth); // Month
                await fillDropdownCoords('Day', randomDay); // Day
                await fillDropdownCoords('Year', randomYear); // Year
                } // End if (!nativelyFilled)
                
                const continueBtn = page.locator('button:has-text("Continue"), button[type="submit"], .cl-formButtonPrimary').first();
                if (await continueBtn.isVisible({ timeout: 5000 })) {
                    await continueBtn.click({ force: true });
                    console.log('Submitted birthday.');
                    
                    // CRITICAL: Wait for the post-birthday redirect back to the app
                    for (let j = 0; j < 30; j++) {
                        if (!page.url().includes('birthday')) break;
                        await delay(1000);
                    }
                    
                    // Handle New Onboarding Flow (Suno now asks 3 setup questions)
                    currentStep = 'Bypass Onboarding';
                    for (let ob = 0; ob < 10; ob++) {
                        if (page.url().includes('onboarding') || page.url().includes('setup')) {
                            console.log('Onboarding screen detected, bypassing...');
                            const obContinue = page.locator('button:has-text("Continue"), button:has-text("Next"), button:has-text("Skip")').first();
                            if (await obContinue.isVisible({ timeout: 2000 })) {
                                await obContinue.click({ force: true });
                            }
                            await delay(2000);
                        } else {
                            break;
                        }
                    }

                    console.log('Waiting 8 seconds for session initialization to settle...');
                    await delay(8000);
                } else {
                    console.log('Continue button not found on birthday page!');
                }
            }
        } catch (e) {
            console.log('Error at Birthday Step:', e.message);
        }

        // 6. Get Link
        currentStep = 'Navigate to Pricing';
        // 'networkidle' sometimes hangs due to WebSockets/Telemetry, using 'domcontentloaded'
        await page.goto('https://suno.com/pricing', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await delay(3000);
        
        // Handle cookie banner if it appears again
        try {
            const acceptCookie = page.locator('button:has-text("Accept All Cookies"), #onetrust-accept-btn-handler');
            if (await acceptCookie.isVisible({ timeout: 2000 })) {
                await acceptCookie.click({ force: true });
                await delay(1000);
            }
        } catch (e) {}

        // Select Monthly billing
        currentStep = 'Select Monthly Billing';
        try {
            // Find the Monthly option. It could be a label, radio, or div.
            const monthlyToggle = page.locator(':text-is("Monthly"), label:has-text("Monthly"), [role="radio"]:has-text("Monthly")');
            if (await monthlyToggle.count() > 0) {
                 await monthlyToggle.first().click({ force: true });
                 await delay(1000);
            }
        } catch (e) {
            console.log('Monthly toggle not found or error:', e.message);
        }
        
        currentStep = 'Select Pro Plan';
        // Ensure we are at the top of the page so it doesn't click FAQ stuff
        await page.evaluate(() => window.scrollTo(0, 0));
        await delay(1000);
        
        let planSelected = false;
        
        // The first Subscribe/Upgrade button on the page is ALWAYS the Pro Plan (the second is Premier)
        const primaryUpgradeBtn = page.locator('button:has-text("Subscribe"), button:has-text("Upgrade"), a:has-text("Subscribe"), a:has-text("Upgrade")').first();
        if (await primaryUpgradeBtn.isVisible({ timeout: 5000 })) {
             await primaryUpgradeBtn.click({ force: true });
             planSelected = true;
        } else {
            // Fallback: evaluate via JS to find the first subscribe button in the top grid
            planSelected = await page.evaluate(() => {
                const btns = Array.from(document.querySelectorAll('button, a'));
                for (const btn of btns) {
                     if (btn.innerText && (btn.innerText.includes('Subscribe') || btn.innerText.includes('Upgrade'))) {
                         btn.click();
                         return true;
                     }
                }
                return false;
            });
        }
        
        if (!planSelected) {
             console.log('Warning: Could not strictly verify plan button click, proceeding anyway...');
        }
        
        currentStep = 'Check Stripe Redirect or Modal';
        await delay(3000);
        
        // Sometimes Suno thinks the user is logged out on /pricing. 
        // Clicking Subscribe opens a 'Continue to Suno' modal.
        if (!page.url().includes('checkout.stripe.com')) {
            const msModalBtn = page.locator('.cl-card button.cl-socialButtonsIconButton__microsoft, div[role="dialog"] button.cl-socialButtonsIconButton__microsoft, button[data-provider="microsoft"]').first();
            if (await msModalBtn.isVisible({ timeout: 3000 })) {
                console.log('Got a sign-in modal during upgrade, re-authenticating with Microsoft...');
                await msModalBtn.click({ force: true });
                
                // Wait for the modal auth flow to initiate
                await delay(6000);
                
                // RESCUE LOGIC: If it forces us to log into Microsoft ALL OVER AGAIN
                if (page.url().includes('login.microsoftonline.com') || page.url().includes('login.live.com') || page.url().includes('microsoft.com')) {
                    console.log('Forced to re-enter MS credentials on pricing page. Rescuing...');
                    try {
                        const emailInput = await findInFrames('input[type="email"], input[name="loginfmt"]');
                        if (emailInput) {
                            await emailInput.fill(mail);
                            await emailInput.press('Enter');
                            await delay(3000);
                        }
                        
                        const passInput = await findInFrames('input[type="password"], input[name="passwd"]');
                        if (passInput) {
                            await passInput.fill(pass);
                            await passInput.press('Enter');
                            await delay(3000);
                        }
                        
                        // Blast through prompts
                        for (let p = 0; p < 3; p++) {
                            const promptBtn = await findInFrames('input[value="Yes"], button:has-text("Yes"), input[value="Accept"], button:has-text("Accept"), a:has-text("Skip for now")');
                            if (promptBtn) {
                                await promptBtn.click({ force: true });
                                await delay(2000);
                            }
                        }
                    } catch(e) { console.log('Rescue MS Login error:', e.message); }
                    
                    // Wait to return to Suno
                    for(let w = 0; w < 30; w++) {
                        if (page.url().includes('suno.com')) break;
                        await delay(1000);
                    }
                    await delay(5000);
                }
                
                // Re-click the plan
                console.log('Re-clicking the Subscribe button...');
                const primaryUpgradeBtn = page.locator('button:has-text("Subscribe"), button:has-text("Upgrade"), a:has-text("Subscribe"), a:has-text("Upgrade")').first();
                if (await primaryUpgradeBtn.isVisible({ timeout: 3000 })) {
                    await primaryUpgradeBtn.click({ force: true });
                    await delay(3000);
                } else {
                    // Fallback evaluate
                    await page.evaluate(() => {
                        const btns = Array.from(document.querySelectorAll('button, a'));
                        for (const btn of btns) {
                            if (btn.innerText && (btn.innerText.includes('Subscribe') || btn.innerText.includes('Upgrade'))) {
                                btn.click();
                                break;
                            }
                        }
                    });
                    await delay(3000);
                }
            }
        }
        
        await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60000 });
        return { status: 'success', mail, pass, stripeUrl: page.url() };

    } catch (error) {
        console.error(`[Error] ${mail}:`, error.message);
        return { status: 'failed', mail, reason: `${currentStep}: ${error.message}` };
    } finally {
        if (browser) await browser.close();
        if (useGPM && profileId) await gpm.stopProfile(profileId);
    }
}

export default createSunoAccount;
