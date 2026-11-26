/**
 * Reusable UI component builders.
 */

const Components = {

    /**
     * Create a status tag HTML.
     */
    statusTag(status) {
        const labels = {
            'draft': 'Draft',
            'active': 'Active',
            'finalized': 'Finalized',
            'not_sent': 'Not Sent',
            'sent': 'Sent',
            'confirmed': 'Confirmed',
            'disputed': 'Disputed',
            'pending': 'Pending',
            'reminder_sent': 'Reminder Sent',
            'send_failed': 'Failed',
            'replied': 'Replied',
        };
        const cssClass = (status || 'draft').replace(/_/g, '-');
        return `<span class="status-tag status-${cssClass}">
                    <span class="status-dot"></span>
                    ${labels[status] || status}
                </span>`;
    },

    /**
     * Create a summary card.
     */
    summaryCard(label, value, icon, colorClass, meta = '') {
        return `
            <div class="summary-card card-${colorClass} animate-fadeInUp">
                <div class="card-icon icon-${colorClass}">
                    <i data-lucide="${icon}"></i>
                </div>
                <div class="card-info">
                    <div class="card-label">${label}</div>
                    <div class="card-value">${value}</div>
                    ${meta ? `<div class="card-meta">${meta}</div>` : ''}
                </div>
            </div>`;
    },

    /**
     * Format number as Indian currency.
     */
    formatCurrency(amount) {
        if (amount == null || isNaN(amount)) return '—';
        return new Intl.NumberFormat('en-IN', {
            style: 'currency',
            currency: 'INR',
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
        }).format(amount);
    },

    /**
     * Format a date string.
     */
    formatDate(dateStr) {
        if (!dateStr) return '—';
        const d = new Date(dateStr);
        return d.toLocaleDateString('en-IN', {
            day: '2-digit', month: 'short', year: 'numeric'
        });
    },

    /**
     * Format relative time.
     */
    timeAgo(dateStr) {
        if (!dateStr) return '';
        const d = new Date(dateStr);
        const now = new Date();
        const diff = Math.floor((now - d) / 1000);

        if (diff < 60) return 'just now';
        if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
        if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
        if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
        return Components.formatDate(dateStr);
    },

    /**
     * Create an empty state.
     */
    emptyState(icon, title, description, actionHtml = '') {
        return `
            <div class="empty-state animate-fadeIn">
                <i data-lucide="${icon}" class="empty-icon"></i>
                <h3 class="empty-title">${title}</h3>
                <p class="empty-desc">${description}</p>
                ${actionHtml ? `<div class="mt-4">${actionHtml}</div>` : ''}
            </div>`;
    },

    /**
     * Create loading state.
     */
    loadingState() {
        return `<div class="loading-state"><div class="spinner"></div><p>Loading...</p></div>`;
    },

    /**
     * Create a batch card for the list view.
     */
    batchCard(batch) {
        return `
            <div class="batch-card animate-fadeInUp" data-batch-id="${batch.batch_id}" onclick="App.navigate('/batches/${batch.batch_id}')">
                <div class="batch-card-info">
                    <div class="batch-card-title">
                        <span>${batch.client_name}</span>
                        ${Components.statusTag(batch.status)}
                    </div>
                    <div class="batch-card-meta">
                        <span><i data-lucide="hash" style="width:12px;height:12px;display:inline;vertical-align:-2px;"></i> ${batch.batch_id}</span>
                        <span><i data-lucide="calendar" style="width:12px;height:12px;display:inline;vertical-align:-2px;"></i> FY ${batch.financial_year}</span>
                        <span>${batch.confirmation_type}</span>
                        <span>&bull; ${batch.template_name || batch.template_id || 'Default'}</span>
                    </div>
                    ${batch.notes ? `<div class="batch-card-notes" style="font-size:12px; color:var(--color-neutral-500); margin-top:4px; font-style:italic; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${batch.notes}</div>` : ''}
                </div>
                <div class="batch-card-stats">
                    <div class="batch-stat">
                        <div class="batch-stat-value">${batch.total_parties || 0}</div>
                        <div class="batch-stat-label">Total</div>
                    </div>
                    <div class="batch-stat">
                        <div class="batch-stat-value text-success">${batch.confirmed_count || 0}</div>
                        <div class="batch-stat-label">Conf.</div>
                    </div>
                    <div class="batch-stat">
                        <div class="batch-stat-value text-warning">${batch.pending_count || 0}</div>
                        <div class="batch-stat-label">Pend.</div>
                    </div>
                    <div class="batch-stat">
                        <div class="batch-stat-value text-danger">${batch.disputed_count || 0}</div>
                        <div class="batch-stat-label">Disp.</div>
                    </div>
                </div>
                <div class="batch-card-actions">
                    <button class="btn-icon" title="More options" onclick="event.stopPropagation()">
                        <i data-lucide="more-vertical"></i>
                    </button>
                </div>
            </div>`;
    },
};
