/**
 * Batches Page — List, create, and view confirmation batches.
 */

const BatchesPage = {
    async render() {
        const content = document.getElementById('page-content');
        content.innerHTML = Components.loadingState();

        try {
            const batches = await API.listBatches();

            content.innerHTML = `
                <div class="animate-fadeIn">
                    <div class="page-subheader">
                        <p class="page-subheader-desc">Manage your balance confirmation batches</p>
                        <div class="page-subheader-actions">
                            <button class="btn btn-primary btn-sm" onclick="BatchesPage.openNewBatchModal()">
                                <i data-lucide="plus"></i> New Batch
                            </button>
                        </div>
                    </div>
                    <div id="batches-list" class="flex flex-col gap-3">
                        ${batches.length === 0
                    ? Components.emptyState('layers', 'No Batches Yet',
                        'Upload an Excel trial balance to create your first batch.')
                    : batches.map(b => Components.batchCard(b)).join('')
                }
                    </div>
                </div>
            `;

            lucide.createIcons();
        } catch (err) {
            content.innerHTML = Components.emptyState('alert-circle', 'Error',
                `Failed to load batches: ${err.message}`);
            lucide.createIcons();
        }
    },

    // ── Helpers ────────────────────────────────────────
    /**
     * Build <option> list for the Financial Year selector.
     * @param {string} [selectedFY] - Pre-select this value (e.g. '2024-25'). Falls back to current FY.
     */
    _buildFYOptions(selectedFY) {
        const now = new Date();
        // Indian FY: April–March. If month >= April (3), current FY started this year.
        const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
        const years = [startYear - 1, startYear, startYear + 1];
        const currentFY = `${startYear}-${String(startYear + 1).slice(2)}`;
        const active = selectedFY || currentFY;
        return years.map(y => {
            const fy = `${y}-${String(y + 1).slice(2)}`;
            return `<option value="${fy}" ${fy === active ? 'selected' : ''}>${fy}</option>`;
        }).join('');
    },

    async openNewBatchModal() {
        // Load settings and templates in parallel
        let initialTemplates = [];
        let reminderTemplates = [];
        let defaultTemplateId = 'initial_business';
        try {
            const [initialTpl, reminderTpl, settings] = await Promise.all([
                API.listTemplates('initial'),
                API.listTemplates('reminder'),
                API.getSettings(),
            ]);
            initialTemplates = initialTpl || [];
            reminderTemplates = reminderTpl || [];
            defaultTemplateId = settings?.default_pdf_template || 'initial_business';
        } catch (e) {
            console.warn('Could not load templates for batch modal:', e);
        }

        const templateOptions = initialTemplates.map(t =>
            `<option value="${t.template_id}" ${t.template_id === defaultTemplateId ? 'selected' : ''}>${t.name}${t.is_default ? ' (Default)' : ''}</option>`
        ).join('');

        const reminderOptions = reminderTemplates.map(t =>
            `<option value="${t.template_id}">${t.name}</option>`
        ).join('');

        Modal.open({
            title: 'Create New Batch',
            body: `
                <form id="new-batch-form">
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Client Name <span class="required">*</span></label>
                            <input type="text" class="form-input" id="batch-client" placeholder="e.g., Sample Pvt Ltd" required>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Financial Year <span class="required">*</span></label>
                            <select class="form-select" id="batch-fy">
                                ${this._buildFYOptions()}
                            </select>
                        </div>
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Confirmation Date <span class="required">*</span></label>
                            <input type="date" class="form-input" id="batch-date" value="${new Date().toISOString().slice(0, 10)}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Confirmation Type</label>
                            <select class="form-select" id="batch-type">
                                <option value="debtors">Debtors</option>
                                <option value="creditors">Creditors</option>
                                <option value="banks">Banks</option>
                            </select>
                        </div>
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Confirmation Template</label>
                            <select class="form-select" id="batch-template">
                                ${templateOptions || '<option value="">No templates found</option>'}
                            </select>
                            <span class="form-hint">Initial Email + PDF template.</span>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Reminder Template</label>
                            <select class="form-select" id="batch-reminder-template">
                                <option value="">Auto Escalation (Level 1/2/3)</option>
                                ${reminderOptions}
                            </select>
                            <span class="form-hint">Dynamic ordinal template.</span>
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Notes</label>
                        <textarea class="form-textarea" id="batch-notes" rows="2" placeholder="Optional notes..."></textarea>
                    </div>
                </form>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn btn-primary" id="btn-create-batch">
                    <i data-lucide="plus"></i> Create Batch
                </button>
            `,
        });

        setTimeout(() => {
            document.getElementById('btn-create-batch')?.addEventListener('click', () => this._createBatch());
            document.getElementById('batch-client')?.focus();
            lucide.createIcons();
        }, 100);
    },

    async _createBatch() {
        const client = document.getElementById('batch-client')?.value?.trim();
        const fy = document.getElementById('batch-fy')?.value;
        const date = document.getElementById('batch-date')?.value;
        const type = document.getElementById('batch-type')?.value;
        const templateId = document.getElementById('batch-template')?.value || '';
        const reminderTemplateId = document.getElementById('batch-reminder-template')?.value || '';
        const notes = document.getElementById('batch-notes')?.value?.trim();

        if (!client) {
            Toast.warning('Missing Field', 'Client name is required.');
            return;
        }
        if (!date) {
            Toast.warning('Missing Field', 'Confirmation date is required.');
            return;
        }

        try {
            const batch = await API.createBatch({
                client_name: client,
                financial_year: fy,
                confirmation_date: date,
                confirmation_type: type,
                template_id: templateId,
                reminder_template_id: reminderTemplateId,
                notes: notes,
            });

            Modal.close();
            Toast.success('Batch Created', `Batch ${batch.batch_id} created successfully.`);
            App.navigate(`/batches/${batch.batch_id}`);
        } catch (err) {
            Toast.error('Error', err.message);
        }
    },

    /** Render a single batch detail page */
    async renderDetail(batchId) {
        const content = document.getElementById('page-content');
        content.innerHTML = Components.loadingState();

        try {
            const batch = await API.getBatch(batchId);
            const parties = batch.parties || [];
            const hasParties = parties.length > 0;

            // Resolve template display name for the sub-header
            const _tplLabel = batch.template_name || batch.template_id || 'Default Template';
            const _remTplLabel = batch.reminder_template_name || batch.reminder_template_id || 'Auto Escalation';

            const isFinalized = batch.status === 'finalized';
            const canSend = !isFinalized;
            const canEdit = !isFinalized;

            // Completion score
            const total = batch.total_parties || 0;
            const confirmed = batch.confirmed_count || 0;
            const disputed = batch.disputed_count || 0;
            const resolved = confirmed + disputed;
            const pct = total > 0 ? Math.round((resolved / total) * 100) : 0;

            content.innerHTML = `
                <div class="animate-fadeIn">

                    <!-- Client name + actions sub-header -->
                    <div class="page-subheader">
                        <div class="page-subheader-left">
                            <div class="page-subheader-title">
                                <button class="btn-icon" onclick="App.navigate('/batches')" title="Back to batches">
                                    <i data-lucide="arrow-left"></i>
                                </button>
                                ${batch.client_name}
                                ${Components.statusTag(batch.status)}
                                ${total > 0 ? `<span style="margin-left:8px;font-size:12px;font-weight:500;color:var(--color-neutral-500);">${resolved}/${total} resolved (${pct}%)</span>` : ''}
                            </div>
                            <p class="page-subheader-desc">
                                ${batch.batch_id} &bull; FY ${batch.financial_year} &bull; ${batch.confirmation_type}
                                &bull; <i data-lucide="layout-template" style="width:12px;height:12px;vertical-align:-1px;" title="Initial Template"></i>
                                <span title="Initial template used for this batch">${_tplLabel}</span>
                                &bull; <i data-lucide="bell" style="width:12px;height:12px;vertical-align:-1px;" title="Reminder Template"></i>
                                <span title="Template used for follow-up reminders">${_remTplLabel}</span>
                            </p>
                            ${batch.notes ? `
                                <div class="flex items-center gap-2 mt-2 text-sm text-neutral-500">
                                    <i data-lucide="info" style="width:14px;height:14px;color:var(--color-primary-500)"></i>
                                    <span style="font-style: italic;">${batch.notes}</span>
                                </div>
                            ` : ''}
                        </div>
                        <div class="page-subheader-actions">
                            ${canEdit ? `
                                <button class="btn btn-secondary btn-sm" onclick="BatchesPage.openUploadModal('${batchId}')" title="Upload Excel"><i data-lucide="upload"></i> Upload Excel</button>
                                <button class="btn btn-secondary btn-sm" onclick="BatchesPage.openAddPartyModal('${batchId}')"><i data-lucide="user-plus"></i> Add Party</button>
                                ${hasParties ? `<button class="btn btn-secondary btn-sm" onclick="BatchesPage.generatePdfs('${batchId}')"><i data-lucide="file-text"></i> Generate PDFs</button>` : ''}
                                ${canSend && hasParties ? `<button class="btn btn-primary btn-sm" onclick="BatchesPage.sendAllEmails('${batchId}')"><i data-lucide="send"></i> Send All</button>` : ''}
                            ` : ''}
                            ${isFinalized ? `
                                ${hasParties ? `<button class="btn btn-success btn-sm" onclick="window.open('/api/batches/${batchId}/export', '_blank')" title="Export Report"><i data-lucide="download"></i> Export</button>` : ''}
                                <button class="btn btn-secondary btn-sm" onclick="BatchesPage.reOpenBatch('${batchId}')" title="Re-open Batch"><i data-lucide="lock-open"></i> Re-open</button>
                            ` : ''}
                            ${canEdit && hasParties ? `<button class="btn btn-secondary btn-sm" style="border-color:var(--color-success-300);color:var(--color-success-700);" onclick="BatchesPage.finalizeBatch('${batchId}')" title="Finalize and lock batch"><i data-lucide="lock"></i> Finalize</button>` : ''}
                            <button class="btn btn-secondary btn-sm" onclick="BatchesPage.openBatchSettings('${batchId}')" title="Batch settings"><i data-lucide="settings"></i></button>
                        </div>
                    </div>

                    ${isFinalized ? `
                        <div style="padding:10px 16px;background:var(--color-neutral-50);border:1px solid var(--color-neutral-200);border-radius:var(--radius-md);margin-bottom:16px;display:flex;align-items:center;gap:8px;font-size:13px;color:var(--color-neutral-600);">
                            <i data-lucide="lock" style="width:14px;height:14px;color:var(--color-neutral-400)"></i>
                            <div style="flex:1">
                                <strong>This batch is Finalized.</strong> Automatic reply tracking is paused and edits are locked. 
                                <span style="color:var(--color-neutral-500); margin-left:4px;">You can now export the final report. Re-open the batch to resume edits or tracking.</span>
                            </div>
                        </div>
                    ` : ''}

                    <!-- Completion Progress -->
                    ${total > 0 ? `
                    <div style="margin-bottom:16px;background:var(--color-white);border:1px solid var(--color-neutral-200);border-radius:var(--radius-md);padding:12px 16px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                            <span style="font-size:12px;font-weight:600;color:var(--color-neutral-600);">Completion Progress</span>
                            <span style="font-size:12px;color:var(--color-neutral-500);">${confirmed} confirmed, ${disputed} disputed, ${(batch.pending_count || 0)} pending</span>
                        </div>
                        <div style="width:100%;height:6px;background:var(--color-neutral-100);border-radius:3px;overflow:hidden;">
                            <div style="display:flex;height:100%;">
                                <div style="width:${total > 0 ? Math.round(confirmed / total * 100) : 0}%;background:var(--color-success-500);transition:width 0.5s;"></div>
                                <div style="width:${total > 0 ? Math.round(disputed / total * 100) : 0}%;background:var(--color-danger-400);transition:width 0.5s;"></div>
                                <div style="width:${total > 0 ? Math.round((batch.pending_count || 0) / total * 100) : 0}%;background:var(--color-warning-400);transition:width 0.5s;"></div>
                            </div>
                        </div>
                    </div>
                    ` : ''}

                    <!-- Summary Cards -->

                    <div class="cards-grid">
                        ${Components.summaryCard('Total', batch.total_parties || 0, 'users', 'total')}
                        ${Components.summaryCard('Sent', batch.sent_count || 0, 'send', 'sent')}
                        ${Components.summaryCard('Confirmed', batch.confirmed_count || 0, 'check-circle', 'confirmed')}
                        ${Components.summaryCard('Disputed', batch.disputed_count || 0, 'alert-circle', 'disputed')}
                        ${Components.summaryCard('Pending', batch.pending_count || 0, 'clock', 'pending')}
                    </div>

                    <!-- Parties Table -->
                    <div class="table-container">
                        <div class="table-toolbar">
                            <div class="table-toolbar-left">
                                <div class="table-search">
                                    <i data-lucide="search" class="search-icon"></i>
                                    <input type="text" placeholder="Search parties..." id="party-search"
                                           oninput="BatchesPage.filterParties(this.value)">
                                </div>
                                <div class="table-filter" id="status-filters">
                                    <button class="filter-chip active" data-filter="all" onclick="BatchesPage.applyFilter('all', this)">All</button>
                                    <button class="filter-chip" data-filter="not_sent" onclick="BatchesPage.applyFilter('not_sent', this)">Not Sent</button>
                                    <button class="filter-chip" data-filter="sent" onclick="BatchesPage.applyFilter('sent', this)">Sent</button>
                                    <button class="filter-chip" data-filter="confirmed" onclick="BatchesPage.applyFilter('confirmed', this)">Confirmed</button>
                                    <button class="filter-chip" data-filter="disputed" onclick="BatchesPage.applyFilter('disputed', this)">Disputed</button>
                                </div>
                            </div>
                            ${canEdit ? `
                            <div id="bulk-actions" style="display:none;">
                                <button class="btn btn-sm btn-secondary" onclick="BatchesPage.bulkMarkStatus('confirmed')" style="font-size:12px;">
                                    <i data-lucide="check-circle" style="width:12px;height:12px"></i> Mark Confirmed
                                </button>
                                <button class="btn btn-sm btn-secondary" onclick="BatchesPage.bulkMarkStatus('disputed')" style="font-size:12px;">
                                    <i data-lucide="x-circle" style="width:12px;height:12px"></i> Mark Disputed
                                </button>
                            </div>` : ''}
                        </div>
                        <div class="data-table-wrapper">
                            <table class="data-table" id="parties-table">
                                <thead>
                                    <tr>
                                        <th class="cell-checkbox"><input type="checkbox" id="select-all"></th>
                                        <th>Party Name</th>
                                        <th>Email</th>
                                        <th class="cell-amount">Balance</th>
                                        <th>Status</th>
                                        <th>Sent</th>
                                        <th>Reply</th>
                                        <th>Actions</th>
                                    </tr>
                                </thead>
                                <tbody id="parties-tbody">
                                    ${this._renderPartiesRows(parties)}
                                </tbody>
                            </table>
                        </div>
                        <div class="table-pagination">
                            <span class="table-pagination-info">${parties.length} parties</span>
                        </div>
                    </div>
                </div>
            `;

            // Store parties for filtering
            this._currentParties = parties;
            this._currentBatchId = batchId;

            // Select-all checkbox + bulk actions visibility
            const _updateBulkBar = () => {
                const checked = document.querySelectorAll('#parties-tbody input[type=checkbox]:checked').length;
                const bar = document.getElementById('bulk-actions');
                if (bar) bar.style.display = checked > 0 ? 'flex' : 'none';
            };

            document.getElementById('select-all')?.addEventListener('change', (e) => {
                document.querySelectorAll('#parties-tbody input[type=checkbox]')
                    .forEach(cb => cb.checked = e.target.checked);
                _updateBulkBar();
            });

            // Delegate checkbox changes for individual rows
            document.getElementById('parties-tbody')?.addEventListener('change', (e) => {
                if (e.target.type === 'checkbox') _updateBulkBar();
            });

            lucide.createIcons();
        } catch (err) {
            content.innerHTML = Components.emptyState('alert-circle', 'Error',
                `Failed to load batch: ${err.message}`);
            lucide.createIcons();
        }
    },

    _currentParties: [],
    _currentBatchId: null,
    _currentFilter: 'all',

    _renderPartiesRows(parties) {
        if (!parties.length) {
            return `<tr><td colspan="8" class="text-center text-muted" style="padding:32px">
                No parties found. Add parties or upload an Excel file.
            </td></tr>`;
        }

        return parties.map(p => {
            // CC badge shown alongside email address when a CC is configured
            const ccBadge = p.email_cc
                ? `<span class="badge badge-default" style="font-size:10px;margin-left:4px;vertical-align:middle;" title="CC: ${p.email_cc}">CC</span>`
                : '';
            const emailCell = p.email
                ? `${p.email}${ccBadge}`
                : `<span class="text-muted">No email</span>`;

            return `
            <tr data-party-id="${p.party_id}" data-status="${p.status}">
                <td class="cell-checkbox"><input type="checkbox" data-id="${p.party_id}" value="${p.party_id}"></td>
                <td class="cell-name">${p.party_name}</td>
                <td class="text-sm">${emailCell}</td>
                <td class="cell-amount">${Components.formatCurrency(p.balance_amount)}</td>
                <td>${Components.statusTag(p.status)}</td>
                <td class="text-xs text-muted">${Components.formatDate(p.sent_date)}</td>
        <td class="text-xs text-muted">${Components.formatDate(p.reply_date)}</td>
                <td class="cell-actions">
                    <button class="btn-icon" title="Preview email" onclick="event.stopPropagation(); BatchesPage.previewEmail('${p.party_id}')">
                        <i data-lucide="mail"></i>
                    </button>
                    <button class="btn-icon" title="Edit party" onclick="event.stopPropagation(); BatchesPage.editParty('${p.party_id}')">
                        <i data-lucide="pencil"></i>
                    </button>
                    <div class="dropdown-wrapper" style="display:inline-block;position:relative;">
                        <button class="btn-icon" title="More actions" onclick="event.stopPropagation(); BatchesPage.toggleDropdown(this)">
                            <i data-lucide="more-vertical"></i>
                        </button>
                        <div class="action-dropdown" style="display:none;position:absolute;right:0;top:100%;z-index:50;min-width:180px;background:var(--color-white);border:1px solid var(--color-neutral-200);border-radius:var(--radius-md);box-shadow:var(--shadow-lg);padding:4px 0;">
                            <button class="dropdown-item" onclick="event.stopPropagation(); BatchesPage.markPartyStatus('${p.party_id}', 'confirmed', '${(p.party_name || '').replace(/'/g, "\\\\'")}')">
                                <i data-lucide="check-circle" style="width:14px;height:14px;color:var(--color-success-500)"></i> Mark Confirmed
                            </button>
                            <button class="dropdown-item" onclick="event.stopPropagation(); BatchesPage.markPartyStatus('${p.party_id}', 'disputed', '${(p.party_name || '').replace(/'/g, "\\\\'")}')">
                                <i data-lucide="x-circle" style="width:14px;height:14px;color:var(--color-danger-500)"></i> Mark Disputed
                            </button>
                            <div style="border-top:1px solid var(--color-neutral-100);margin:4px 0;"></div>
                            ${['sent', 'reminder_sent'].includes(p.status) ? `
                            <button class="dropdown-item" onclick="event.stopPropagation(); BatchesPage.sendReminderToParty('${p.party_id}', '${(p.party_name || '').replace(/'/g, "\\\\'")}')">
                                <i data-lucide="bell" style="width:14px;height:14px;color:var(--color-warning-500)"></i> Send Reminder
                            </button>` : ''}
                            ${['sent', 'send_failed', 'reminder_sent'].includes(p.status) ? `
                            <button class="dropdown-item" onclick="event.stopPropagation(); BatchesPage.resendToParty('${p.party_id}', '${(p.party_name || '').replace(/'/g, "\\\\'")}')">
                                <i data-lucide="refresh-cw" style="width:14px;height:14px;color:var(--color-primary-500)"></i> Resend Email
                            </button>` : ''}
                            <div style="border-top:1px solid var(--color-neutral-100);margin:4px 0;"></div>
                            <button class="dropdown-item" style="color:var(--color-danger-600)" onclick="event.stopPropagation(); BatchesPage.deleteParty('${p.party_id}')">
                                <i data-lucide="trash-2" style="width:14px;height:14px"></i> Delete
                            </button>
                        </div>
                    </div>
                </td>
            </tr>`;
        }).join('');
    },

    filterParties(query) {
        const q = query.toLowerCase();
        const filtered = this._currentParties.filter(p => {
            const matchesSearch = !q ||
                p.party_name.toLowerCase().includes(q) ||
                (p.email || '').toLowerCase().includes(q);
            const matchesFilter = this._currentFilter === 'all' || p.status === this._currentFilter;
            return matchesSearch && matchesFilter;
        });
        document.getElementById('parties-tbody').innerHTML = this._renderPartiesRows(filtered);
        lucide.createIcons();
    },

    applyFilter(filter, btn) {
        this._currentFilter = filter;
        document.querySelectorAll('#status-filters .filter-chip').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        this.filterParties(document.getElementById('party-search')?.value || '');
    },

    async openAddPartyModal(batchId) {
        let customFields = [];
        try {
            const fields = await API.listMergeFields();
            customFields = fields.custom || [];
        } catch (e) {
            console.warn('Could not load merge fields for party modal:', e);
        }

        // Generate dynamic inputs for custom fields
        const customInputsHtml = customFields.map(f => `
            <div class="form-group">
                <label class="form-label">${f.label}</label>
                <input type="text" class="form-input custom-field-input" 
                       data-field="${f.field}" placeholder="${f.example || ''}">
            </div>
        `).join('');

        Modal.open({
            title: 'Add Party',
            body: `
                <form id="add-party-form">
                    <div class="form-group">
                        <label class="form-label">Party Name <span class="required">*</span></label>
                        <input type="text" class="form-input" id="party-name" placeholder="e.g., ABC Corporation">
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Email</label>
                            <input type="email" class="form-input" id="party-email" placeholder="contact@example.com">
                        </div>
                        <div class="form-group">
                            <label class="form-label">CC Email</label>
                            <input type="email" class="form-input" id="party-email-cc" placeholder="cc@example.com">
                            <span class="form-hint">Optional — copy of the email + PDF</span>
                        </div>
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Balance Amount</label>
                            <input type="number" class="form-input" id="party-balance" placeholder="0" step="0.01">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Balance Type</label>
                            <select class="form-select" id="party-balance-type">
                                <option value="Dr">Debit (Dr)</option>
                                <option value="Cr">Credit (Cr)</option>
                            </select>
                        </div>
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Address</label>
                            <input type="text" class="form-input" id="party-address" placeholder="City, State">
                        </div>
                    </div>
                    
                    <div class="form-divider" style="margin:20px 0; border-top:1px solid var(--color-neutral-200); position:relative;">
                        <span style="position:absolute; top:-10px; left:20px; background:white; padding:0 10px; font-size:11px; color:var(--color-neutral-400); text-transform:uppercase; letter-spacing:0.05em;">Overrides & Extra Fields</span>
                    </div>

                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Confirmation Date Override</label>
                            <input type="date" class="form-input" id="party-date-override">
                            <span class="form-hint">Leave blank to use batch default</span>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Internal Notes</label>
                            <input type="text" class="form-input" id="party-notes" placeholder="e.g. Call before sending">
                        </div>
                    </div>

                    ${customInputsHtml ? `
                        <div class="grid grid-cols-2 gap-4 mt-4">
                            ${customInputsHtml}
                        </div>
                    ` : ''}
                </form>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn btn-primary" id="btn-add-party">
                    <i data-lucide="user-plus"></i> Add Party
                </button>
            `,
        });

        setTimeout(() => {
            document.getElementById('btn-add-party')?.addEventListener('click', async () => {
                const name = document.getElementById('party-name')?.value?.trim();
                if (!name) { Toast.warning('Required', 'Party name is required.'); return; }

                // Collect custom fields
                const custom_fields = {};
                document.querySelectorAll('.custom-field-input').forEach(input => {
                    const field = input.getAttribute('data-field');
                    if (input.value.trim()) {
                        custom_fields[field] = input.value.trim();
                    }
                });

                // Add built-in overrides to custom_fields
                const dateOverride = document.getElementById('party-date-override')?.value;
                if (dateOverride) {
                    custom_fields['confirmation_date'] = dateOverride;
                }

                try {
                    await API.createParty({
                        batch_id: batchId,
                        party_name: name,
                        email: document.getElementById('party-email')?.value?.trim(),
                        email_cc: document.getElementById('party-email-cc')?.value?.trim(),
                        balance_amount: parseFloat(document.getElementById('party-balance')?.value) || 0,
                        balance_type: document.getElementById('party-balance-type')?.value,
                        address: document.getElementById('party-address')?.value?.trim(),
                        notes: document.getElementById('party-notes')?.value?.trim(),
                        custom_fields: custom_fields
                    });
                    Modal.close();
                    Toast.success('Party Added', `${name} added successfully.`);
                    this.renderDetail(batchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            });
            lucide.createIcons();
            document.getElementById('party-name')?.focus();
        }, 100);
    },

    async editParty(partyId) {
        try {
            const party = await API.getParty(partyId);
            let customFields = [];
            try {
                const fields = await API.listMergeFields();
                customFields = fields.custom || [];
            } catch (e) { /* non-critical */ }

            const cf = party.custom_fields || {};
            const customInputsHtml = customFields.map(f => `
                <div class="form-group">
                    <label class="form-label">${f.label}</label>
                    <input type="text" class="form-input custom-field-input"
                           data-field="${f.field}" value="${cf[f.field] || ''}" placeholder="${f.example || ''}">
                </div>
            `).join('');

            const alreadySent = !['not_sent', 'send_failed'].includes(party.status);
            const warningBanner = alreadySent ? `
                <div style="padding:10px 14px;background:var(--color-warning-50);border:1px solid var(--color-warning-200);border-radius:var(--radius-md);font-size:12px;color:var(--color-warning-700);display:flex;align-items:center;gap:8px;">
                    <i data-lucide="alert-triangle" style="width:16px;height:16px;flex-shrink:0"></i>
                    <span>This party has already been emailed. Changes won't update the sent email/PDF. Regenerate PDFs and resend if needed.</span>
                </div>` : '';

            Modal.open({
                title: `Edit Party — ${party.party_name}`,
                size: 'lg',
                body: `
                    <form id="edit-party-form">
                        ${warningBanner}
                        <div class="form-group" style="margin-top:${alreadySent ? '12px' : '0'}">
                            <label class="form-label">Party Name <span class="required">*</span></label>
                            <input type="text" class="form-input" id="ep-name" value="${party.party_name || ''}">
                        </div>
                        <div class="form-row">
                            <div class="form-group">
                                <label class="form-label">Email</label>
                                <input type="email" class="form-input" id="ep-email" value="${party.email || ''}">
                            </div>
                            <div class="form-group">
                                <label class="form-label">CC Email</label>
                                <input type="email" class="form-input" id="ep-email-cc" value="${party.email_cc || ''}">
                            </div>
                        </div>
                        <div class="form-row">
                            <div class="form-group">
                                <label class="form-label">Balance Amount</label>
                                <input type="number" class="form-input" id="ep-balance" value="${party.balance_amount || 0}" step="0.01">
                            </div>
                            <div class="form-group">
                                <label class="form-label">Balance Type</label>
                                <select class="form-select" id="ep-balance-type">
                                    <option value="Dr" ${party.balance_type === 'Dr' ? 'selected' : ''}>Debit (Dr)</option>
                                    <option value="Cr" ${party.balance_type === 'Cr' ? 'selected' : ''}>Credit (Cr)</option>
                                </select>
                            </div>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Address</label>
                            <input type="text" class="form-input" id="ep-address" value="${party.address || ''}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Internal Notes</label>
                            <input type="text" class="form-input" id="ep-notes" value="${party.notes || ''}">
                        </div>
                        ${customInputsHtml ? `
                            <div class="form-divider" style="margin:16px 0;border-top:1px solid var(--color-neutral-200);position:relative;">
                                <span style="position:absolute;top:-10px;left:20px;background:white;padding:0 10px;font-size:11px;color:var(--color-neutral-400);text-transform:uppercase;letter-spacing:0.05em;">Custom Fields</span>
                            </div>
                            <div class="grid grid-cols-2 gap-4">${customInputsHtml}</div>
                        ` : ''}
                    </form>
                `,
                footer: `
                    <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                    <button class="btn btn-primary" id="btn-save-party">
                        <i data-lucide="save"></i> Save Changes
                    </button>
                `,
            });

            setTimeout(() => {
                document.getElementById('btn-save-party')?.addEventListener('click', async () => {
                    const name = document.getElementById('ep-name')?.value?.trim();
                    if (!name) { Toast.warning('Required', 'Party name is required.'); return; }

                    const custom_fields = {};
                    document.querySelectorAll('.custom-field-input').forEach(input => {
                        const field = input.getAttribute('data-field');
                        if (input.value.trim()) custom_fields[field] = input.value.trim();
                    });

                    const btn = document.getElementById('btn-save-party');
                    btn.disabled = true;
                    btn.innerHTML = '<i data-lucide="loader" class="spin"></i> Saving...';
                    lucide.createIcons({ nodes: [btn] });

                    try {
                        await API.updateParty(partyId, {
                            party_name: name,
                            email: document.getElementById('ep-email')?.value?.trim(),
                            email_cc: document.getElementById('ep-email-cc')?.value?.trim(),
                            balance_amount: parseFloat(document.getElementById('ep-balance')?.value) || 0,
                            balance_type: document.getElementById('ep-balance-type')?.value,
                            address: document.getElementById('ep-address')?.value?.trim(),
                            notes: document.getElementById('ep-notes')?.value?.trim(),
                            custom_fields: custom_fields,
                        });
                        Modal.close();
                        Toast.success('Updated', `${name} updated successfully.`);
                        if (this._currentBatchId) this.renderDetail(this._currentBatchId);
                    } catch (err) {
                        Toast.error('Error', err.message);
                        btn.disabled = false;
                        btn.innerHTML = '<i data-lucide="save"></i> Save Changes';
                        lucide.createIcons({ nodes: [btn] });
                    }
                });
                lucide.createIcons();
                document.getElementById('ep-name')?.focus();
            }, 100);
        } catch (err) {
            Toast.error('Error', err.message);
        }
    },

    // ── Dropdown Toggle ───────────────────────────────
    toggleDropdown(btn) {
        // Close any open dropdowns first
        document.querySelectorAll('.action-dropdown').forEach(d => d.style.display = 'none');
        const dropdown = btn.nextElementSibling;
        if (dropdown) {
            dropdown.style.display = 'block';
            lucide.createIcons({ nodes: [dropdown] });
            // Close on outside click
            const close = (e) => {
                if (!dropdown.contains(e.target) && e.target !== btn) {
                    dropdown.style.display = 'none';
                    document.removeEventListener('click', close);
                }
            };
            setTimeout(() => document.addEventListener('click', close), 10);
        }
    },

    // ── Mark Party Status (Manual Override) ────────────
    async markPartyStatus(partyId, newStatus, partyName) {
        // Close any open dropdown
        document.querySelectorAll('.action-dropdown').forEach(d => d.style.display = 'none');

        const label = newStatus === 'confirmed' ? 'Confirmed' : 'Disputed';
        const icon = newStatus === 'confirmed' ? 'check-circle' : 'x-circle';
        const iconType = newStatus === 'confirmed' ? 'success' : 'danger';

        Modal.open({
            title: `Mark as ${label}`,
            body: `
                <div class="confirm-icon icon-${iconType}"><i data-lucide="${icon}"></i></div>
                <p class="confirm-message">Mark <strong>${partyName}</strong> as <strong>${label}</strong>?</p>
                <div class="form-group" style="margin-top:16px;">
                    <label class="form-label">Notes <span class="text-muted text-xs">(optional)</span></label>
                    <textarea class="form-textarea" id="status-notes" rows="2" placeholder="e.g., Confirmed via phone call on ${new Date().toLocaleDateString('en-IN')}"></textarea>
                </div>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn btn-${iconType}" id="btn-confirm-status">
                    <i data-lucide="${icon}"></i> Mark as ${label}
                </button>
            `,
        });

        setTimeout(() => {
            document.getElementById('btn-confirm-status')?.addEventListener('click', async () => {
                const notes = document.getElementById('status-notes')?.value?.trim();
                try {
                    const updateData = { status: newStatus };
                    if (notes) updateData.notes = notes;
                    await API.updateParty(partyId, updateData);
                    Modal.close();
                    Toast.success('Status Updated', `${partyName} marked as ${label}.`);
                    if (this._currentBatchId) this.renderDetail(this._currentBatchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            });
            lucide.createIcons();
        }, 100);
    },

    // ── Resend Email to Single Party ──────────────────
    async resendToParty(partyId, partyName) {
        document.querySelectorAll('.action-dropdown').forEach(d => d.style.display = 'none');
        Modal.confirm({
            title: 'Resend Email',
            message: `Resend the confirmation email to <strong>${partyName}</strong>? This will reset their status to "Sent".`,
            icon: 'refresh-cw',
            iconType: 'warning',
            confirmText: 'Resend',
            confirmClass: 'btn-primary',
            onConfirm: async () => {
                try {
                    // Reset status first so it gets picked up
                    await API.updateParty(partyId, { status: 'not_sent' });
                    await API.sendEmails(this._currentBatchId, { party_ids: [partyId] });
                    Toast.success('Resent', `Email resent to ${partyName}.`);
                    if (this._currentBatchId) this.renderDetail(this._currentBatchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            },
        });
    },

    async deleteParty(partyId) {
        Modal.confirm({
            title: 'Delete Party',
            message: 'Are you sure you want to delete this party? This action cannot be undone.',
            icon: 'trash-2',
            iconType: 'danger',
            confirmText: 'Delete',
            confirmClass: 'btn-danger',
            onConfirm: async () => {
                try {
                    await API.deleteParty(partyId);
                    Toast.success('Deleted', 'Party deleted successfully.');
                    if (this._currentBatchId) this.renderDetail(this._currentBatchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            },
        });
    },

    // ── Batch Settings ─────────────────────────────────
    async openBatchSettings(batchId) {
        // Load the current batch data + templates list in parallel
        let batch = {};
        let initialOptions = '';
        let reminderOptions = '';
        try {
            const [b, initialTpl, reminderTpl, settings] = await Promise.all([
                API.getBatch(batchId),
                API.listTemplates('initial'),
                API.listTemplates('reminder'),
                API.getSettings(),
            ]);
            batch = b;
            const primaryId = batch.template_id || settings?.default_pdf_template || 'initial_business';
            initialOptions = (initialTpl || []).map(t =>
                `<option value="${t.template_id}" ${t.template_id === primaryId ? 'selected' : ''}>${t.name}</option>`
            ).join('');

            reminderOptions = (reminderTpl || []).map(t =>
                `<option value="${t.template_id}" ${t.template_id === batch.reminder_template_id ? 'selected' : ''}>${t.name}</option>`
            ).join('');

        } catch (e) {
            Toast.error('Error', 'Could not load batch details.');
            return;
        }

        Modal.open({
            title: 'Batch Settings',
            size: 'lg',
            body: `
                <div class="flex flex-col gap-3">
                    <!-- Basic Details section -->
                    <div class="settings-section-label">Basic Details</div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Client Name <span class="required">*</span></label>
                            <input type="text" class="form-input" id="bs-client" value="${batch.client_name || ''}" placeholder="e.g., Acme Corp Pvt Ltd">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Financial Year</label>
                            <select class="form-select" id="bs-fy">
                                ${this._buildFYOptions(batch.financial_year)}
                            </select>
                        </div>
                    </div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Confirmation Date</label>
                            <input type="date" class="form-input" id="bs-date" value="${batch.confirmation_date || ''}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Confirmation Type</label>
                            <select class="form-select" id="bs-type">
                                <option value="debtors" ${batch.confirmation_type === 'debtors' ? 'selected' : ''}>Debtors</option>
                                <option value="creditors" ${batch.confirmation_type === 'creditors' ? 'selected' : ''}>Creditors</option>
                                <option value="banks" ${batch.confirmation_type === 'banks' ? 'selected' : ''}>Banks</option>
                            </select>
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Notes</label>
                        <textarea class="form-textarea" id="bs-notes" rows="2">${batch.notes || ''}</textarea>
                    </div>

                    <!-- Template section -->
                    <div class="settings-section-label" style="margin-top:4px;">Templates</div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Initial Template</label>
                            <select class="form-select" id="bs-template">
                                ${initialOptions}
                            </select>
                        </div>
                        <div class="form-group">
                            <label class="form-label">Reminder Template</label>
                            <select class="form-select" id="bs-reminder-template">
                                <option value="">Auto Escalation (Level 1/2/3)</option>
                                ${reminderOptions}
                            </select>
                        </div>
                    </div>
                    <span class="form-hint">Template changes take effect on the next email send or PDF generation.</span>

                    <!-- Danger zone -->
                    <div class="settings-section-label settings-section-danger" style="margin-top:4px;">Danger Zone</div>
                    <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid var(--color-danger-200);border-radius:var(--radius-md);background:var(--color-danger-50);">
                        <div>
                            <div class="text-sm" style="font-weight:500;color:var(--color-danger-700);">Delete this batch</div>
                            <div class="text-xs text-muted">Permanently removes the batch and all its parties. Cannot be undone.</div>
                        </div>
                        <button class="btn btn-danger btn-sm" id="btn-bs-delete">
                            <i data-lucide="trash-2"></i> Delete Batch
                        </button>
                    </div>
                </div>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn btn-primary" id="btn-bs-save">
                    <i data-lucide="save"></i> Save Changes
                </button>
            `,
        });

        setTimeout(() => {
            lucide.createIcons();

            // Save handler
            document.getElementById('btn-bs-save')?.addEventListener('click', async () => {
                const client = document.getElementById('bs-client')?.value?.trim();
                if (!client) { Toast.warning('Required', 'Client name cannot be empty.'); return; }

                const btn = document.getElementById('btn-bs-save');
                btn.disabled = true;
                btn.innerHTML = '<i data-lucide="loader" class="spin"></i> Saving...';
                lucide.createIcons({ nodes: [btn] });

                try {
                    await API.updateBatch(batchId, {
                        client_name: client,
                        financial_year: document.getElementById('bs-fy')?.value,
                        confirmation_date: document.getElementById('bs-date')?.value,
                        confirmation_type: document.getElementById('bs-type')?.value,
                        notes: document.getElementById('bs-notes')?.value?.trim(),
                        template_id: document.getElementById('bs-template')?.value,
                        reminder_template_id: document.getElementById('bs-reminder-template')?.value,
                    });
                    Modal.close();
                    Toast.success('Saved', 'Batch settings updated successfully.');
                    this.renderDetail(batchId);
                } catch (err) {
                    Toast.error('Save Failed', err.message);
                    btn.disabled = false;
                    btn.innerHTML = '<i data-lucide="save"></i> Save Changes';
                    lucide.createIcons({ nodes: [btn] });
                }
            });

            // Delete handler (with confirmation)
            document.getElementById('btn-bs-delete')?.addEventListener('click', () => {
                Modal.close();
                Modal.confirm({
                    title: 'Delete Batch',
                    message: `<strong>Permanently delete this batch and all its parties?</strong><br><span class="text-muted text-sm">This cannot be undone.</span>`,
                    icon: 'trash-2',
                    iconType: 'danger',
                    confirmText: 'Delete',
                    confirmClass: 'btn-danger',
                    onConfirm: async () => {
                        try {
                            await API.deleteBatch(batchId);
                            Toast.success('Deleted', 'Batch has been removed.');
                            App.navigate('/batches');
                        } catch (err) {
                            Toast.error('Error', err.message);
                        }
                    },
                });
            });
        }, 100);
    },

    // ── Upload Excel ───────────────────────────────────
    openUploadModal(batchId) {
        Modal.open({
            title: 'Upload Trial Balance',
            body: `
                <div class="flex flex-col gap-4">
                    <p class="text-sm text-muted">
                        Upload an Excel file (.xlsx) with party data. The parser will auto-detect columns.
                    </p>
                    <div id="upload-dropzone" style="border:2px dashed var(--color-neutral-300);
                         border-radius:var(--radius-lg); padding:32px; text-align:center;
                         cursor:pointer; transition:all 0.2s;"
                         onclick="document.getElementById('excel-file-input').click()">
                        <i data-lucide="upload-cloud" style="width:40px;height:40px;color:var(--color-neutral-400);margin:0 auto 12px;display:block"></i>
                        <p class="text-sm" style="margin:0">Drop your Excel file here or <strong style="color:var(--color-primary-600)">click to browse</strong></p>
                        <p class="text-xs text-muted" style="margin-top:4px">Supports .xlsx files</p>
                    </div>
                    <input type="file" id="excel-file-input" accept=".xlsx,.xls" style="display:none">
                    <div id="upload-status" style="display:none" class="text-sm"></div>
                    <div class="flex gap-2">
                        <button class="btn btn-ghost btn-sm" onclick="API.downloadTemplate()">
                            <i data-lucide="download"></i> Download Template
                        </button>
                    </div>
                </div>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn btn-primary" id="btn-upload-confirm" disabled>
                    <i data-lucide="check"></i> Import Parties
                </button>
            `,
        });

        let parsedData = null;

        setTimeout(() => {
            const fileInput = document.getElementById('excel-file-input');
            const statusDiv = document.getElementById('upload-status');
            const confirmBtn = document.getElementById('btn-upload-confirm');
            const dropzone = document.getElementById('upload-dropzone');

            // Drag & drop
            if (dropzone) {
                dropzone.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    dropzone.style.borderColor = 'var(--color-primary-400)';
                    dropzone.style.background = 'var(--color-primary-50)';
                });
                dropzone.addEventListener('dragleave', () => {
                    dropzone.style.borderColor = 'var(--color-neutral-300)';
                    dropzone.style.background = '';
                });
                dropzone.addEventListener('drop', (e) => {
                    e.preventDefault();
                    dropzone.style.borderColor = 'var(--color-neutral-300)';
                    dropzone.style.background = '';
                    if (e.dataTransfer.files.length) {
                        fileInput.files = e.dataTransfer.files;
                        fileInput.dispatchEvent(new Event('change'));
                    }
                });
            }

            // File selected
            fileInput?.addEventListener('change', async () => {
                const file = fileInput.files[0];
                if (!file) return;

                statusDiv.style.display = 'block';
                statusDiv.innerHTML = '<div class="flex items-center gap-2"><div class="spinner" style="width:16px;height:16px;border-width:2px"></div> Parsing...</div>';

                try {
                    const formData = new FormData();
                    formData.append('file', file);
                    parsedData = await API.uploadExcel(formData);

                    statusDiv.innerHTML = `
                        <div style="padding:12px;background:var(--color-success-50);border-radius:var(--radius-md);border:1px solid var(--color-success-200)">
                            <strong style="color:var(--color-success-700)">${parsedData.valid_count} parties found</strong>
                            <span class="text-muted"> (${parsedData.error_count} errors)</span>
                            <div class="text-xs text-muted mt-2">Columns: ${parsedData.columns_detected.join(', ')}</div>
                            ${parsedData.errors.length ? `<div class="text-xs text-danger mt-2">${parsedData.errors.slice(0, 3).join('<br>')}</div>` : ''}
                        </div>
                    `;
                    confirmBtn.disabled = parsedData.valid_count === 0;
                } catch (err) {
                    statusDiv.innerHTML = `<div style="color:var(--color-danger-500)">${err.message}</div>`;
                }
            });

            // Import button
            confirmBtn?.addEventListener('click', async () => {
                if (!parsedData || !parsedData.parties.length) return;

                confirmBtn.disabled = true;
                confirmBtn.innerHTML = '<div class="spinner" style="width:14px;height:14px;border-width:2px"></div> Importing...';

                try {
                    // Bulk add parties via create party calls
                    for (const party of parsedData.parties) {
                        await API.createParty({ ...party, batch_id: batchId });
                    }
                    Modal.close();
                    Toast.success('Imported', `${parsedData.parties.length} parties imported successfully.`);
                    this.renderDetail(batchId);
                } catch (err) {
                    Toast.error('Import Error', err.message);
                    confirmBtn.disabled = false;
                    confirmBtn.innerHTML = '<i data-lucide="check"></i> Import Parties';
                    lucide.createIcons();
                }
            });

            lucide.createIcons();
        }, 100);
    },

    // ── Generate PDFs ──────────────────────────────────
    async generatePdfs(batchId) {
        // Resolve the batch's linked template name for the confirmation dialog
        let tplHint = '';
        try {
            const b = await API.getBatch(batchId);
            const tplLabel = b.template_name || b.template_id || 'Default Template';
            tplHint = ` using the <strong>${tplLabel}</strong> template`;
        } catch (_) { /* non-critical */ }

        Modal.confirm({
            title: 'Generate Confirmation PDFs',
            message: `This will generate confirmation letter PDFs for all parties${tplHint}. Existing PDFs will be regenerated.`,
            icon: 'file-text',
            iconType: 'warning',
            confirmText: 'Generate',
            confirmClass: 'btn-primary',
            onConfirm: async () => {
                Toast.info('Generating...', 'Creating PDF files, please wait...');
                try {
                    const result = await API.generatePdfs(batchId);
                    Toast.success('PDFs Generated',
                        `${result.generated_count} PDFs created${result.failed_count ? `, ${result.failed_count} failed` : ''}.`);
                    this.renderDetail(batchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            },
        });
    },

    // ── Change Template ────────────────────────────────
    async changeTemplate(batchId, currentTemplateId) {
        let templateOptions = '';
        try {
            const [templates, settings] = await Promise.all([
                API.listTemplates('initial'),
                API.getSettings(),
            ]);
            const defaultId = currentTemplateId || settings?.default_pdf_template || 'initial_business';
            templateOptions = (templates || []).map(t =>
                `<option value="${t.template_id}" ${t.template_id === defaultId ? 'selected' : ''}>${t.name}${t.is_default ? ' (Default)' : ''}</option>`
            ).join('');
        } catch (e) {
            Toast.error('Error', 'Could not load templates.');
            return;
        }

        Modal.open({
            title: 'Change Template',
            body: `
                <div class="form-group">
                    <label class="form-label">Confirmation Template</label>
                    <select class="form-select" id="change-batch-template">
                        ${templateOptions}
                    </select>
                    <span class="form-hint">Changing the template will take effect on the next PDF generation and email send.</span>
                </div>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn btn-primary" id="btn-confirm-change-tpl">
                    <i data-lucide="save"></i> Save
                </button>
            `,
        });

        setTimeout(() => {
            document.getElementById('btn-confirm-change-tpl')?.addEventListener('click', async () => {
                const newTplId = document.getElementById('change-batch-template')?.value;
                try {
                    await API.updateBatch(batchId, { template_id: newTplId });
                    Modal.close();
                    Toast.success('Template Updated', 'The batch template has been changed.');
                    this.renderDetail(batchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            });
            lucide.createIcons();
        }, 100);
    },

    // ── Send All Emails (with progress dialog) ───────────
    async sendAllEmails(batchId) {
        const unsent = (this._currentParties || []).filter(
            p => p.email && !['sent', 'confirmed', 'disputed', 'reminder_sent'].includes(p.status)
        );

        if (!unsent.length) {
            Toast.warning('No Emails to Send', 'All parties have already been emailed or have no email address.');
            return;
        }

        Modal.confirm({
            title: 'Send Confirmation Emails',
            message: `This will send <strong>${unsent.length} email(s)</strong> with PDF attachments to all unsent parties. Make sure your email credentials are configured.`,
            icon: 'send',
            iconType: 'warning',
            confirmText: `Send ${unsent.length} Emails`,
            confirmClass: 'btn-primary',
            onConfirm: async () => {
                try {
                    await API.sendEmails(batchId);
                    this._showSendProgressModal(batchId);
                } catch (err) {
                    Toast.error('Send Error', err.message);
                }
            },
        });
    },

    // ── Send Progress Modal (polling) ─────────────────────
    _showSendProgressModal(batchId) {
        Modal.open({
            title: 'Sending Confirmation Emails',
            body: `
                <div id="send-progress-container" style="min-height:200px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                        <span id="sp-count" style="font-size:14px;font-weight:600;">Preparing...</span>
                        <span id="sp-pct" style="font-size:13px;color:var(--color-neutral-500);">0%</span>
                    </div>
                    <div style="width:100%;height:8px;background:var(--color-neutral-100);border-radius:4px;overflow:hidden;margin-bottom:12px;">
                        <div id="sp-bar" style="width:0%;height:100%;background:var(--color-primary-500);transition:width 0.4s;border-radius:4px;"></div>
                    </div>
                    <div id="sp-current" style="font-size:12px;color:var(--color-neutral-500);margin-bottom:12px;"></div>
                    <div style="display:flex;gap:16px;margin-bottom:12px;">
                        <span id="sp-sent" style="font-size:12px;color:var(--color-success-600);">✅ Sent: 0</span>
                        <span id="sp-failed" style="font-size:12px;color:var(--color-danger-600);">❌ Failed: 0</span>
                        <span id="sp-skipped" style="font-size:12px;color:var(--color-neutral-500);">⏭ Skipped: 0</span>
                    </div>
                    <div id="sp-results" style="max-height:200px;overflow-y:auto;border:1px solid var(--color-neutral-100);border-radius:var(--radius-md);font-size:12px;"></div>
                </div>
            `,
            footer: `
                <button class="btn btn-secondary" id="sp-cancel-btn" onclick="BatchesPage._cancelSend('${batchId}')">Cancel Send</button>
            `,
        });

        this._sendPollTimer = setInterval(() => this._pollSendProgress(batchId), 1500);
    },

    async _pollSendProgress(batchId) {
        try {
            const data = await API.sendProgress(batchId);
            if (!data || data.status === 'idle') return;

            const total = data.total || 1;
            const done = (data.sent || 0) + (data.failed || 0) + (data.skipped || 0);
            const pct = Math.round((done / total) * 100);

            const countEl = document.getElementById('sp-count');
            const pctEl = document.getElementById('sp-pct');
            const barEl = document.getElementById('sp-bar');
            const curEl = document.getElementById('sp-current');
            const sentEl = document.getElementById('sp-sent');
            const failedEl = document.getElementById('sp-failed');
            const skippedEl = document.getElementById('sp-skipped');
            const resultsEl = document.getElementById('sp-results');

            if (countEl) countEl.textContent = `${done} / ${total}`;
            if (pctEl) pctEl.textContent = `${pct}%`;
            if (barEl) barEl.style.width = `${pct}%`;
            if (curEl && data.status === 'sending') curEl.textContent = `Sending to: ${data.current_party || '...'}`;
            if (sentEl) sentEl.textContent = `✅ Sent: ${data.sent || 0}`;
            if (failedEl) failedEl.textContent = `❌ Failed: ${data.failed || 0}`;
            if (skippedEl) skippedEl.textContent = `⏭ Skipped: ${data.skipped || 0}`;

            // Render results list
            if (resultsEl && data.results) {
                resultsEl.innerHTML = data.results.map(r => {
                    const icon = r.status === 'sent' ? '✅' : r.status === 'skipped' ? '⏭' : '❌';
                    const color = r.status === 'sent' ? 'var(--color-success-600)' : r.status === 'skipped' ? 'var(--color-neutral-500)' : 'var(--color-danger-600)';
                    return `<div style="padding:6px 10px;border-bottom:1px solid var(--color-neutral-50);display:flex;justify-content:space-between;">
                        <span>${icon} ${r.party_name || 'Unknown'}</span>
                        <span style="color:${color}">${r.error || r.status}</span>
                    </div>`;
                }).join('');
                resultsEl.scrollTop = resultsEl.scrollHeight;
            }

            // Complete / cancelled / error
            if (['complete', 'cancelled', 'error'].includes(data.status)) {
                clearInterval(this._sendPollTimer);

                if (curEl) curEl.innerHTML = data.status === 'complete'
                    ? `<span style="color:var(--color-success-600);font-weight:600;">✅ Sending Complete!</span>`
                    : data.status === 'cancelled'
                        ? `<span style="color:var(--color-warning-600);font-weight:600;">⚠ Sending Cancelled</span>`
                        : `<span style="color:var(--color-danger-600);font-weight:600;">❌ Error: ${data.error || 'Unknown'}</span>`;

                if (barEl) barEl.style.background = data.status === 'complete' ? 'var(--color-success-500)' : 'var(--color-warning-500)';

                const cancelBtn = document.getElementById('sp-cancel-btn');
                if (cancelBtn) {
                    cancelBtn.textContent = 'Close';
                    cancelBtn.onclick = () => {
                        Modal.close();
                        this.renderDetail(batchId);
                    };
                }
            }
        } catch (err) {
            // Polling can fail transiently — ignore
        }
    },

    async _cancelSend(batchId) {
        try {
            await API.cancelSend(batchId);
            Toast.info('Cancellation', 'Cancel request sent. Finishing current email...');
        } catch (err) {
            Toast.error('Error', err.message);
        }
    },

    // ── Finalize Batch ─────────────────────────────────
    async finalizeBatch(batchId) {
        const batch = this._currentParties ? await API.getBatch(batchId) : null;
        const total = batch?.total_parties || 0;
        const confirmed = batch?.confirmed_count || 0;
        const disputed = batch?.disputed_count || 0;
        const pending = batch?.pending_count || 0;
        const notSent = total - (batch?.sent_count || 0);

        Modal.open({
            title: 'Finalize Batch',
            body: `
                <div class="confirm-icon icon-warning"><i data-lucide="lock"></i></div>
                <p class="confirm-message">Are you sure you want to finalize this batch?</p>
                <p style="font-size:13px;color:var(--color-neutral-500);margin:8px 0 16px;">Once finalized, no further emails can be sent and no party edits can be made.</p>
                <div style="background:var(--color-neutral-50);border-radius:var(--radius-md);padding:12px 16px;font-size:13px;">
                    <div style="display:flex;justify-content:space-between;margin-bottom:4px;"><span>Total Parties</span><strong>${total}</strong></div>
                    <div style="display:flex;justify-content:space-between;margin-bottom:4px;color:var(--color-success-600);"><span>Confirmed</span><strong>${confirmed}</strong></div>
                    <div style="display:flex;justify-content:space-between;margin-bottom:4px;color:var(--color-danger-600);"><span>Disputed</span><strong>${disputed}</strong></div>
                    <div style="display:flex;justify-content:space-between;margin-bottom:4px;color:var(--color-warning-600);"><span>Pending</span><strong>${pending}</strong></div>
                    ${notSent > 0 ? `<div style="display:flex;justify-content:space-between;color:var(--color-neutral-500);"><span>Not Sent</span><strong>${notSent}</strong></div>` : ''}
                </div>
            `,
            footer: `
                <button class="btn btn-secondary" onclick="Modal.close()">Cancel</button>
                <button class="btn btn-primary" id="btn-finalize"><i data-lucide="lock"></i> Finalize Batch</button>
            `,
        });

        setTimeout(() => {
            document.getElementById('btn-finalize')?.addEventListener('click', async () => {
                try {
                    await API.updateBatch(batchId, { status: 'finalized' });
                    Modal.close();
                    Toast.success('Batch Finalized', 'This batch is now locked.');
                    this.renderDetail(batchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            });
            lucide.createIcons();
        }, 100);
    },

    // ── Re-open Batch ──────────────────────────────────
    reOpenBatch(batchId) {
        Modal.confirm({
            title: 'Re-open Batch',
            message: 'Are you sure you want to re-open this batch? This will restore it to an "Active" state. The email listener will resume tracking replies for this batch, and you will be able to send reminders again.',
            icon: 'lock-open',
            iconType: 'warning',
            confirmText: 'Re-open Batch',
            onConfirm: async () => {
                try {
                    await API.updateBatch(batchId, { status: 'active' });
                    Toast.success('Batch Re-opened', 'Batch is now active and tracking replies.');
                    this.renderDetail(batchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            },
        });
    },

    // ── Bulk Mark Status ──────────────────────────────────
    async bulkMarkStatus(newStatus) {
        const checked = Array.from(document.querySelectorAll('#parties-tbody input[type=checkbox]:checked'));
        const partyIds = checked.map(cb => cb.value).filter(Boolean);

        if (!partyIds.length) {
            Toast.warning('No Selection', 'Please select at least one party.');
            return;
        }

        const label = newStatus === 'confirmed' ? 'Confirmed' : 'Disputed';
        Modal.confirm({
            title: `Mark ${partyIds.length} Parties as ${label}`,
            message: `This will mark <strong>${partyIds.length}</strong> selected parties as <strong>${label}</strong>.`,
            icon: newStatus === 'confirmed' ? 'check-circle' : 'x-circle',
            iconType: newStatus === 'confirmed' ? 'success' : 'danger',
            confirmText: `Mark as ${label}`,
            confirmClass: newStatus === 'confirmed' ? 'btn-success' : 'btn-danger',
            onConfirm: async () => {
                try {
                    await API.bulkUpdateParties({ party_ids: partyIds, updates: { status: newStatus } });
                    Toast.success('Updated', `${partyIds.length} parties marked as ${label}.`);
                    if (this._currentBatchId) this.renderDetail(this._currentBatchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            },
        });
    },


    // ── Preview Email ──────────────────────────────────
    async previewEmail(partyId) {
        if (!this._currentBatchId) return;
        try {
            const data = await API.previewEmail(this._currentBatchId, partyId);
            Modal.open({
                title: 'Email Preview',
                size: 'lg',
                body: `
                    <div class="flex flex-col gap-3">
                        <div class="form-row">
                            <div><strong class="text-xs text-muted">To</strong><br>${data.to}</div>
                            <div><strong class="text-xs text-muted">CC</strong><br>${data.cc || '—'}</div>
                        </div>
                        <div><strong class="text-xs text-muted">Subject</strong><br><strong>${data.subject}</strong></div>
                        ${data.has_pdf ? `
                            <div style="display:flex;align-items:center;gap:6px;padding:8px 12px;background:var(--color-success-50);border:1px solid var(--color-success-200);border-radius:var(--radius-md);font-size:12px;color:var(--color-success-700);">
                                <i data-lucide="paperclip" style="width:14px;height:14px"></i>
                                <span>PDF Attached: <strong>${data.pdf_filename}</strong></span>
                            </div>
                        ` : `
                            <div style="display:flex;align-items:center;gap:6px;padding:8px 12px;background:var(--color-warning-50);border:1px solid var(--color-warning-200);border-radius:var(--radius-md);font-size:12px;color:var(--color-warning-700);">
                                <i data-lucide="alert-triangle" style="width:14px;height:14px"></i>
                                <span>No PDF attached. Generate PDFs first before sending.</span>
                            </div>
                        `}
                        <hr style="border:none;border-top:1px solid var(--color-neutral-200)">
                        <pre style="white-space:pre-wrap;font-family:var(--font-family);font-size:0.9rem;
                             color:var(--color-neutral-700);line-height:1.6;background:var(--color-neutral-50);
                             padding:16px;border-radius:var(--radius-md)">${data.body}</pre>
                    </div>
                `,
                footer: '<button class="btn btn-secondary" onclick="Modal.close()">Close</button>',
            });
            lucide.createIcons();
        } catch (err) {
            Toast.error('Preview Error', err.message);
        }
    },

    // ── Send Reminder to Single Party ──────────────────
    async sendReminderToParty(partyId, partyName) {
        Modal.confirm({
            title: 'Send Reminder',
            message: `Send a follow-up reminder email to <strong>${partyName}</strong>?`,
            icon: 'bell',
            iconType: 'warning',
            confirmText: 'Send Reminder',
            confirmClass: 'btn-primary',
            onConfirm: async () => {
                try {
                    const result = await API.sendReminder(partyId);
                    Toast.success('Reminder Sent', `Level ${result.level || '?'} reminder sent to ${partyName}.`);
                    if (this._currentBatchId) this.renderDetail(this._currentBatchId);
                } catch (err) {
                    Toast.error('Error', err.message);
                }
            },
        });
    },
};
