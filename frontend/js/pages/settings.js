/**
 * Settings Page — System utilities, data management, and app info.
 * Configuration has moved to the dedicated Configuration page.
 */

const SettingsPage = {
    async render() {
        const content = document.getElementById('page-content');
        content.innerHTML = Components.loadingState();

        try {
            const settings = await API.getSettings();

            content.innerHTML = `
                <div class="animate-fadeIn">
                    <div class="page-subheader">
                        <p class="page-subheader-desc">System preferences, data management, and application info</p>
                    </div>

                    <div class="settings-grid">

                        <!-- Left Column: About + Quick Links -->
                        <div class="settings-info-block">

                            <!-- About Card -->
                            <div class="settings-about-card">
                                <h3 class="info-card-title" style="display:flex; align-items:center; gap:8px;">
                                    <i data-lucide="shield-check" style="width:20px;height:20px;color:var(--color-primary-500);"></i>
                                    About BalanceConf
                                </h3>
                                <div class="about-items">
                                    <div class="about-item">
                                        <span class="about-item-label">Version</span>
                                        <span class="about-item-value">1.0.0</span>
                                    </div>
                                    <div class="about-item">
                                        <span class="about-item-label">Database</span>
                                        <span class="about-item-value">SQLite (WAL mode)</span>
                                    </div>
                                    <div class="about-item">
                                        <span class="about-item-label">Credentials</span>
                                        <span class="about-item-value ${settings.credentials_configured ? '' : 'text-danger'}">
                                            ${settings.credentials_configured ? '✅ Configured' : '❌ Not set'}
                                        </span>
                                    </div>
                                    <div class="about-item">
                                        <span class="about-item-label">Organization</span>
                                        <span class="about-item-value">${settings.organization_name || '—'}</span>
                                    </div>
                                    <div class="about-item">
                                        <span class="about-item-label">Evidence Path</span>
                                        <span class="about-item-value" style="font-size: var(--font-size-xs); max-width: 200px; overflow: hidden; text-overflow: ellipsis;">
                                            ${settings.evidence_root_path || '—'}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <!-- Quick Links -->
                            <div class="settings-about-card">
                                <h3 class="info-card-title" style="display:flex; align-items:center; gap:8px;">
                                    <i data-lucide="link" style="width:20px;height:20px;color:var(--color-info-500);"></i>
                                    Quick Actions
                                </h3>
                                <div style="display:flex; flex-direction:column; gap:8px; margin-top: 12px;">
                                    <a href="#/configuration" class="btn btn-secondary btn-sm" style="justify-content:flex-start;">
                                        <i data-lucide="sliders-horizontal"></i> Open Configuration
                                    </a>
                                    <a href="#/activity" class="btn btn-secondary btn-sm" style="justify-content:flex-start;">
                                        <i data-lucide="scroll-text"></i> View Activity Log
                                    </a>
                                    <button class="btn btn-secondary btn-sm" style="justify-content:flex-start;" onclick="window.open('/api/evidence/open', '_blank')">
                                        <i data-lucide="folder-open"></i> Open Evidence Folder
                                    </button>
                                </div>
                            </div>
                        </div>

                        <!-- Right Column: Danger Zone -->
                        <div>
                            <div class="danger-zone">
                                <div class="danger-zone-header">
                                    <i data-lucide="alert-triangle"></i>
                                    <h3>Danger Zone</h3>
                                </div>
                                <div class="danger-zone-body">
                                    <div class="danger-action">
                                        <div class="danger-action-info">
                                            <strong>Clear Batches & Parties</strong>
                                            <p>Remove all batches, parties, email logs, and activity history. Configuration & credentials are preserved.</p>
                                        </div>
                                        <button class="btn-danger-action" id="btn-clear-batches">
                                            <i data-lucide="trash-2"></i> Clear
                                        </button>
                                    </div>

                                    <div class="danger-action">
                                        <div class="danger-action-info">
                                            <strong>Reset Credentials</strong>
                                            <p>Delete stored Gmail email & app password. You'll need to re-enter them in Configuration.</p>
                                        </div>
                                        <button class="btn-danger-action" id="btn-clear-creds">
                                            <i data-lucide="key"></i> Reset
                                        </button>
                                    </div>

                                    <div class="danger-action" style="background: var(--color-danger-50);">
                                        <div class="danger-action-info">
                                            <strong style="color: var(--color-danger-600);">Factory Reset</strong>
                                            <p>Delete ALL data — batches, parties, settings, credentials. Complete fresh start.</p>
                                        </div>
                                        <button class="btn-danger-action factory" id="btn-clear-all">
                                            <i data-lucide="alert-triangle"></i> Reset All
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <p class="text-xs text-muted" style="margin-top: 12px; padding: 0 4px;">
                                ⓘ A backup of the database is automatically created before any destructive action.
                            </p>
                        </div>
                    </div>
                </div>
            `;

            lucide.createIcons();
            this._bindEvents();
        } catch (err) {
            content.innerHTML = Components.emptyState('alert-circle', 'Error', err.message);
            lucide.createIcons();
        }
    },

    _bindEvents() {
        document.getElementById('btn-clear-batches')?.addEventListener('click', () => this._clearData('batches'));
        document.getElementById('btn-clear-creds')?.addEventListener('click', () => this._clearData('credentials'));
        document.getElementById('btn-clear-all')?.addEventListener('click', () => this._clearData('all'));
    },

    async _clearData(mode) {
        const labels = {
            batches: 'Clear all batches, parties and activity logs',
            credentials: 'Delete stored Gmail credentials',
            all: 'FACTORY RESET — delete ALL data and settings',
        };

        const userInput = prompt(
            `⚠ ${labels[mode]}\n\nThis action cannot be undone (a backup will be saved).\n\nType DELETE to confirm:`
        );

        if (!userInput || userInput.trim().toUpperCase() !== 'DELETE') {
            Toast.info('Cancelled', 'No data was cleared.');
            return;
        }

        try {
            const result = await API.clearData(mode);
            Toast.success('Data Cleared', result.message);

            // Re-render the page after a short delay
            setTimeout(() => {
                if (mode === 'all') {
                    App.navigate('/settings');
                } else {
                    this.render();
                }
            }, 1000);
        } catch (err) {
            Toast.error('Error', err.message);
        }
    },
};
