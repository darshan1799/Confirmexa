/**
 * Activity & Automation Page — Listener controls, activity log, and reminders.
 */

const ActivityPage = {
    _pollInterval: null,

    async render() {
        const content = document.getElementById('page-content');
        content.innerHTML = Components.loadingState();

        try {
            // Fetch listener status and activity in parallel
            const [status, activities] = await Promise.all([
                API.listenerStatus(),
                API.getActivity(100),
            ]);

            content.innerHTML = `
                <div class="animate-fadeIn">
                    <div class="page-subheader">
                        <p class="page-subheader-desc">IMAP listener, reminders, and system activity log</p>
                    </div>

                    <!-- Listener Control Panel -->
                    <div class="listener-panel">
                        <div class="listener-status-bar">
                            <div class="listener-indicator ${status.active ? 'active' : 'inactive'}">
                                <span class="listener-dot"></span>
                                <span class="listener-label">${status.active ? 'Listener Active' : 'Listener Stopped'}</span>
                            </div>
                            <div class="listener-actions">
                                ${status.active
                    ? '<button class="btn btn-danger btn-sm" id="btn-stop-listener"><i data-lucide="square"></i> Stop</button>'
                    : '<button class="btn btn-success btn-sm" id="btn-start-listener"><i data-lucide="play"></i> Start Listener</button>'
                }
                                <button class="btn btn-secondary btn-sm" id="btn-poll-now" title="Manual poll">
                                    <i data-lucide="refresh-cw"></i> Poll Now
                                </button>
                                <button class="btn btn-secondary btn-sm" id="btn-check-reminders" title="Check reminders">
                                    <i data-lucide="bell"></i> Check Reminders
                                </button>
                            </div>
                        </div>

                        <div class="listener-stats">
                            <div class="listener-stat">
                                <span class="listener-stat-label">Total Polls</span>
                                <span class="listener-stat-value" id="stat-total-polls">${status.total_polls || 0}</span>
                            </div>
                            <div class="listener-stat">
                                <span class="listener-stat-label">Matches Found</span>
                                <span class="listener-stat-value" id="stat-matches">${status.matches_found || 0}</span>
                            </div>
                            <div class="listener-stat">
                                <span class="listener-stat-label">Last Poll</span>
                                <span class="listener-stat-value text-sm" id="stat-last-poll">${status.last_poll ? Components.formatDate(status.last_poll) : 'Never'}</span>
                            </div>
                            <div class="listener-stat">
                                <span class="listener-stat-label">Errors</span>
                                <span class="listener-stat-value ${status.consecutive_errors > 0 ? 'text-danger' : ''}" id="stat-errors">${status.consecutive_errors || 0}</span>
                            </div>
                            <div class="listener-stat">
                                <span class="listener-stat-label">Reminders Sent</span>
                                <span class="listener-stat-value" id="stat-reminders">${status.reminder_sent_count || 0}</span>
                            </div>
                            ${status.last_error ? `
                            <div class="listener-stat" style="grid-column: span 2">
                                <span class="listener-stat-label">Last Error</span>
                                <span class="listener-stat-value text-danger text-xs">${status.last_error}</span>
                            </div>
                            ` : ''}
                        </div>
                    </div>

                    <!-- Activity Log -->
                    <div class="table-container" style="margin-top:24px">
                        <div class="table-toolbar">
                            <div class="table-toolbar-left">
                                <h3 style="margin:0;font-size:1rem">Activity Log</h3>
                                <div class="table-filter" id="activity-filters">
                                    <button class="filter-chip active" data-filter="all" onclick="ActivityPage.filterActivity('all', this)">All</button>
                                    <button class="filter-chip" data-filter="email" onclick="ActivityPage.filterActivity('email', this)">Email</button>
                                    <button class="filter-chip" data-filter="party" onclick="ActivityPage.filterActivity('party', this)">Party</button>
                                    <button class="filter-chip" data-filter="system" onclick="ActivityPage.filterActivity('system', this)">System</button>
                                    <button class="filter-chip" data-filter="batch" onclick="ActivityPage.filterActivity('batch', this)">Batch</button>
                                </div>
                            </div>
                            <button class="btn btn-ghost btn-sm" onclick="ActivityPage.render()" title="Refresh">
                                <i data-lucide="refresh-cw"></i>
                            </button>
                        </div>
                        <div class="data-table-wrapper" style="max-height:500px;overflow-y:auto">
                            <table class="data-table" id="activity-table">
                                <thead>
                                    <tr>
                                        <th style="width:160px">Time</th>
                                        <th>Action</th>
                                        <th style="width:80px">Category</th>
                                        <th>Batch / Client</th>
                                        <th>Party</th>
                                        <th>Details</th>
                                        <th style="width:70px">Actor</th>
                                    </tr>
                                </thead>
                                <tbody id="activity-tbody">
                                    ${this._renderActivityRows(activities)}
                                </tbody>
                            </table>
                        </div>
                        <div class="table-pagination">
                            <span class="table-pagination-info">${activities.length} entries</span>
                        </div>
                    </div>
                </div>
            `;

            this._activities = activities;
            this._setupEventListeners(status);
            lucide.createIcons();

            // Auto-refresh status every 30 seconds if listener is active
            if (status.active) {
                this._startStatusPolling();
            }

        } catch (err) {
            content.innerHTML = Components.emptyState('alert-circle', 'Error', err.message);
            lucide.createIcons();
        }
    },

    _renderActivityRows(activities) {
        if (!activities || !activities.length) {
            return '<tr><td colspan="7" class="text-center text-muted" style="padding:32px">No activity recorded yet.</td></tr>';
        }

        const actionIcons = {
            'BATCH_CREATED': 'plus-circle',
            'PARTY_STATUS_CHANGED': 'activity',
            'REPLY_RECEIVED': 'mail',
            'REMINDER_SENT': 'bell',
            'LISTENER_STARTED': 'play',
            'LISTENER_STOPPED': 'square',
            'MANUAL_POLL': 'refresh-cw',
            'EMAIL_SENT': 'send',
            'PDF_GENERATED': 'file-text',
        };

        const actionColors = {
            'email': 'var(--color-primary-500)',
            'party': 'var(--color-warning-500)',
            'system': 'var(--color-neutral-500)',
            'batch': 'var(--color-success-500)',
        };

        return activities.map(a => {
            const icon = actionIcons[a.action] || 'circle';
            const color = actionColors[a.category] || 'var(--color-neutral-400)';
            const action = (a.action || '').replace(/_/g, ' ');

            // Parse details JSON
            let detailText = '';
            if (a.details) {
                try {
                    const d = typeof a.details === 'string' ? JSON.parse(a.details) : a.details;
                    if (d.from) detailText += `From: ${d.from} `;
                    if (d.status) detailText += `→ ${d.status} `;
                    if (d.match_type) detailText += `(${d.match_type}) `;
                    if (d.level) detailText += `L${d.level} `;
                    if (d.to) detailText += `To: ${d.to} `;
                    if (d.from && !detailText) detailText = JSON.stringify(d);
                    if (!detailText) detailText = Object.entries(d).map(([k, v]) => `${k}: ${v}`).join(', ');
                } catch { detailText = String(a.details).substring(0, 80); }
            }

            return `
                <tr data-category="${a.category}">
                    <td class="text-xs text-muted" style="white-space:nowrap">${Components.formatDate(a.created_at)}</td>
                    <td>
                        <div class="flex items-center gap-2">
                            <i data-lucide="${icon}" style="width:14px;height:14px;color:${color}"></i>
                            <span class="text-sm">${action}</span>
                        </div>
                    </td>
                    <td>${Components.statusTag(a.category)}</td>
                    <td class="text-sm">${a.client_name || '—'}</td>
                    <td class="text-sm">${a.party_name || '—'}</td>
                    <td class="text-xs text-muted" style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${detailText || '—'}</td>
                    <td class="text-xs text-muted">${a.actor || 'system'}</td>
                </tr>
            `;
        }).join('');
    },

    _setupEventListeners(status) {
        const startBtn = document.getElementById('btn-start-listener');
        const stopBtn = document.getElementById('btn-stop-listener');
        const pollBtn = document.getElementById('btn-poll-now');
        const reminderBtn = document.getElementById('btn-check-reminders');

        startBtn?.addEventListener('click', async () => {
            startBtn.disabled = true;
            startBtn.innerHTML = '<div class="spinner" style="width:14px;height:14px;border-width:2px"></div> Starting...';
            try {
                await API.startListener();
                Toast.success('Listener Started', 'IMAP polling is now active.');
                this.render();
            } catch (err) {
                Toast.error('Error', err.message);
                startBtn.disabled = false;
                startBtn.innerHTML = '<i data-lucide="play"></i> Start Listener';
                lucide.createIcons();
            }
        });

        stopBtn?.addEventListener('click', async () => {
            stopBtn.disabled = true;
            try {
                await API.stopListener();
                Toast.info('Listener Stopped', 'IMAP polling is now stopped.');
                this._stopStatusPolling();
                this.render();
            } catch (err) {
                Toast.error('Error', err.message);
            }
        });

        pollBtn?.addEventListener('click', async () => {
            pollBtn.disabled = true;
            pollBtn.innerHTML = '<div class="spinner" style="width:14px;height:14px;border-width:2px"></div> Polling...';
            try {
                const result = await API.pollNow();
                const pr = result.last_poll_result || {};
                Toast.success('Poll Complete',
                    `${pr.total || 0} emails found, ${pr.matched || 0} matched.`);
                this.render();
            } catch (err) {
                Toast.error('Poll Error', err.message);
                pollBtn.disabled = false;
                pollBtn.innerHTML = '<i data-lucide="refresh-cw"></i> Poll Now';
                lucide.createIcons();
            }
        });

        reminderBtn?.addEventListener('click', async () => {
            reminderBtn.disabled = true;
            reminderBtn.innerHTML = '<div class="spinner" style="width:14px;height:14px;border-width:2px"></div> Checking...';
            try {
                const result = await API.checkReminders();
                Toast.success('Reminder Check',
                    `${result.reminder_sent_count || 0} reminders sent.`);
                this.render();
            } catch (err) {
                Toast.error('Error', err.message);
                reminderBtn.disabled = false;
                reminderBtn.innerHTML = '<i data-lucide="bell"></i> Check Reminders';
                lucide.createIcons();
            }
        });
    },

    filterActivity(category, btn) {
        // Update active filter chip
        document.querySelectorAll('#activity-filters .filter-chip').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');

        // Filter table rows
        const rows = document.querySelectorAll('#activity-tbody tr');
        rows.forEach(row => {
            if (category === 'all' || row.dataset.category === category) {
                row.style.display = '';
            } else {
                row.style.display = 'none';
            }
        });
    },

    _startStatusPolling() {
        this._stopStatusPolling();
        this._pollInterval = setInterval(async () => {
            try {
                const status = await API.listenerStatus();
                // Update stats without full re-render
                const el = (id, val) => {
                    const e = document.getElementById(id);
                    if (e) e.textContent = val;
                };
                el('stat-total-polls', status.total_polls || 0);
                el('stat-matches', status.matches_found || 0);
                el('stat-last-poll', status.last_poll ? Components.formatDate(status.last_poll) : 'Never');
                el('stat-errors', status.consecutive_errors || 0);
                el('stat-reminders', status.reminder_sent_count || 0);

                if (!status.active) {
                    this._stopStatusPolling();
                }
            } catch { /* ignore polling errors */ }
        }, 30000);
    },

    _stopStatusPolling() {
        if (this._pollInterval) {
            clearInterval(this._pollInterval);
            this._pollInterval = null;
        }
    },
};
