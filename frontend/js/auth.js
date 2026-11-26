/**
 * Auth — Login screen and session management.
 * The email+app-password IS the login identity.
 * Shown before anything else if no valid session exists.
 */

const Auth = {

    _EMAIL_PROVIDERS: {
        gmail: { label: 'Gmail', smtp_host: 'smtp.gmail.com', smtp_port: 587, imap_host: 'imap.gmail.com', imap_port: 993 },
        outlook: { label: 'Outlook / Hotmail', smtp_host: 'smtp-mail.outlook.com', smtp_port: 587, imap_host: 'outlook.office365.com', imap_port: 993 },
        yahoo: { label: 'Yahoo Mail', smtp_host: 'smtp.mail.yahoo.com', smtp_port: 587, imap_host: 'imap.mail.yahoo.com', imap_port: 993 },
        zoho: { label: 'Zoho Mail', smtp_host: 'smtp.zoho.com', smtp_port: 587, imap_host: 'imap.zoho.com', imap_port: 993 },
        office365: { label: 'Office 365', smtp_host: 'smtp.office365.com', smtp_port: 587, imap_host: 'outlook.office365.com', imap_port: 993 },
        custom: { label: 'Custom / Other', smtp_host: '', smtp_port: 587, imap_host: '', imap_port: 993 },
    },

    /**
     * Show the full-screen login overlay.
     * @param {string} prefillEmail - Pre-fill from localStorage
     */
    showLoginScreen(prefillEmail = '') {
        // Remove existing overlay if any
        document.getElementById('auth-overlay')?.remove();

        const savedEmail = prefillEmail || localStorage.getItem('bc_last_email') || '';
        const providerOptions = Object.entries(this._EMAIL_PROVIDERS)
            .map(([k, p]) => `<option value="${k}">${p.label}</option>`)
            .join('');

        const overlay = document.createElement('div');
        overlay.id = 'auth-overlay';
        overlay.className = 'auth-overlay';
        overlay.innerHTML = `
            <div class="auth-card animate-fadeInUp">
                <!-- Branding -->
                <div class="auth-brand">
                    <div class="auth-logo">
                        <i data-lucide="shield-check"></i>
                    </div>
                    <h1 class="auth-title">BalanceConf</h1>
                    <p class="auth-subtitle">Audit Confirmation Tool</p>
                </div>

                <!-- Form -->
                <div class="auth-form">
                    <div class="auth-section-label">Connect Your Email Account</div>

                    <div class="form-group">
                        <label class="form-label">Email Provider</label>
                        <select class="form-select" id="auth-provider">${providerOptions}</select>
                    </div>

                    <div class="form-group">
                        <label class="form-label">Email Address <span class="required">*</span></label>
                        <input type="email" class="form-input" id="auth-email"
                               value="${savedEmail}" placeholder="you@gmail.com" autocomplete="email">
                    </div>

                    <div class="form-group">
                        <label class="form-label">App Password <span class="required">*</span></label>
                        <div class="auth-password-wrap">
                            <input type="password" class="form-input" id="auth-password"
                                   placeholder="16-character app password" autocomplete="current-password">
                            <button type="button" class="auth-toggle-pw" id="auth-toggle-pw" title="Show/hide password">
                                <i data-lucide="eye"></i>
                            </button>
                        </div>
                        <span class="form-hint" id="auth-provider-hint">
                            Generate an <a href="https://myaccount.google.com/apppasswords" target="_blank">App Password</a> from your Google Account security settings.
                        </span>
                    </div>

                    <!-- Advanced toggle -->
                    <details class="auth-advanced" id="auth-advanced">
                        <summary class="auth-advanced-toggle">
                            <i data-lucide="settings-2"></i>
                            <span>Advanced Server Settings</span>
                            <i data-lucide="chevron-down" class="auth-chevron"></i>
                        </summary>
                        <div class="auth-advanced-body">
                            <div class="form-row">
                                <div class="form-group">
                                    <label class="form-label">SMTP Host</label>
                                    <input type="text" class="form-input" id="auth-smtp-host" value="smtp.gmail.com">
                                </div>
                                <div class="form-group" style="max-width:100px">
                                    <label class="form-label">Port</label>
                                    <input type="number" class="form-input" id="auth-smtp-port" value="587">
                                </div>
                            </div>
                            <div class="form-row">
                                <div class="form-group">
                                    <label class="form-label">IMAP Host</label>
                                    <input type="text" class="form-input" id="auth-imap-host" value="imap.gmail.com">
                                </div>
                                <div class="form-group" style="max-width:100px">
                                    <label class="form-label">Port</label>
                                    <input type="number" class="form-input" id="auth-imap-port" value="993">
                                </div>
                            </div>
                        </div>
                    </details>

                    <!-- Status bar (hidden by default) -->
                    <div class="auth-status" id="auth-status" style="display:none"></div>

                    <!-- Connect button -->
                    <button class="btn btn-primary auth-submit" id="auth-submit">
                        <i data-lucide="plug-zap"></i>
                        Connect Account
                    </button>
                </div>

                <!-- Previous accounts -->
                <div id="auth-prev-accounts"></div>
            </div>
        `;

        document.body.appendChild(overlay);
        lucide.createIcons();

        this._bindLoginEvents();
        this._loadPreviousAccounts();

        // Auto-focus
        const emailEl = document.getElementById('auth-email');
        if (emailEl) {
            savedEmail ? document.getElementById('auth-password')?.focus()
                : emailEl.focus();
        }
    },

    _bindLoginEvents() {
        // Provider change → update server fields + hint
        document.getElementById('auth-provider')?.addEventListener('change', (e) => {
            this._applyProviderDefaults(e.target.value);
        });

        // Show/hide password
        document.getElementById('auth-toggle-pw')?.addEventListener('click', () => {
            const pw = document.getElementById('auth-password');
            const icon = document.querySelector('#auth-toggle-pw i');
            if (!pw) return;
            if (pw.type === 'password') {
                pw.type = 'text';
                icon?.setAttribute('data-lucide', 'eye-off');
            } else {
                pw.type = 'password';
                icon?.setAttribute('data-lucide', 'eye');
            }
            lucide.createIcons({ nodes: [document.getElementById('auth-toggle-pw')] });
        });

        // Enter key submits
        document.getElementById('auth-password')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') this._submitLogin();
        });

        // Submit button
        document.getElementById('auth-submit')?.addEventListener('click', () => this._submitLogin());
    },

    _applyProviderDefaults(providerKey) {
        const p = this._EMAIL_PROVIDERS[providerKey];
        if (!p) return;
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('auth-smtp-host', p.smtp_host);
        setVal('auth-smtp-port', p.smtp_port);
        setVal('auth-imap-host', p.imap_host);
        setVal('auth-imap-port', p.imap_port);

        // Update hint
        const hints = {
            gmail: 'Generate a <a href="https://myaccount.google.com/apppasswords" target="_blank">Google App Password</a> (16 chars, 2FA required).',
            outlook: 'Use your Outlook/Hotmail password or an app-specific password.',
            yahoo: 'Generate an <a href="https://login.yahoo.com/account/security" target="_blank">App Password</a> from Yahoo Account Security.',
            zoho: 'Use your Zoho password or a Zoho app-specific password.',
            office365: 'Use your Office 365 organizational account credentials.',
            custom: 'Enter your SMTP/IMAP server details and email credentials.',
        };
        const hintEl = document.getElementById('auth-provider-hint');
        if (hintEl) hintEl.innerHTML = hints[providerKey] || '';
    },

    async _submitLogin() {
        const email = document.getElementById('auth-email')?.value?.trim().toLowerCase();
        const password = document.getElementById('auth-password')?.value;

        if (!email || !password) {
            this._setStatus('error', 'Email and App Password are required.');
            return;
        }

        const provider = document.getElementById('auth-provider')?.value || 'gmail';
        const smtp_host = document.getElementById('auth-smtp-host')?.value || 'smtp.gmail.com';
        const smtp_port = parseInt(document.getElementById('auth-smtp-port')?.value || '587');
        const imap_host = document.getElementById('auth-imap-host')?.value || 'imap.gmail.com';
        const imap_port = parseInt(document.getElementById('auth-imap-port')?.value || '993');

        const btn = document.getElementById('auth-submit');
        btn.disabled = true;
        btn.innerHTML = '<i data-lucide="loader" class="spin"></i> Testing SMTP…';
        lucide.createIcons({ nodes: [btn] });
        this._setStatus('info', 'Testing SMTP connection…');

        try {
            const user = await API.login({
                email, app_password: password,
                smtp_host, smtp_port,
                imap_host, imap_port,
                email_provider: provider,
            });

            this._setStatus('success', '✓ Connected! Loading your workspace…');
            btn.innerHTML = '<i data-lucide="check"></i> Connected!';
            lucide.createIcons({ nodes: [btn] });

            // Save email for next time
            localStorage.setItem('bc_last_email', email);

            // Short delay then boot the app
            setTimeout(() => {
                document.getElementById('auth-overlay')?.remove();
                App.bootAfterLogin(user);
            }, 600);

        } catch (err) {
            btn.disabled = false;
            btn.innerHTML = '<i data-lucide="plug-zap"></i> Connect Account';
            lucide.createIcons({ nodes: [btn] });
            this._setStatus('error', err.message || 'Connection failed. Check your credentials.');
        }
    },

    _setStatus(type, msg) {
        const el = document.getElementById('auth-status');
        if (!el) return;
        el.style.display = 'flex';
        el.className = `auth-status auth-status--${type}`;
        const icons = { error: 'alert-circle', success: 'check-circle', info: 'loader' };
        el.innerHTML = `<i data-lucide="${icons[type] || 'info'}"></i><span>${msg}</span>`;
        lucide.createIcons({ nodes: [el] });
    },

    async _loadPreviousAccounts() {
        const container = document.getElementById('auth-prev-accounts');
        if (!container) return;
        try {
            // Fetch from public API to get saved accounts
            const accounts = await API.getSavedAccounts();
            if (!accounts || accounts.length === 0) return;

            container.innerHTML = `
                <div class="auth-prev-header">Click to securely log in</div>
                <div class="auth-prev-list">
                    ${accounts.map(acc => `
                        <button class="auth-prev-item" onclick="Auth._quickLogin('${acc.email}')" title="Log in as ${acc.email}">
                            <div class="auth-prev-avatar">${acc.email[0].toUpperCase()}</div>
                            <span>${acc.email}</span>
                            <i data-lucide="key"></i>
                        </button>
                    `).join('')}
                </div>
            `;
            lucide.createIcons({ nodes: [container] });
        } catch (e) {
            console.error("Failed to load saved accounts:", e);
        }
    },

    async _quickLogin(email) {
        if (!email) return;

        // Hide list, show status
        const container = document.getElementById('auth-prev-accounts');
        if (container) container.style.opacity = '0.5';

        const btn = document.getElementById('auth-submit');
        if (btn) btn.disabled = true;

        this._setStatus('info', `Authenticating as ${email}…`);

        try {
            const user = await API.quickLogin({ email });
            this._setStatus('success', '✓ Connected! Loading your workspace…');

            // Short delay then boot the app
            setTimeout(() => {
                document.getElementById('auth-overlay')?.remove();
                App.bootAfterLogin(user);
            }, 600);

        } catch (err) {
            if (btn) btn.disabled = false;
            if (container) container.style.opacity = '1';

            this._setStatus('error', err.error || err.message || 'Saved login expired. Please enter your App Password above.');

            // Pre-fill the email in the form so they can type password
            const emailEl = document.getElementById('auth-email');
            const pwEl = document.getElementById('auth-password');
            if (emailEl) emailEl.value = email;
            if (pwEl) { pwEl.value = ''; pwEl.focus(); }
        }
    },

    /**
     * Save the current email to the local "known accounts" list.
     * (We don't need this local storage fallback as much anymore, but keep for robustness)
     */
    recordKnownAccount(email) {
        try {
            const accounts = JSON.parse(localStorage.getItem('bc_known_accounts') || '[]');
            if (!accounts.includes(email)) {
                accounts.unshift(email);
                localStorage.setItem('bc_known_accounts', JSON.stringify(accounts.slice(0, 5)));
            }
        } catch { /* ignore */ }
    },
};
