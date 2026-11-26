/**
 * Dashboard Page — Overview with summary cards, quick actions, confirmation rate,
 * recent batches, and live activity feed.
 */

const DashboardPage = {
    async render() {
        const content = document.getElementById('page-content');
        content.innerHTML = Components.loadingState();

        try {
            const [data, listenerStatus] = await Promise.all([
                API.dashboardSummary(),
                API.listenerStatus().catch(() => ({ active: false })),
            ]);

            const s = data.summary || {};
            const batches = data.batches || [];
            const activities = data.recent_activity || [];

            // Calculate confirmation rate
            const totalSent = (s.total_sent || 0) + (s.total_confirmed || 0) + (s.total_disputed || 0);
            const totalResponded = (s.total_confirmed || 0) + (s.total_disputed || 0);
            const responseRate = totalSent > 0 ? Math.round((totalResponded / totalSent) * 100) : 0;
            const confirmRate = totalResponded > 0 ? Math.round((s.total_confirmed / totalResponded) * 100) : 0;

            content.innerHTML = `
                <div class="animate-fadeIn">
                    <!-- Welcome & Quick Actions -->
                    <div class="dashboard-welcome">
                        <div class="welcome-text">
                            <h2>Good ${this._getGreeting()}</h2>
                            <p class="text-muted">Here's your audit confirmation overview</p>
                        </div>
                        <div class="welcome-actions">
                            <button class="btn btn-primary btn-sm" onclick="App.navigate('/batches'); setTimeout(() => BatchesPage.openNewBatchModal(), 300)">
                                <i data-lucide="plus"></i> New Batch
                            </button>
                            <button class="btn ${listenerStatus.active ? 'btn-success' : 'btn-secondary'} btn-sm" onclick="App.navigate('/activity')">
                                <i data-lucide="${listenerStatus.active ? 'radio' : 'radio'}"></i>
                                ${listenerStatus.active ? 'Listener Active' : 'Listener Off'}
                            </button>
                        </div>
                    </div>

                    <!-- Summary Cards -->
                    <div class="cards-grid">
                        ${Components.summaryCard('Total Parties', s.total_parties || 0, 'users', 'total', `${s.total_batches || 0} batches`)}
                        ${Components.summaryCard('Sent', s.total_sent || 0, 'send', 'sent', 'Emails dispatched')}
                        ${Components.summaryCard('Confirmed', s.total_confirmed || 0, 'check-circle', 'confirmed', 'Replies received')}
                        ${Components.summaryCard('Disputed', s.total_disputed || 0, 'alert-circle', 'disputed', 'Need attention')}
                        ${Components.summaryCard('Pending', s.total_pending || 0, 'clock', 'pending', 'Awaiting reply')}
                    </div>

                    <!-- Middle Row: Response Rate + Recent Batches -->
                    <div class="dashboard-row" style="display:grid;grid-template-columns:360px 1fr;gap:24px;margin-top:24px;">
                        <!-- Response Rate Ring -->
                        <div class="info-card">
                            <div class="info-card-header">
                                <h3 class="info-card-title">Response Rate</h3>
                            </div>
                            <div class="rate-display">
                                <div class="rate-ring" style="--rate: ${responseRate}; --ring-color: var(--color-primary-500)">
                                    <svg viewBox="0 0 120 120" class="rate-ring-svg">
                                        <circle class="rate-ring-bg" cx="60" cy="60" r="52" />
                                        <circle class="rate-ring-fill" cx="60" cy="60" r="52"
                                                style="stroke-dasharray: ${responseRate * 3.267} 326.7" />
                                    </svg>
                                    <div class="rate-ring-value">${responseRate}%</div>
                                </div>
                                <div class="rate-breakdown">
                                    <div class="rate-item">
                                        <span class="rate-dot" style="background:var(--color-success-500)"></span>
                                        <span class="text-sm">Confirmed</span>
                                        <span class="text-sm font-semibold">${confirmRate}%</span>
                                    </div>
                                    <div class="rate-item">
                                        <span class="rate-dot" style="background:var(--color-danger-500)"></span>
                                        <span class="text-sm">Disputed</span>
                                        <span class="text-sm font-semibold">${totalResponded > 0 ? (100 - confirmRate) : 0}%</span>
                                    </div>
                                    <div class="rate-item">
                                        <span class="rate-dot" style="background:var(--color-neutral-300)"></span>
                                        <span class="text-sm">No Reply</span>
                                        <span class="text-sm font-semibold">${totalSent > 0 ? (100 - responseRate) : 0}%</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <!-- Recent Batches -->
                        <div class="info-card">
                            <div class="info-card-header">
                                <h3 class="info-card-title">Recent Batches</h3>
                                <button class="btn btn-ghost btn-sm" onclick="App.navigate('/batches')">
                                    View All <i data-lucide="arrow-right" style="width:14px;height:14px"></i>
                                </button>
                            </div>
                            <div id="recent-batches-list">
                                ${batches.length === 0
                    ? Components.emptyState('layers', 'No Batches Yet',
                        'Create your first confirmation batch.',
                        '<button class="btn btn-primary btn-sm" onclick="App.navigate(\'/batches\'); setTimeout(() => BatchesPage.openNewBatchModal(), 300)"><i data-lucide="plus"></i> Create Batch</button>')
                    : `<div class="batch-list-compact">
                                        ${batches.slice(0, 5).map(b => this._compactBatchRow(b)).join('')}
                                       </div>`
                }
                            </div>
                        </div>
                    </div>

                    <!-- Recent Activity -->
                    <div class="info-card" style="margin-top:24px">
                        <div class="info-card-header">
                            <h3 class="info-card-title">Recent Activity</h3>
                            <button class="btn btn-ghost btn-sm" onclick="App.navigate('/activity')">
                                View All <i data-lucide="arrow-right" style="width:14px;height:14px"></i>
                            </button>
                        </div>
                        <div id="activity-feed">
                            ${this._renderActivityFeed(activities)}
                        </div>
                    </div>
                </div>
            `;

            lucide.createIcons();
        } catch (err) {
            content.innerHTML = Components.emptyState('wifi-off', 'Connection Error',
                `Could not load dashboard data. ${err.message}`);
            lucide.createIcons();
        }
    },

    _getGreeting() {
        const h = new Date().getHours();
        if (h < 12) return 'Morning';
        if (h < 17) return 'Afternoon';
        return 'Evening';
    },

    _compactBatchRow(b) {
        const total = b.total_parties || 0;
        const confirmed = b.confirmed_count || 0;
        const disputed = b.disputed_count || 0;
        const pending = b.pending_count || 0;
        const pctConf = total > 0 ? Math.round((confirmed / total) * 100) : 0;
        const pctDisp = total > 0 ? Math.round((disputed / total) * 100) : 0;
        const pctPend = total > 0 ? Math.round((pending / total) * 100) : 0;

        return `
            <div class="compact-batch-row" onclick="App.navigate('/batches/${b.batch_id}')">
                <div class="compact-batch-info">
                    <div class="compact-batch-name">
                        <span class="text-sm font-semibold">${b.client_name}</span>
                        ${Components.statusTag(b.status)}
                    </div>
                    <span class="text-xs text-muted">${b.batch_id} • FY ${b.financial_year} • ${total} parties</span>
                </div>
                <div class="compact-batch-progress">
                    <div class="progress-bar-stacked">
                        <div class="progress-segment progress-confirmed" style="width:${pctConf}%" title="${confirmed} confirmed"></div>
                        <div class="progress-segment progress-disputed" style="width:${pctDisp}%" title="${disputed} disputed"></div>
                        <div class="progress-segment progress-pending" style="width:${pctPend}%" title="${pending} pending"></div>
                    </div>
                </div>
            </div>
        `;
    },

    _renderActivityFeed(activities) {
        if (!activities.length) {
            return '<p class="text-muted text-sm" style="padding: 16px 0;">No recent activity.</p>';
        }

        const icons = {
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

        return activities.slice(0, 10).map(a => `
            <div class="activity-row">
                <div class="activity-icon">
                    <i data-lucide="${icons[a.action] || 'circle'}" style="width:14px;height:14px"></i>
                </div>
                <div class="activity-body">
                    <span class="text-sm">${this._formatAction(a)}</span>
                </div>
                <div class="activity-time text-xs text-muted">${Components.timeAgo(a.created_at)}</div>
            </div>
        `).join('');
    },

    _formatAction(a) {
        const labels = {
            'BATCH_CREATED': `Created batch for <strong>${a.client_name || 'Unknown'}</strong>`,
            'BATCH_DELETED': 'Deleted a batch',
            'PARTY_STATUS_CHANGED': `<strong>${a.party_name || 'Party'}</strong> status changed`,
            'SETTINGS_UPDATED': 'Settings updated',
            'CONNECTION_TEST': 'Connection test performed',
            'LISTENER_STARTED': 'Email listener started',
            'LISTENER_STOPPED': 'Email listener stopped',
            'REPLY_RECEIVED': `Reply received from <strong>${a.party_name || 'Unknown'}</strong>`,
            'REMINDER_SENT': `Reminder sent to <strong>${a.party_name || 'Unknown'}</strong>`,
            'EMAIL_SENT': `Email sent to <strong>${a.party_name || 'Unknown'}</strong>`,
            'MANUAL_POLL': 'Manual inbox poll',
        };
        return labels[a.action] || a.action.replace(/_/g, ' ');
    },
};
